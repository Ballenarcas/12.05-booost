import json
from collections import Counter
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from uuid import UUID, uuid4

import pytest
from fastapi import HTTPException

from app.core.local_day import LocalDay
from app.services import workout_adjustment_service as service


@pytest.fixture(autouse=True)
def short_routines_are_usable(monkeypatch):
    """Most tests here use a one-exercise routine; the minimum has its own tests."""
    monkeypatch.setattr(service, "MIN_PLAN_EXERCISES", 1)
    # Each test brings its own fake catalog, so none may reuse another test's cached one.
    monkeypatch.setattr(service, "_catalog_cache", None)


class FakeQuery:
    def __init__(self, database, table):
        self.database = database
        self.table_name = table
        self.operation = "select"
        self.columns = "*"
        self.filters = {}
        self.in_filters = {}
        self.range_bounds = None
        self.date_checks = []

    def select(self, columns):
        self.columns = columns
        return self

    def eq(self, column, value):
        self.filters[column] = value
        return self

    def in_(self, column, values):
        self.filters[column] = values
        self.in_filters[column] = values
        return self

    def is_(self, column, value):
        self.filters[column] = value
        return self

    def gte(self, column, value):
        self.date_checks.append(lambda row: str(row[column]) >= value if row.get(column) else True)
        return self

    def lte(self, column, value):
        self.date_checks.append(lambda row: str(row[column]) <= value if row.get(column) else True)
        return self

    def lt(self, column, value):
        self.date_checks.append(lambda row: str(row[column]) < value if row.get(column) else True)
        return self

    def order(self, *_):
        return self

    def limit(self, *_):
        return self

    def range(self, start, end):
        self.range_bounds = (start, end)
        return self

    def update(self, row):
        self.operation = "update"
        self.database.writes.append((self.table_name, row))
        return self

    def insert(self, rows):
        self.operation = "insert"
        self.database.writes.append((self.table_name, rows))
        self.database.last_insert = rows
        return self

    def upsert(self, row, on_conflict=None):
        self.operation = "upsert"
        self.database.writes.append((self.table_name, row))
        self.database.last_insert = row
        return self

    def execute(self):
        if self.operation == "insert":
            if isinstance(self.database.last_insert, dict):
                inserted = {**self.database.last_insert, "id": self.database.workout_id}
                self.database.rows.setdefault(self.table_name, []).append(inserted)
                return SimpleNamespace(data=[{"id": inserted["id"]}])
            self.database.rows.setdefault(self.table_name, []).extend(self.database.last_insert)
            return SimpleNamespace(data=self.database.last_insert)
        if self.operation == "upsert":
            saved = {**self.database.last_insert, "id": self.database.plan_id}
            self.database.rows.setdefault(self.table_name, []).append(saved)
            return SimpleNamespace(data=[{"id": saved["id"]}])
        if self.operation != "select":
            return SimpleNamespace(data=[])
        rows = self.database.rows.get(self.table_name, [])
        for column, values in self.in_filters.items():
            allowed = {str(value) for value in values}
            rows = [row for row in rows if str(row.get(column)) in allowed]
        rows = [row for row in rows if all(check(row) for check in self.date_checks)]
        if self.table_name == "workout_sets" and "is_done" in self.filters:
            rows = [row for row in rows if bool(row.get("is_done")) is bool(self.filters["is_done"])]
        if self.range_bounds is not None:
            start, end = self.range_bounds
            rows = rows[start:end + 1]
        return SimpleNamespace(data=rows)


class FakeDatabase:
    def __init__(self):
        self.workout_id = str(uuid4())
        self.plan_id = str(uuid4())
        self.routine_id = str(uuid4())
        self.exercise_id = str(uuid4())
        self.rows = {
            "users": [{"id": str(uuid4()), "calorie_goal": 2000}],
            "meals": [{"calories": 1800, "proteins": 100, "carbs": 200, "fats": 60}],
            "workouts": [{"id": self.workout_id, "routine_id": self.routine_id, "name": "Session", "end_time": None}],
            "routines": [{"id": self.routine_id, "name": "Routine"}],
            "routine_exercises": [{
                "routine_id": self.routine_id,
                "exercise_id": self.exercise_id,
                "target_sets": 2,
                "target_reps": 8,
                "set_order": 1,
                "exercises": {"name": "Catalog press"},
            }],
            "exercises": [
                {"id": self.exercise_id, "name": "Catalog press", "muscle_group": "Upper body", "muscles": ["chest"], "equipment": ["barbell"]},
                {"id": str(uuid4()), "name": "Catalog row", "muscle_group": "Upper body", "muscles": ["back"], "equipment": ["cable"]},
            ],
            "workout_sets": [],
            "workout_plans": [],
        }
        self.writes = []
        self.last_insert = None

    def table(self, name):
        return FakeQuery(self, name)


@pytest.mark.asyncio
async def test_daily_plan_persists_ai_reasoning_in_the_plan_document(monkeypatch):
    database = FakeDatabase()
    planned_user_id = database.rows["users"][0]["id"]
    recommendation = {
        "routine_id": database.routine_id,
        "workout_name": "Routine",
        "rest_day": False,
        "adjusted": True,
        "reasoning": "Reduce volume after low recent intake.",
        "exercises": [{"exercise_id": database.exercise_id, "sets": 1, "reps": 6}],
    }

    async def recommend(*_):
        return recommendation

    monkeypatch.setattr(service, "_request_json", recommend)
    result = await service.plan_daily_workout(UUID(planned_user_id), database)

    assert result["ai_adjusted"] is True
    assert result["reasoning"] == recommendation["reasoning"]
    assert result["plan_id"] == database.plan_id
    plan = next(row for table, row in database.writes if table == "workout_plans")
    assert plan["ai_adjusted"] is True
    assert plan["ai_reasoning"] == recommendation["reasoning"]
    assert plan["routine_id"] == database.routine_id
    assert plan["title"] == "Routine"
    assert plan["exercises"] == [{
        "exercise_id": database.exercise_id,
        "name": "Catalog press",
        "sets": 1,
        "reps": 6,
    }]
    assert all(table not in {"workouts", "workout_sets"} for table, _ in database.writes)


@pytest.mark.asyncio
async def test_daily_plan_uses_health_connect_activity(monkeypatch):
    database = FakeDatabase()
    planned_user_id = database.rows["users"][0]["id"]
    today = datetime.now(timezone.utc).date()
    database.rows["health_connections"] = [{
        "user_id": planned_user_id, "connected": True, "source": "preview",
    }]
    database.rows["health_activity"] = [
        {
            "user_id": planned_user_id,
            "activity_date": (today - timedelta(days=offset)).isoformat(),
            "steps": 12000,
            "active_calories": 600,
        }
        for offset in range(7)
    ]
    day_start = datetime.now(timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0)
    database.rows["meals"][0]["consumed_at"] = (day_start - timedelta(hours=12)).isoformat()
    prompts = []
    recommendation = {
        "routine_id": database.routine_id,
        "workout_name": "Routine",
        "rest_day": False,
        "adjusted": True,
        "reasoning": "Keep the session while activity is high.",
        "exercises": [{"exercise_id": database.exercise_id, "sets": 1, "reps": 6}],
    }

    async def recommend(prompt, _schema):
        prompts.append(prompt)
        return recommendation

    monkeypatch.setattr(service, "_request_json", recommend)
    await service.plan_daily_workout(UUID(planned_user_id), database)

    prompt_data = json.loads(prompts[0])
    assert prompt_data["health_activity"]["connected"] is True
    assert prompt_data["health_activity"]["active_calories_avg_7d"] == 600
    assert prompt_data["activity_burn_48h"] == 600  # one logged day x 600
    assert prompt_data["calorie_status"] == "severe_deficit"


@pytest.mark.asyncio
async def test_daily_plan_generates_a_plan_without_a_saved_routine(monkeypatch):
    database = FakeDatabase()
    database.rows["workouts"] = []
    database.rows["routines"] = []
    planned_user_id = database.rows["users"][0]["id"]
    catalog_ids = {exercise["id"] for exercise in database.rows["exercises"]}
    recommendation = {
        "routine_id": None,
        "workout_name": "Balanced session",
        "rest_day": False,
        "adjusted": True,
        "reasoning": "Built from the available exercise catalog.",
        "exercises": [
            {"exercise_id": exercise_id, "sets": 3, "reps": 8}
            for exercise_id in catalog_ids
        ],
    }
    prompts = []

    async def recommend(prompt, _schema):
        prompts.append(prompt)
        return recommendation

    monkeypatch.setattr(service, "_request_json", recommend)
    result = await service.plan_daily_workout(UUID(planned_user_id), database)

    assert result["ai_adjusted"] is True
    assert result["plan_id"] == database.plan_id
    plan = next(row for table, row in database.writes if table == "workout_plans")
    assert plan["routine_id"] is None
    assert plan["title"] == "Balanced session"
    assert len(plan["exercises"]) == len(catalog_ids)
    assert {row["exercise_id"] for row in plan["exercises"]} == catalog_ids
    assert all(row["sets"] == 3 and row["reps"] == 8 for row in plan["exercises"])
    assert all(table not in {"workouts", "workout_sets"} for table, _ in database.writes)
    prompt_data = json.loads(prompts[0])
    assert {row["id"] for row in prompt_data["available_exercises"]} == catalog_ids


@pytest.mark.asyncio
async def test_generated_plan_rejects_exercise_ids_outside_the_catalog(monkeypatch):
    database = FakeDatabase()
    database.rows["workouts"] = []
    database.rows["routines"] = []
    planned_user_id = database.rows["users"][0]["id"]

    async def recommend(*_):
        return {
            "routine_id": None,
            "workout_name": "Invented session",
            "rest_day": False,
            "adjusted": True,
            "reasoning": "Invalid candidate.",
            "exercises": [{"exercise_id": "not-in-catalog", "sets": 2, "reps": 10}],
        }

    monkeypatch.setattr(service, "_request_json", recommend)
    with pytest.raises(HTTPException) as error:
        await service.plan_daily_workout(UUID(planned_user_id), database)

    assert error.value.status_code == 502
    assert database.writes == []


def recent_set(database, exercise_id):
    database.rows["workout_sets"] = [{
        "workout_id": database.workout_id,
        "exercise_id": exercise_id,
        "is_done": True,
    }]


def set_routine_muscle_group(database, group):
    database.rows["routine_exercises"][0]["exercises"]["muscle_group"] = group


@pytest.mark.asyncio
async def test_daily_plan_replaces_a_recently_trained_routine_with_other_muscles(monkeypatch):
    database = FakeDatabase()
    set_routine_muscle_group(database, "Chest")
    database.rows["exercises"][0]["muscle_group"] = "Chest"
    database.rows["exercises"][1]["muscle_group"] = "Chest"
    safe_exercise_id = str(uuid4())
    database.rows["exercises"].append({
        "id": safe_exercise_id, "name": "Leg press", "muscle_group": "Legs",
        "muscles": ["quadriceps"], "equipment": ["machine"],
    })
    recent_set(database, database.exercise_id)
    recommendation = {
        "routine_id": None,
        "workout_name": "Legs",
        "rest_day": False,
        "adjusted": True,
        "reasoning": "Chest was trained in the last two days.",
        "exercises": [{"exercise_id": safe_exercise_id, "sets": 3, "reps": 10}],
    }
    prompts = []

    async def recommend(prompt, _schema):
        prompts.append(prompt)
        return recommendation

    monkeypatch.setattr(service, "_request_json", recommend)
    result = await service.plan_daily_workout(UUID(database.rows["users"][0]["id"]), database)

    assert result["rest_day"] is False
    prompt_data = json.loads(prompts[0])
    assert prompt_data["available_routines"] == []
    assert prompt_data["recent_muscle_groups"] == ["Chest"]
    assert [row["id"] for row in prompt_data["available_exercises"]] == [safe_exercise_id]
    plan = next(row for table, row in database.writes if table == "workout_plans")
    assert [row["exercise_id"] for row in plan["exercises"]] == [safe_exercise_id]


@pytest.mark.asyncio
async def test_daily_plan_rests_when_every_muscle_group_was_recently_trained(monkeypatch):
    database = FakeDatabase()
    set_routine_muscle_group(database, "Chest")
    database.rows["exercises"][0]["muscle_group"] = "Chest"
    database.rows["exercises"][1]["muscle_group"] = "Chest"
    recent_set(database, database.exercise_id)
    prompts = []

    async def recommend(prompt, _schema):
        prompts.append(prompt)
        return {}

    monkeypatch.setattr(service, "_request_json", recommend)
    result = await service.plan_daily_workout(UUID(database.rows["users"][0]["id"]), database)

    assert result["rest_day"] is True
    assert prompts == []
    plan = next(row for table, row in database.writes if table == "workout_plans")
    assert plan["is_rest_day"] is True
    assert plan["ai_adjusted"] is True
    assert "48 hours" in plan["ai_reasoning"]


@pytest.mark.asyncio
async def test_daily_plan_keeps_a_routine_that_avoids_recent_muscles(monkeypatch):
    database = FakeDatabase()
    set_routine_muscle_group(database, "Chest")
    legs_exercise_id = str(uuid4())
    database.rows["exercises"].append({
        "id": legs_exercise_id, "name": "Leg press", "muscle_group": "Legs",
        "muscles": ["quadriceps"], "equipment": ["machine"],
    })
    recent_set(database, legs_exercise_id)
    recommendation = {
        "routine_id": database.routine_id,
        "workout_name": "Routine",
        "rest_day": False,
        "adjusted": True,
        "reasoning": "Chest is fresh.",
        "exercises": [{"exercise_id": database.exercise_id, "sets": 2, "reps": 8}],
    }
    prompts = []

    async def recommend(prompt, _schema):
        prompts.append(prompt)
        return recommendation

    monkeypatch.setattr(service, "_request_json", recommend)
    await service.plan_daily_workout(UUID(database.rows["users"][0]["id"]), database)

    prompt_data = json.loads(prompts[0])
    assert [row["id"] for row in prompt_data["available_routines"]] == [database.routine_id]
    assert prompt_data["available_exercises"] == []
    assert prompt_data["recent_muscle_groups"] == ["Legs"]


@pytest.mark.asyncio
async def test_daily_plan_receives_accepted_training_tips(monkeypatch):
    database = FakeDatabase()
    set_routine_muscle_group(database, "Chest")
    database.rows["ai_tips"] = [{"kind": "muscle_gap", "action": {"type": "focus_muscle", "muscle": "Legs"}, "status": "accepted"}]
    prompts = []

    async def recommend(prompt, _schema):
        prompts.append(prompt)
        return {
            "routine_id": database.routine_id, "workout_name": "Routine", "rest_day": False, "adjusted": False,
            "reasoning": "Fresh.", "exercises": [{"exercise_id": database.exercise_id, "sets": 2, "reps": 8}],
        }

    monkeypatch.setattr(service, "_request_json", recommend)
    await service.plan_daily_workout(UUID(database.rows["users"][0]["id"]), database)

    commitments = json.loads(prompts[0])["user_commitments"]
    assert commitments["notes"] == ["Agreed to train Legs next: prefer it if it is available."]
    assert "never override recovery" in commitments["instruction"]


def test_exercise_pool_skips_blocked_muscles_and_recent_exercises():
    catalog = [
        {"id": f"chest-{index}", "muscle_group": "Chest"} for index in range(3)
    ] + [
        {"id": f"legs-{index}", "muscle_group": "Legs"} for index in range(3)
    ]

    first = service._sample_exercise_pool(catalog, {"Chest"}, {"legs-0"}, "user:2026-10-20")
    second = service._sample_exercise_pool(catalog, {"Chest"}, {"legs-0"}, "user:2026-10-20")

    assert {row["id"] for row in first} == {"legs-1", "legs-2"}
    assert [row["id"] for row in first] == [row["id"] for row in second]


def test_exercise_pool_covers_groups_before_doubling_up():
    catalog = [
        {"id": f"g{group}-{index}", "muscle_group": f"G{group}"}
        for group in range(4) for index in range(10)
    ]

    pool = service._sample_exercise_pool(catalog, set(), set(), "seed", limit=8)

    counts = Counter(row["muscle_group"] for row in pool)
    assert set(counts) == {"G0", "G1", "G2", "G3"}
    assert set(counts.values()) == {2}


@pytest.mark.asyncio
def live_workout(**overrides):
    workout = {
        "name": "Push day",
        "duration_seconds": 900,
        "user_goal": "Hypertrophy",
        "exercises": [{
            "exercise_id": "bench",
            "name": "Bench press",
            "sets": [
                {"set_number": 1, "weight_kg": 80, "reps": 8, "is_completed": True, "kind": "normal"},
                {"set_number": 2, "weight_kg": 80, "reps": 8, "is_completed": False, "kind": "normal"},
            ],
        }],
    }
    workout.update(overrides)
    return workout


@pytest.mark.asyncio
async def test_live_adjustment_accepts_a_lower_load(monkeypatch):
    suggestions = [{"action": "reduce_load", "exercise_id": "bench", "reason": "RPE 9 on set one.", "new_weight_kg": 72.5}]

    async def recommend(*_):
        return suggestions

    monkeypatch.setattr(service, "_request_json", recommend)
    assert await service.suggest_live_adjustment(live_workout()) == suggestions


@pytest.mark.asyncio
async def test_live_adjustment_rejects_a_load_that_is_not_a_reduction(monkeypatch):
    suggestions = [{"action": "reduce_load", "exercise_id": "bench", "reason": "Heavier.", "new_weight_kg": 90}]

    async def recommend(*_):
        return suggestions

    monkeypatch.setattr(service, "_request_json", recommend)
    with pytest.raises(HTTPException) as error:
        await service.suggest_live_adjustment(live_workout())
    assert error.value.status_code == 502


@pytest.mark.asyncio
async def test_live_adjustment_skips_exercises_without_remaining_sets(monkeypatch):
    workout = live_workout()
    workout["exercises"][0]["sets"] = workout["exercises"][0]["sets"][:1]
    suggestions = [{"action": "stop_exercise", "exercise_id": "bench", "reason": "Done already."}]

    async def recommend(*_):
        return suggestions

    monkeypatch.setattr(service, "_request_json", recommend)
    assert await service.suggest_live_adjustment(workout) == []


@pytest.mark.asyncio
async def test_live_adjustment_strips_values_from_actions_that_take_none(monkeypatch):
    suggestions = [{
        "action": "drop_set",
        "exercise_id": "bench",
        "reason": "Finish with a drop set.",
        "new_weight_kg": 60,
    }]

    async def recommend(*_):
        return suggestions

    monkeypatch.setattr(service, "_request_json", recommend)
    result = await service.suggest_live_adjustment(live_workout())
    assert result == [{"action": "drop_set", "exercise_id": "bench", "reason": "Finish with a drop set."}]


@pytest.mark.asyncio
async def test_ai_request_uses_example_model_and_unwraps_suggestion_array(monkeypatch):
    calls = {}

    class FakeCompletions:
        async def create(self, **kwargs):
            calls.update(kwargs)
            return SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(
                content='{"suggestions": [{"action": "drop_set", "exercise_id": "ex-1", "reason": "High RPE."}]}'
            ))])

    class FakeClient:
        def __init__(self, api_key, base_url, timeout=None, max_retries=None):
            calls["api_key"] = api_key
            calls["base_url"] = base_url
            self.chat = SimpleNamespace(completions=FakeCompletions())

        async def close(self):
            calls["closed"] = True

    monkeypatch.setattr(service, "AsyncOpenAI", FakeClient)
    monkeypatch.setattr(service, "get_settings", lambda: SimpleNamespace(
        ai_api_key="test-key", ai_model="llama-3.3-70b-versatile", ai_base_url="https://example.test/v1",
    ))

    result = await service._request_json("context", {
        "type": "array", "items": {"type": "object"},
    })

    assert result == [{"action": "drop_set", "exercise_id": "ex-1", "reason": "High RPE."}]
    assert calls["api_key"] == "test-key"
    assert calls["base_url"] == "https://example.test/v1"
    assert calls["model"] == "llama-3.3-70b-versatile"
    assert calls["response_format"] == {"type": "json_object"}
    assert calls["closed"] is True


def test_exercise_catalog_is_loaded_once_and_reused(monkeypatch):
    loads = []
    monkeypatch.setattr(service, "_fetch_exercise_catalog", lambda _db: loads.append(1) or [{"id": "1", "name": "Squat"}])

    first = service._load_exercise_catalog(object())
    second = service._load_exercise_catalog(object())

    assert first == second == [{"id": "1", "name": "Squat"}]
    assert len(loads) == 1


# --- RF-02: the AI reply must be valid JSON before it becomes a plan ---

def test_parse_json_strips_markdown_fences():
    assert service._parse_json('```json\n{"a": 1}\n```') == {"a": 1}
    assert service._parse_json('```\n[1, 2]\n```') == [1, 2]


@pytest.mark.parametrize("content", [None, "", "   ", "```json\n```"])
def test_parse_json_rejects_an_empty_reply(content):
    with pytest.raises(ValueError):
        service._parse_json(content)


def test_only_bad_json_is_retried():
    assert service._is_retryable_json_error(ValueError("bad json")) is True
    assert service._is_retryable_json_error(RuntimeError("network")) is False


def fake_ai(monkeypatch, replies, model="llama-3.3-70b-versatile"):
    """Serve `replies` in order from a fake OpenAI client; return what was seen."""
    calls = {"count": 0, "closed": False, "request": {}}

    class FakeCompletions:
        async def create(self, **kwargs):
            calls["request"] = kwargs
            reply = replies[calls["count"]]
            calls["count"] += 1
            return SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(content=reply))])

    class FakeClient:
        def __init__(self, **_):
            self.chat = SimpleNamespace(completions=FakeCompletions())

        async def close(self):
            calls["closed"] = True

    monkeypatch.setattr(service, "AsyncOpenAI", FakeClient)
    monkeypatch.setattr(service, "get_settings", lambda: SimpleNamespace(
        ai_api_key="test-key", ai_model=model, ai_base_url="https://example.test/v1",
    ))
    return calls


@pytest.mark.asyncio
async def test_ai_request_is_refused_when_ai_is_not_configured(monkeypatch):
    monkeypatch.setattr(service, "get_settings", lambda: SimpleNamespace(ai_api_key=""))
    with pytest.raises(HTTPException) as error:
        await service._request_json("context", {"type": "object"})
    assert error.value.status_code == 503


@pytest.mark.asyncio
async def test_ai_request_retries_once_after_an_empty_reply(monkeypatch):
    calls = fake_ai(monkeypatch, ["", '```json\n{"workout_name": "Push"}\n```'])
    result = await service._request_json("context", {"type": "object"})
    assert result == {"workout_name": "Push"}
    assert calls["count"] == 2
    assert calls["closed"] is True


@pytest.mark.asyncio
async def test_ai_request_fails_cleanly_after_two_invalid_replies(monkeypatch):
    calls = fake_ai(monkeypatch, ["not json", "{still not json"])
    with pytest.raises(HTTPException) as error:
        await service._request_json("context", {"type": "object"})
    assert error.value.status_code == 502
    assert calls["count"] == 2
    assert calls["closed"] is True


@pytest.mark.asyncio
async def test_ai_request_rejects_a_list_when_an_object_is_expected(monkeypatch):
    calls = fake_ai(monkeypatch, ["[1]", "[2]"])
    with pytest.raises(HTTPException) as error:
        await service._request_json("context", {"type": "object"})
    assert error.value.status_code == 502
    assert calls["count"] == 2


@pytest.mark.asyncio
async def test_ai_request_retries_a_wrong_shape_and_accepts_a_bare_array(monkeypatch):
    fake_ai(monkeypatch, ['{"suggestions": "none"}', '[{"action": "drop_set"}]'])
    result = await service._request_json("context", {"type": "array", "items": {"type": "object"}})
    assert result == [{"action": "drop_set"}]


@pytest.mark.asyncio
async def test_gpt_oss_models_get_a_strict_json_schema(monkeypatch):
    calls = fake_ai(monkeypatch, ['{"ok": true}'], model="openai/gpt-oss-120b")
    assert await service._request_json("context", {"type": "object"}) == {"ok": True}
    request = calls["request"]
    assert request["response_format"]["type"] == "json_schema"
    assert request["response_format"]["json_schema"]["strict"] is True
    assert "max_completion_tokens" in request


@pytest.mark.parametrize("plan", [
    None,
    {"rest_day": True},
    {"routine_id": "r1"},
    {"routine_id": None, "reasoning": 3},
    {"routine_id": None, "reasoning": "ok", "workout_name": "  "},
    {"routine_id": None, "reasoning": "ok", "workout_name": "Push", "exercises": "squat"},
    {"routine_id": None, "reasoning": "ok", "workout_name": "Push", "exercises": ["squat"]},
])
def test_an_incomplete_retried_plan_is_not_usable(plan):
    assert service._plan_retry_is_usable(plan, {}, {}, 1) is False


# --- RF-01: the 48 h intake is classified against the calorie goal ---

async def planned_prompt(monkeypatch, database):
    prompts = []

    async def recommend(prompt, _schema):
        prompts.append(json.loads(prompt))
        return {
            "routine_id": database.routine_id, "workout_name": "Routine", "rest_day": False,
            "adjusted": False, "reasoning": "Keep the plan.",
            "exercises": [{"exercise_id": database.exercise_id, "sets": 2, "reps": 8}],
        }

    monkeypatch.setattr(service, "_request_json", recommend)
    await service.plan_daily_workout(UUID(database.rows["users"][0]["id"]), database)
    return prompts[0]


@pytest.mark.parametrize("calories, expected", [
    (3000, "severe_deficit"),   # < 0.8 x 4000
    (3200, "near_target"),      # exactly 80 % is not a deficit
    (4000, "near_target"),
    (4800, "near_target"),      # exactly 120 % is not a surplus
    (5000, "severe_surplus"),   # > 1.2 x 4000
])
@pytest.mark.asyncio
async def test_daily_plan_classifies_the_48h_intake(monkeypatch, calories, expected):
    database = FakeDatabase()
    day_start = datetime.now(timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0)
    # Split across yesterday and the day before, so the target is two days of the goal.
    database.rows["meals"] = [
        {"calories": calories / 2, "proteins": 50, "carbs": 100, "fats": 30,
         "consumed_at": (day_start - timedelta(hours=hours)).isoformat()}
        for hours in (12, 36)
    ]

    prompt = await planned_prompt(monkeypatch, database)

    assert prompt["calorie_status"] == expected


@pytest.mark.asyncio
async def test_daily_plan_counts_only_full_logged_days(monkeypatch):
    database = FakeDatabase()
    day_start = datetime.now(timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0)
    # Yesterday at the goal, nothing the day before, a snack already today.
    database.rows["meals"] = [
        {"calories": 2000, "proteins": 100, "carbs": 200, "fats": 60,
         "consumed_at": (day_start - timedelta(hours=12)).isoformat()},
        {"calories": 300, "proteins": 10, "carbs": 40, "fats": 10,
         "consumed_at": (day_start + timedelta(minutes=1)).isoformat()},
    ]

    prompt = await planned_prompt(monkeypatch, database)

    assert prompt["calorie_status"] == "near_target"
    assert prompt["last_48_hours_intake"]["calories"] == 2000


@pytest.mark.asyncio
async def test_daily_plan_status_is_unknown_without_a_meal_logged_yesterday(monkeypatch):
    database = FakeDatabase()
    database.rows["meals"] = []

    prompt = await planned_prompt(monkeypatch, database)

    assert prompt["calorie_status"] == "unknown"


@pytest.mark.asyncio
async def test_daily_plan_rejects_a_reply_that_breaks_the_schema(monkeypatch):
    database = FakeDatabase()

    async def recommend(*_):
        return {"routine_id": None, "workout_name": "Push", "rest_day": "no",
                "adjusted": True, "reasoning": "x", "exercises": []}

    monkeypatch.setattr(service, "_request_json", recommend)
    with pytest.raises(HTTPException) as error:
        await service.plan_daily_workout(UUID(database.rows["users"][0]["id"]), database)

    assert error.value.status_code == 502
    assert database.writes == []


def _local_day(year: int, month: int, day_num: int) -> LocalDay:
    start = datetime(year, month, day_num, tzinfo=timezone.utc)
    return LocalDay(start.date(), start, start + timedelta(days=1))


@pytest.mark.asyncio
async def test_daily_plan_prioritizes_scheduled_weekly_routine_and_honors_rest_days(monkeypatch):
    # Even with MIN_PLAN_EXERCISES=5, a 3-exercise scheduled weekly routine must be used on its weekday.
    monkeypatch.setattr(service, "MIN_PLAN_EXERCISES", 5)
    database = FakeDatabase()
    mon_id = database.routine_id
    wed_id = str(uuid4())
    ex2 = str(uuid4())
    ex3 = str(uuid4())
    legs_ex = str(uuid4())
    database.rows["routines"] = [
        {"id": mon_id, "name": "Mon · Heavy Duty Chest", "scheduled_day": "mon"},
        {"id": wed_id, "name": "Wed · Legs", "scheduled_day": "wed"},
    ]
    database.rows["routine_exercises"] = [
        {"routine_id": mon_id, "exercise_id": database.exercise_id, "target_sets": 2, "target_reps": 8,
         "set_order": 1, "exercises": {"name": "Bench Press", "muscle_group": "Chest"}},
        {"routine_id": mon_id, "exercise_id": ex2, "target_sets": 2, "target_reps": 8,
         "set_order": 2, "exercises": {"name": "Incline Press", "muscle_group": "Chest"}},
        {"routine_id": mon_id, "exercise_id": ex3, "target_sets": 2, "target_reps": 10,
         "set_order": 3, "exercises": {"name": "Pec Deck", "muscle_group": "Chest"}},
        {"routine_id": wed_id, "exercise_id": legs_ex, "target_sets": 2, "target_reps": 8,
         "set_order": 1, "exercises": {"name": "Squat", "muscle_group": "Legs"}},
    ]

    prompts = []

    async def recommend(prompt, _schema):
        prompts.append(json.loads(prompt))
        return {
            "routine_id": mon_id,
            "workout_name": "Mon · Heavy Duty Chest",
            "rest_day": False,
            "adjusted": False,
            "reasoning": "Following your scheduled Monday plan.",
            "exercises": [
                {"exercise_id": database.exercise_id, "sets": 2, "reps": 8},
                {"exercise_id": ex2, "sets": 2, "reps": 8},
                {"exercise_id": ex3, "sets": 2, "reps": 10},
            ],
        }

    monkeypatch.setattr(service, "_request_json", recommend)

    monday = _local_day(2026, 11, 23)  # Monday
    mon_plan = await service.plan_daily_workout(UUID(database.rows["users"][0]["id"]), database, day=monday)
    assert mon_plan["rest_day"] is False
    assert [r["id"] for r in prompts[0]["available_routines"]] == [mon_id]

    tuesday = _local_day(2026, 11, 24)  # Tuesday: not scheduled -> scheduled rest day
    database.rows["workout_plans"] = []
    tue_plan = await service.plan_daily_workout(UUID(database.rows["users"][0]["id"]), database, day=tuesday)
    assert tue_plan["rest_day"] is True
    assert len(prompts) == 1  # No AI call wasted on scheduled off-day


@pytest.mark.asyncio
async def test_daily_plan_cascades_weekly_to_saved_routine_then_generated(monkeypatch):
    database = FakeDatabase()
    chest_routine_id = database.routine_id
    back_routine_id = str(uuid4())
    back_ex = str(uuid4())
    legs_ex = str(uuid4())
    database.rows["routines"] = [
        {"id": chest_routine_id, "name": "Mon · Chest", "scheduled_day": "mon"},
        {"id": back_routine_id, "name": "Back Routine", "scheduled_day": None},
    ]
    database.rows["routine_exercises"] = [
        {"routine_id": chest_routine_id, "exercise_id": database.exercise_id, "target_sets": 3, "target_reps": 8,
         "set_order": 1, "exercises": {"name": "Bench Press", "muscle_group": "Chest"}},
        {"routine_id": back_routine_id, "exercise_id": back_ex, "target_sets": 3, "target_reps": 8,
         "set_order": 1, "exercises": {"name": "Barbell Row", "muscle_group": "Back"}},
    ]
    database.rows["exercises"] = [
        {"id": database.exercise_id, "name": "Bench Press", "muscle_group": "Chest", "muscles": ["chest"], "equipment": ["barbell"]},
        {"id": back_ex, "name": "Barbell Row", "muscle_group": "Back", "muscles": ["lats"], "equipment": ["barbell"]},
        {"id": legs_ex, "name": "Squat", "muscle_group": "Legs", "muscles": ["quads"], "equipment": ["barbell"]},
    ]
    # Chest trained within 48h -> Monday's scheduled Chest routine is blocked -> falls back to Tier 2 (Back Routine).
    recent_set(database, database.exercise_id)

    prompts = []

    async def recommend(prompt, _schema):
        parsed = json.loads(prompt)
        prompts.append(parsed)
        if parsed["available_routines"]:
            rid = parsed["available_routines"][0]["id"]
            return {
                "routine_id": rid, "workout_name": "Back Routine", "rest_day": False,
                "adjusted": True, "reasoning": "Swapped while Chest recovers.",
                "exercises": [{"exercise_id": back_ex, "sets": 3, "reps": 8}],
            }
        return {
            "routine_id": None, "workout_name": "Legs", "rest_day": False,
            "adjusted": True, "reasoning": "Lower body is fresh.",
            "exercises": [{"exercise_id": legs_ex, "sets": 3, "reps": 10}],
        }

    monkeypatch.setattr(service, "_request_json", recommend)
    monday = _local_day(2026, 11, 23)
    await service.plan_daily_workout(UUID(database.rows["users"][0]["id"]), database, day=monday)
    assert [r["id"] for r in prompts[0]["available_routines"]] == [back_routine_id]

    # Now BOTH Chest and Back (both upper) are trained -> Tier 2 empty -> Tier 3 builds fresh Legs workout from catalog.
    database.rows["workout_plans"] = []
    database.rows["workout_sets"].append({"workout_id": database.workout_id, "exercise_id": back_ex, "is_done": True})
    await service.plan_daily_workout(UUID(database.rows["users"][0]["id"]), database, day=monday)
    assert prompts[1]["available_routines"] == []
    assert [ex["id"] for ex in prompts[1]["available_exercises"]] == [legs_ex]


@pytest.mark.asyncio
async def test_daily_plan_ppl_72h_window_prevents_repeating_push_on_day_3(monkeypatch):
    database = FakeDatabase()
    push_id, pull_id, legs_id = database.routine_id, str(uuid4()), str(uuid4())
    push_ex, pull_ex, legs_ex = database.exercise_id, str(uuid4()), str(uuid4())
    w_push, w_pull = str(uuid4()), str(uuid4())
    now = datetime.now(timezone.utc)
    today = LocalDay(now.date(), now - timedelta(hours=1), now + timedelta(hours=23))

    database.rows["routines"] = [
        {"id": push_id, "name": "Push", "scheduled_day": None},
        {"id": pull_id, "name": "Pull", "scheduled_day": None},
        {"id": legs_id, "name": "Legs", "scheduled_day": None},
    ]
    database.rows["routine_exercises"] = [
        {"routine_id": push_id, "exercise_id": push_ex, "target_sets": 3, "target_reps": 8,
         "set_order": 1, "exercises": {"name": "Bench Press", "muscle_group": "Chest"}},
        {"routine_id": pull_id, "exercise_id": pull_ex, "target_sets": 3, "target_reps": 8,
         "set_order": 1, "exercises": {"name": "Barbell Row", "muscle_group": "Back"}},
        {"routine_id": legs_id, "exercise_id": legs_ex, "target_sets": 3, "target_reps": 8,
         "set_order": 1, "exercises": {"name": "Squat", "muscle_group": "Legs"}},
    ]
    database.rows["exercises"] = [
        {"id": push_ex, "name": "Bench Press", "muscle_group": "Chest", "muscles": ["chest"], "equipment": ["barbell"]},
        {"id": pull_ex, "name": "Barbell Row", "muscle_group": "Back", "muscles": ["lats"], "equipment": ["barbell"]},
        {"id": legs_ex, "name": "Squat", "muscle_group": "Legs", "muscles": ["quads"], "equipment": ["barbell"]},
    ]
    database.rows["workouts"] = [
        {"id": w_push, "routine_id": push_id, "name": "Push",
         "start_time": (now - timedelta(hours=50)).isoformat(), "end_time": (now - timedelta(hours=49)).isoformat()},
        {"id": w_pull, "routine_id": pull_id, "name": "Pull",
         "start_time": (now - timedelta(hours=24)).isoformat(), "end_time": (now - timedelta(hours=23)).isoformat()},
    ]
    database.rows["workout_sets"] = [
        {"workout_id": w_push, "exercise_id": push_ex, "is_done": True},
        {"workout_id": w_pull, "exercise_id": pull_ex, "is_done": True},
    ]

    prompts = []

    async def recommend(prompt, _schema):
        parsed = json.loads(prompt)
        prompts.append(parsed)
        return {
            "routine_id": legs_id, "workout_name": "Legs", "rest_day": False,
            "adjusted": False, "reasoning": "Legs are fully rested.",
            "exercises": [{"exercise_id": legs_ex, "sets": 3, "reps": 8}],
        }

    monkeypatch.setattr(service, "_request_json", recommend)
    await service.plan_daily_workout(UUID(database.rows["users"][0]["id"]), database, day=today)

    assert [r["id"] for r in prompts[0]["available_routines"]] == [legs_id]
    assert prompts[0]["recent_muscle_groups"] == ["Back"]
    assert prompts[0]["recent_muscle_groups_72h"] == ["Back", "Chest"]


@pytest.mark.asyncio
async def test_daily_plan_6day_ppl_48h_failsafe_rotates_to_oldest_trained_muscle(monkeypatch):
    # This checks the 48h rotation alone; the rest after 3 days in a row has its own tests.
    monkeypatch.setattr(service, "MAX_CONSECUTIVE_TRAINING_DAYS", 7)
    database = FakeDatabase()
    push_id, pull_id, legs_id = database.routine_id, str(uuid4()), str(uuid4())
    push_ex, pull_ex, legs_ex = database.exercise_id, str(uuid4()), str(uuid4())
    w_push, w_pull, w_legs = str(uuid4()), str(uuid4()), str(uuid4())
    now = datetime.now(timezone.utc)
    today = LocalDay(now.date(), now - timedelta(hours=1), now + timedelta(hours=23))

    database.rows["routines"] = [
        {"id": push_id, "name": "Push", "scheduled_day": None},
        {"id": pull_id, "name": "Pull", "scheduled_day": None},
        {"id": legs_id, "name": "Legs", "scheduled_day": None},
    ]
    database.rows["routine_exercises"] = [
        {"routine_id": push_id, "exercise_id": push_ex, "target_sets": 3, "target_reps": 8,
         "set_order": 1, "exercises": {"name": "Bench Press", "muscle_group": "Chest"}},
        {"routine_id": pull_id, "exercise_id": pull_ex, "target_sets": 3, "target_reps": 8,
         "set_order": 1, "exercises": {"name": "Barbell Row", "muscle_group": "Back"}},
        {"routine_id": legs_id, "exercise_id": legs_ex, "target_sets": 3, "target_reps": 8,
         "set_order": 1, "exercises": {"name": "Squat", "muscle_group": "Legs"}},
    ]
    database.rows["exercises"] = [
        {"id": push_ex, "name": "Bench Press", "muscle_group": "Chest", "muscles": ["chest"], "equipment": ["barbell"]},
        {"id": pull_ex, "name": "Barbell Row", "muscle_group": "Back", "muscles": ["lats"], "equipment": ["barbell"]},
        {"id": legs_ex, "name": "Squat", "muscle_group": "Legs", "muscles": ["quads"], "equipment": ["barbell"]},
    ]
    # Case A: 6-day PPL Thu morning (Push 68h, Pull 44h, Legs 20h) -> 48h failsafe picks Push (not rest day).
    database.rows["workouts"] = [
        {"id": w_push, "routine_id": push_id, "name": "Push",
         "start_time": (now - timedelta(hours=68)).isoformat(), "end_time": (now - timedelta(hours=67)).isoformat()},
        {"id": w_pull, "routine_id": pull_id, "name": "Pull",
         "start_time": (now - timedelta(hours=44)).isoformat(), "end_time": (now - timedelta(hours=43)).isoformat()},
        {"id": w_legs, "routine_id": legs_id, "name": "Legs",
         "start_time": (now - timedelta(hours=20)).isoformat(), "end_time": (now - timedelta(hours=19)).isoformat()},
    ]
    database.rows["workout_sets"] = [
        {"workout_id": w_push, "exercise_id": push_ex, "is_done": True},
        {"workout_id": w_pull, "exercise_id": pull_ex, "is_done": True},
        {"workout_id": w_legs, "exercise_id": legs_ex, "is_done": True},
    ]

    prompts = []

    async def recommend(prompt, _schema):
        parsed = json.loads(prompt)
        prompts.append(parsed)
        return {
            "routine_id": push_id, "workout_name": "Push", "rest_day": False,
            "adjusted": False, "reasoning": "Oldest-trained group rotates back in.",
            "exercises": [{"exercise_id": push_ex, "sets": 3, "reps": 8}],
        }

    monkeypatch.setattr(service, "_request_json", recommend)
    res_a = await service.plan_daily_workout(UUID(database.rows["users"][0]["id"]), database, day=today)
    assert res_a["rest_day"] is False
    assert [r["id"] for r in prompts[0]["available_routines"]] == [push_id]

    # Case B: All 3 between 48h and 72h (Push 70h, Pull 58h, Legs 49h) -> drops latest (Legs), sorts Push then Pull.
    database.rows["workout_plans"] = []
    database.rows["workouts"] = [
        {"id": w_push, "routine_id": push_id, "name": "Push",
         "start_time": (now - timedelta(hours=70)).isoformat(), "end_time": (now - timedelta(hours=69)).isoformat()},
        {"id": w_pull, "routine_id": pull_id, "name": "Pull",
         "start_time": (now - timedelta(hours=58)).isoformat(), "end_time": (now - timedelta(hours=57)).isoformat()},
        {"id": w_legs, "routine_id": legs_id, "name": "Legs",
         "start_time": (now - timedelta(hours=49)).isoformat(), "end_time": (now - timedelta(hours=48)).isoformat()},
    ]
    await service.plan_daily_workout(UUID(database.rows["users"][0]["id"]), database, day=today)
    assert [r["id"] for r in prompts[1]["available_routines"]] == [push_id, pull_id]


@pytest.mark.asyncio
async def test_daily_plan_catalog_tier3_respects_72h_then_falls_back_to_48h(monkeypatch):
    from app.services.workout_program import choose_template

    database = FakeDatabase()
    push_ex, pull_ex, legs_ex = database.exercise_id, str(uuid4()), str(uuid4())
    w_push, w_pull, w_legs = str(uuid4()), str(uuid4()), str(uuid4())
    now = datetime.now(timezone.utc)
    today = LocalDay(now.date(), now - timedelta(hours=1), now + timedelta(hours=23))

    database.rows["routines"] = []
    database.rows["exercises"] = [
        {"id": push_ex, "name": "Bench Press", "muscle_group": "Chest", "muscles": ["chest"], "equipment": ["barbell"]},
        {"id": pull_ex, "name": "Barbell Row", "muscle_group": "Back", "muscles": ["lats"], "equipment": ["barbell"]},
        {"id": legs_ex, "name": "Squat", "muscle_group": "Legs", "muscles": ["quads"], "equipment": ["barbell"]},
    ]
    # Part A: Push 50h ago + Pull 24h ago -> 72h blocks Push & Pull -> Tier 3 builds Legs workout.
    database.rows["workouts"] = [
        {"id": w_push, "routine_id": None, "name": "Push",
         "start_time": (now - timedelta(hours=50)).isoformat(), "end_time": (now - timedelta(hours=49)).isoformat()},
        {"id": w_pull, "routine_id": None, "name": "Pull",
         "start_time": (now - timedelta(hours=24)).isoformat(), "end_time": (now - timedelta(hours=23)).isoformat()},
    ]
    database.rows["workout_sets"] = [
        {"workout_id": w_push, "exercise_id": push_ex, "is_done": True},
        {"workout_id": w_pull, "exercise_id": pull_ex, "is_done": True},
    ]

    prompts = []

    async def recommend(prompt, _schema):
        parsed = json.loads(prompt)
        prompts.append(parsed)
        first_ex = parsed["available_exercises"][0]
        return {
            "routine_id": None, "workout_name": "Generated", "rest_day": False,
            "adjusted": True, "reasoning": "Rested muscles selected.",
            "exercises": [{"exercise_id": first_ex["id"], "sets": 3, "reps": 8}],
        }

    monkeypatch.setattr(service, "_request_json", recommend)
    res_a = await service.plan_daily_workout(UUID(database.rows["users"][0]["id"]), database, day=today)
    assert res_a["rest_day"] is False
    assert [ex["id"] for ex in prompts[0]["available_exercises"]] == [legs_ex]

    # Part B: Add Legs 20h ago -> 72h covers whole body, 48h leaves Chest fresh -> Tier 3 picks Chest.
    assert choose_template({"Back", "Legs"}) == "push"
    database.rows["workout_plans"] = []
    database.rows["workouts"].append({
        "id": w_legs, "routine_id": None, "name": "Legs",
        "start_time": (now - timedelta(hours=20)).isoformat(), "end_time": (now - timedelta(hours=19)).isoformat(),
    })
    database.rows["workout_sets"].append({"workout_id": w_legs, "exercise_id": legs_ex, "is_done": True})
    res_b = await service.plan_daily_workout(UUID(database.rows["users"][0]["id"]), database, day=today)
    assert res_b["rest_day"] is False
    assert [ex["id"] for ex in prompts[1]["available_exercises"]] == [push_ex]

    # Part C: Move Push inside 48h (30h ago) -> Chest, Back, Legs all within 48h -> rest day.
    database.rows["workout_plans"] = []
    database.rows["workouts"][0]["start_time"] = (now - timedelta(hours=30)).isoformat()
    res_c = await service.plan_daily_workout(UUID(database.rows["users"][0]["id"]), database, day=today)
    assert res_c["rest_day"] is True


@pytest.mark.asyncio
async def test_daily_plan_ignores_unchecked_sets_in_recent_workouts(monkeypatch):
    database = FakeDatabase()
    chest_ex = database.exercise_id
    now = datetime.now(timezone.utc)
    today = LocalDay(now.date(), now - timedelta(hours=1), now + timedelta(hours=23))

    database.rows["routines"] = [
        {"id": database.routine_id, "name": "Push", "scheduled_day": None},
    ]
    database.rows["routine_exercises"] = [
        {"routine_id": database.routine_id, "exercise_id": chest_ex, "target_sets": 3, "target_reps": 10,
         "set_order": 1, "exercises": {"name": "Bench Press", "muscle_group": "Chest"}},
    ]
    database.rows["exercises"] = [
        {"id": chest_ex, "name": "Bench Press", "muscle_group": "Chest", "muscles": ["chest"], "equipment": ["barbell"]},
    ]
    database.rows["workouts"] = [
        {"id": database.workout_id, "routine_id": database.routine_id, "name": "Push",
         "start_time": (now - timedelta(hours=12)).isoformat(), "end_time": (now - timedelta(hours=11)).isoformat()},
    ]
    # Weight and reps entered, but user never marked the done checkbox (is_done=False).
    database.rows["workout_sets"] = [
        {"workout_id": database.workout_id, "exercise_id": chest_ex, "weight": 80, "reps": 10, "is_done": False},
    ]

    prompts = []

    async def recommend(prompt, _schema):
        prompts.append(json.loads(prompt))
        return {
            "routine_id": database.routine_id, "workout_name": "Push", "rest_day": False,
            "adjusted": False, "reasoning": "Chest sets were not marked done.",
            "exercises": [{"exercise_id": chest_ex, "sets": 3, "reps": 10}],
        }

    monkeypatch.setattr(service, "_request_json", recommend)
    result = await service.plan_daily_workout(UUID(database.rows["users"][0]["id"]), database, day=today)

    assert result["rest_day"] is False
    assert [r["id"] for r in prompts[0]["available_routines"]] == [database.routine_id]
    assert prompts[0]["recent_muscle_groups"] == []
    assert prompts[0]["recent_muscle_groups_72h"] == []

