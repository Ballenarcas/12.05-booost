import json
import logging
import random
import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from typing import Any
from uuid import UUID

from fastapi import HTTPException
from openai import AsyncOpenAI, BadRequestError

from app.core.config import get_settings
from app.core.i18n import (
    format_short_date,
    get_language,
    normalize_language,
    pick,
    template_label,
    translate_stored_plan_text,
)
from app.core.local_day import LocalDay
from app.services import overtraining_service
from app.services.ai_service import apply_reasoning_params, is_reasoning_model
from app.services.ai_tip_history import clean_name, instant
from app.services.ai_tips_service import accepted_training_notes
from app.services.health_service import get_activity_summary
from app.services.workout_program import (
    FATIGUE_HIGH,
    MIN_EXERCISES,
    TARGET_EXERCISES,
    apply_prescription,
    build_session,
    clamp_targets,
    fallback_exercises,
    fatigue_adjusted_guidance,
    objective_guidance,
    plan_errors,
    recent_covers_whole_body,
    session_pool,
)

logger = logging.getLogger(__name__)

_DEFICIT_RATIO = 0.8
_SURPLUS_RATIO = 1.2

MIN_PLAN_EXERCISES = MIN_EXERCISES  # shorter routines and past sessions are not a full day's training
RECOVERY_PREFERRED_HOURS = 72
RECOVERY_MIN_HOURS = 48
HISTORY_DAYS = 60
MAX_HISTORY_OPTIONS = 3
FATIGUE_WINDOW_DAYS = 7
FATIGUE_RECENT_DAYS = 3  # only a recent session should ease tomorrow's plan
AI_TIMEOUT_SECONDS = 25.0
# Each main muscle group should be trained twice per week (Monday to Sunday); once all are, rest.
WEEKLY_FREQUENCY_TARGET = 2
FREQUENCY_GROUPS = frozenset({"chest", "back", "shoulders", "legs"})
# A set this hard (or high fatigue) means the muscles of that workout need longer than 48h.
HIGH_RPE = 9.0
# Without a weekly routine, rest is still guaranteed: after this many days in a row, and past
# this many training days in the week (so at least two rest days).
MAX_CONSECUTIVE_TRAINING_DAYS = 3
MAX_TRAINING_DAYS_PER_WEEK = 5


def forced_rest_reason(days_ago_trained: set[int], week_training_days: int) -> str | None:
    """Why today must be a rest day when no weekly routine sets the schedule, or None.

    days_ago_trained holds 1 for yesterday, 2 for the day before, and so on.
    """
    if set(range(1, MAX_CONSECUTIVE_TRAINING_DAYS + 1)) <= days_ago_trained:
        return pick(
            f"You have trained {MAX_CONSECUTIVE_TRAINING_DAYS} days in a row, so today is a rest day.",
            f"Llevas {MAX_CONSECUTIVE_TRAINING_DAYS} días seguidos entrenando, así que hoy toca descansar.",
        )
    if week_training_days >= MAX_TRAINING_DAYS_PER_WEEK:
        return pick(
            f"You have already trained {week_training_days} days this week, so today is a rest day.",
            f"Ya has entrenado {week_training_days} días esta semana, así que hoy toca descansar.",
        )
    return None


WEEKLY_ROUTINE_HINT = (
    "Create your weekly routine to fix which days you train and rest.",
    "Crea tu rutina semanal para fijar qué días entrenas y cuáles descansas.",
)


def weekly_frequency(sessions: list[set[str]]) -> dict[str, int]:
    """How many of this week's sessions trained each main muscle group."""
    counts = {group: 0 for group in FREQUENCY_GROUPS}
    for groups in sessions:
        for group in {g.strip().lower() for g in groups if g} & FREQUENCY_GROUPS:
            counts[group] += 1
    return counts


def groups_below_target(counts: dict[str, int]) -> set[str]:
    return {group for group, count in counts.items() if count < WEEKLY_FREQUENCY_TARGET}


def sort_by_weekly_need(options: list[dict[str, Any]], needed: set[str]) -> list[dict[str, Any]]:
    """Options covering more muscle groups still short of twice this week come first; ties keep their order."""
    def covered(option: dict[str, Any]) -> int:
        return len({g.strip().lower() for g in option.get("muscle_groups") or [] if g} & needed)
    return sorted(options, key=lambda option: -covered(option))


def _is_gpt_oss(model: str) -> bool:
    return "gpt-oss" in model.lower()


def _parse_json(content: str | None) -> Any:
    text = (content or "").strip()
    if text.startswith("```"):
        text = text.strip("`")
        if text.startswith("json"):
            text = text[4:]
        text = text.strip()
    if not text:
        raise ValueError("The AI returned an empty response")
    return json.loads(text)


def _is_retryable_json_error(error: Exception) -> bool:
    if isinstance(error, BadRequestError):
        return "json_validate_failed" in str(error)
    return isinstance(error, ValueError)


async def _request_json(prompt: str, schema: dict[str, Any]) -> Any:
    settings = get_settings()
    if not settings.ai_api_key:
        raise HTTPException(status_code=503, detail="AI is not configured")

    is_array = schema.get("type") == "array"
    response_schema = (
        {"type": "object", "properties": {"suggestions": schema},
         "required": ["suggestions"], "additionalProperties": False}
        if is_array else schema
    )
    instruction = (
        "Use only supplied data. Reply with a single JSON value that matches this schema exactly, "
        "with no markdown fences and no extra text: "
        f"{json.dumps(response_schema)}"
    )
    structured = _is_gpt_oss(settings.ai_model)
    request: dict[str, Any] = {
        "model": settings.ai_model,
        "temperature": 0.6 if structured else 0.2,
        "messages": (
            [{"role": "user", "content": f"{instruction}\n\nData:\n{prompt}"}]
            if structured else [
                {"role": "system", "content": instruction},
                {"role": "user", "content": prompt},
            ]
        ),
    }
    if structured:
        request["max_completion_tokens"] = 2048
        request["reasoning_effort"] = "low"
        request["response_format"] = {
            "type": "json_schema",
            "json_schema": {
                "name": "workout_suggestions" if is_array else "workout_plan",
                "strict": True,
                "schema": response_schema,
            },
        }
    elif is_reasoning_model(settings.ai_model):
        apply_reasoning_params(request, settings.ai_model, max_tokens=2048, reasoning_max_tokens=3072)
        request["response_format"] = {
            "type": "json_schema",
            "json_schema": {
                "name": "workout_suggestions" if is_array else "workout_plan",
                "strict": True,
                "schema": response_schema,
            },
        }
    else:
        request["max_tokens"] = 2048
        request["response_format"] = {"type": "json_object"}

    client = AsyncOpenAI(
        api_key=settings.ai_api_key,
        base_url=settings.ai_base_url,
        timeout=AI_TIMEOUT_SECONDS,
        max_retries=1 if is_reasoning_model(settings.ai_model) else 0,
    )
    try:
        for attempt in range(2):
            try:
                response = await client.chat.completions.create(**request)
                value = _parse_json(response.choices[0].message.content)
                if is_array:
                    if isinstance(value, list):
                        return value
                    value = value.get("suggestions") if isinstance(value, dict) else None
                    if not isinstance(value, list):
                        raise ValueError("Expected a suggestions array")
                    return value
                if not isinstance(value, dict):
                    raise ValueError("Expected a JSON object")
                return value
            except Exception as err:
                if attempt == 0 and _is_retryable_json_error(err):
                    logger.warning("The AI returned invalid JSON; retrying once: %s", err)
                    continue
                logger.exception("AI workout adjustment request failed")
                raise HTTPException(status_code=502, detail="Could not generate workout adjustment") from err
    finally:
        await client.close()


def _data(response: Any) -> list[dict[str, Any]]:
    rows = response.data or []
    return rows if isinstance(rows, list) else [rows]


def _today_window() -> tuple[datetime, datetime]:
    now = datetime.now(timezone.utc)
    start = now.replace(hour=0, minute=0, second=0, microsecond=0)
    return start, start + timedelta(days=1)


def _recent_fatigue(db_session: Any, user_id: UUID) -> dict[str, Any]:
    """Latest and weekly-average self-reported fatigue. A failed read never blocks planning."""
    since = (datetime.now(timezone.utc) - timedelta(days=FATIGUE_WINDOW_DAYS)).isoformat()
    try:
        rows = _data(
            db_session.table("workouts").select("fatigue_level,start_time")
            .eq("user_id", str(user_id)).gte("start_time", since).execute()
        )
    except Exception:
        logger.exception("Could not read workout fatigue")
        return {"average": 0.0, "latest": 0.0, "workouts": 0}
    levels: list[float] = []
    latest = 0.0
    latest_started: datetime | None = None
    for row in rows:
        level = row.get("fatigue_level")
        if level is None:
            continue
        try:
            value = float(level)
        except (TypeError, ValueError):
            continue
        if 1 <= value <= 10:
            levels.append(value)
            started = instant(row.get("start_time"))
            if started is not None and (latest_started is None or started > latest_started):
                latest_started, latest = started, value
    if latest_started is not None and latest_started < datetime.now(timezone.utc) - timedelta(days=FATIGUE_RECENT_DAYS):
        latest = 0.0
    average = round(sum(levels) / len(levels), 1) if levels else 0.0
    return {"average": average, "latest": latest, "workouts": len(levels)}


def _recent_joint_pain(db_session: Any, user_id: UUID) -> dict[str, list[str]]:
    """Recent and repeated post-workout joint pain over the last 14 days."""
    since = (datetime.now(timezone.utc) - timedelta(days=14)).isoformat()
    recent_cutoff = datetime.now(timezone.utc) - timedelta(days=7)
    try:
        rows = _data(
            db_session.table("workouts").select("joint_pain,start_time")
            .eq("user_id", str(user_id)).gte("start_time", since).execute()
        )
    except Exception:
        return {"recent": [], "repeated": []}
    counts: Counter[str] = Counter()
    recent: set[str] = set()
    for row in rows:
        raw_joints = row.get("joint_pain") or []
        if not isinstance(raw_joints, list):
            continue
        unique = {str(j).strip().lower() for j in raw_joints if isinstance(j, str) and j.strip()}
        for j in unique:
            counts[j] += 1
        started = instant(row.get("start_time"))
        if started is None or started >= recent_cutoff:
            recent.update(unique)
    return {
        "recent": sorted(recent),
        "repeated": sorted(j for j, count in counts.items() if count >= 2),
    }


def _exercise_name(row: dict[str, Any]) -> str:
    exercise = row.get("exercises")
    if isinstance(exercise, list):
        exercise = exercise[0] if exercise else {}
    return (exercise or {}).get("name") or row.get("name") or "Exercise"


def _exercise_muscle_group(row: dict[str, Any]) -> str | None:
    exercise = row.get("exercises")
    if isinstance(exercise, list):
        exercise = exercise[0] if exercise else {}
    group = (exercise or {}).get("muscle_group")
    return group.strip() if isinstance(group, str) and group.strip() else None


_CATALOG_TTL_SECONDS = 3600
_catalog_cache: tuple[float, list[dict[str, Any]]] | None = None


def _load_exercise_catalog(db_session: Any) -> list[dict[str, Any]]:
    """The exercise catalog, kept for an hour: it only changes when the dataset is re-imported."""
    global _catalog_cache
    if _catalog_cache and time.monotonic() - _catalog_cache[0] < _CATALOG_TTL_SECONDS:
        return _catalog_cache[1]
    catalog = _fetch_exercise_catalog(db_session)
    if catalog:
        _catalog_cache = (time.monotonic(), catalog)
    return catalog


def _fetch_exercise_catalog(db_session: Any) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    page_size = 1000
    start = 0
    while True:
        page = _data(
            # Shared catalog only: rows with an owner are someone's private custom exercises.
            db_session.table("exercises").select("id,name,muscle_group,muscles,equipment")
            .is_("owner_id", "null")
            .order("id").range(start, start + page_size - 1).execute()
        )
        rows.extend(page)
        if len(page) < page_size:
            break
        start += page_size
    return [
        {**row, "exercise_id": str(row["id"])}
        for row in rows
        if row.get("id") and row.get("name")
    ]


def _sample_exercise_pool(
    catalog: list[dict[str, Any]],
    blocked_muscle_groups: set[str],
    recent_exercise_ids: set[str],
    seed: str,
    limit: int = 80,
) -> list[dict[str, Any]]:
    by_group: dict[str, list[dict[str, Any]]] = {}
    for row in catalog:
        if (row.get("muscle_group") or "") in blocked_muscle_groups:
            continue
        if str(row.get("id")) in recent_exercise_ids:
            continue
        by_group.setdefault(row.get("muscle_group") or "Other", []).append(row)
    generator = random.Random(seed)
    for rows in by_group.values():
        generator.shuffle(rows)
    groups = sorted(by_group)
    pool: list[dict[str, Any]] = []
    while len(pool) < limit:
        added = False
        for group in groups:
            if len(pool) >= limit:
                break
            if by_group[group]:
                pool.append(by_group[group].pop())
                added = True
        if not added:
            break
    generator.shuffle(pool)
    return pool


def _most_common(values: list[Any]) -> Any:
    return Counter(values).most_common(1)[0][0]


def _session_exercises(sets: list[dict[str, Any]], guidance: dict[str, Any]) -> list[dict[str, Any]]:
    """What the user really did in a past session, kept inside their current goal."""
    by_exercise: dict[str, list[dict[str, Any]]] = {}
    for row in sorted(sets, key=lambda item: item.get("exercise_order") or 0):
        by_exercise.setdefault(str(row["exercise_id"]), []).append(row)
    exercises: list[dict[str, Any]] = []
    for exercise_id, rows in by_exercise.items():
        reps = [int(row["reps"]) for row in rows if row.get("reps")]
        if not reps:
            continue
        weights = [float(row["weight"]) for row in rows if row.get("weight")]
        exercises.append({
            "exercise_id": exercise_id,
            "exercises": rows[0].get("exercises"),
            "target_sets": min(len(rows), guidance["max_sets"]),
            "target_reps": max(guidance["min_reps"], min(_most_common(reps), guidance["max_reps"])),
            "previous_weight_kg": _most_common(weights) if weights else None,
        })
    return exercises


def history_sessions(
    workouts: list[dict[str, Any]],
    sets: list[dict[str, Any]],
    blocked_muscle_groups: set[str],
    guidance: dict[str, Any],
    now: datetime,
) -> list[dict[str, Any]]:
    """Past sessions worth repeating, the ones whose muscles rested longest first."""
    sets_by_workout: dict[str, list[dict[str, Any]]] = {}
    for row in sets:
        if row.get("exercise_id"):
            sets_by_workout.setdefault(str(row["workout_id"]), []).append(row)
    finished = [
        (started, workout) for workout in workouts
        if workout.get("end_time") and (started := instant(workout.get("start_time")))
    ]
    last_trained: dict[str, datetime] = {}
    sessions: dict[str, dict[str, Any]] = {}
    for started, workout in sorted(finished, key=lambda pair: pair[0], reverse=True):
        exercises = _session_exercises(sets_by_workout.get(str(workout["id"]), []), guidance)
        groups = sorted({group for item in exercises if (group := _exercise_muscle_group(item))})
        for group in groups:
            last_trained.setdefault(group, started)
        name = clean_name(workout.get("name"))
        # Newest first, so a name that repeats keeps its latest full session.
        if name and groups and name.lower() not in sessions and len(exercises) >= MIN_PLAN_EXERCISES:
            sessions[name.lower()] = {
                "id": str(workout["id"]), "name": name, "exercises": exercises,
                "muscle_groups": groups, "last_done": format_short_date(started.date()), "started": started,
            }

    def rest(session: dict[str, Any]) -> float:
        days = [(now - last_trained[group]).total_seconds() for group in session["muscle_groups"]]
        return sum(days) / len(days)

    usable = [row for row in sessions.values() if not set(row["muscle_groups"]) & blocked_muscle_groups]
    usable.sort(key=lambda row: (-rest(row), row["started"]))
    return [{key: value for key, value in row.items() if key != "started"} for row in usable]


def _load_history_sessions(
    db_session: Any,
    user_id: UUID,
    blocked_muscle_groups: set[str],
    guidance: dict[str, Any],
    fallback_blocked_muscle_groups: set[str] | None = None,
) -> list[dict[str, Any]]:
    """A failed read only costs the personal plan: the generic template still works."""
    now = datetime.now(timezone.utc)
    try:
        workouts = _data(
            db_session.table("workouts").select("id,name,start_time,end_time").eq("user_id", str(user_id))
            .gte("start_time", (now - timedelta(days=HISTORY_DAYS)).isoformat()).execute()
        )
        if not workouts:
            return []
        sets = _data(
            db_session.table("workout_sets")
            .select("workout_id,exercise_id,exercise_order,reps,weight,exercises(name,muscle_group)")
            .in_("workout_id", [str(row["id"]) for row in workouts]).eq("is_done", True).execute()
        )
    except Exception:
        logger.exception("Could not load workout history")
        return []
    preferred = history_sessions(workouts, sets, blocked_muscle_groups, guidance, now)[:MAX_HISTORY_OPTIONS]
    if preferred or fallback_blocked_muscle_groups is None:
        return preferred
    return history_sessions(workouts, sets, fallback_blocked_muscle_groups, guidance, now)[:MAX_HISTORY_OPTIONS]


def _filter_routines_for_recovery(
    routines: list[dict[str, Any]],
    muscles_72h: set[str],
    muscles_48h: set[str],
    muscle_last_trained: dict[str, datetime],
    latest_workout_muscles: set[str],
) -> tuple[list[dict[str, Any]], bool]:
    """Prefer routines rested >=72h; fall back to >=48h sorted oldest-trained first."""
    preferred = [routine for routine in routines if not (set(routine["muscle_groups"]) & muscles_72h)]
    if preferred:
        return preferred, False
    candidates = [routine for routine in routines if not (set(routine["muscle_groups"]) & muscles_48h)]
    if not candidates:
        return [], False
    if len(candidates) > 1 and latest_workout_muscles:
        non_repeating = [
            routine for routine in candidates if not (set(routine["muscle_groups"]) & latest_workout_muscles)
        ]
        if non_repeating:
            candidates = non_repeating
    epoch = datetime.min.replace(tzinfo=timezone.utc)
    candidates.sort(
        key=lambda routine: max(
            (muscle_last_trained[m] for m in routine["muscle_groups"] if m in muscle_last_trained),
            default=epoch,
        )
    )
    return candidates, True


def _plan_retry_is_usable(
    plan: Any,
    pool_by_id: dict[str, dict[str, Any]],
    guidance: dict[str, Any],
    min_exercises: int,
) -> bool:
    """A retried plan must be complete and pass every programming rule."""
    if not isinstance(plan, dict) or plan.get("rest_day") is True:
        return False
    if plan.get("routine_id") is not None:
        return False
    if not isinstance(plan.get("reasoning"), str):
        return False
    if not isinstance(plan.get("workout_name"), str) or not plan["workout_name"].strip():
        return False
    exercises = plan.get("exercises")
    if not isinstance(exercises, list) or any(not isinstance(item, dict) for item in exercises):
        return False
    return not plan_errors(exercises, pool_by_id, guidance, min_exercises)


async def _quality_checked_exercises(
    result: dict[str, Any],
    prompt_data: dict[str, Any],
    schema: dict[str, Any],
    pool_by_id: dict[str, dict[str, Any]],
    session: dict[str, Any],
    guidance: dict[str, Any],
) -> list[dict[str, Any]]:
    """Enforce programming rules, retrying once and falling back to the template."""
    min_exercises = min(MIN_EXERCISES, len(session["slots"]))
    errors = plan_errors(result["exercises"], pool_by_id, guidance, min_exercises)
    if errors:
        logger.warning("Generated workout failed quality checks: %s", errors)
        retried = await _request_json(json.dumps({**prompt_data, "correction": errors}), schema)
        if _plan_retry_is_usable(retried, pool_by_id, guidance, min_exercises):
            result.update(retried)
        else:
            result["exercises"] = fallback_exercises(session, guidance)
            localized_label = template_label(session["template"], session["label"])
            result["workout_name"] = localized_label
            result["reasoning"] = pick(
                f"Balanced {session['label'].lower()} session built from the vetted exercise list.",
                f"Sesión equilibrada de {localized_label.lower()} creada a partir de la lista seleccionada de ejercicios.",
            )
            result["adjusted"] = True
    if session:
        return apply_prescription(result["exercises"], pool_by_id, guidance)
    return clamp_targets(result["exercises"], guidance)


def _save_rest_day(
    db_session: Any, user_id: UUID, today: str, reasoning: str, adjusted: bool,
) -> dict[str, Any]:
    try:
        saved = _data(db_session.table("workout_plans").upsert({
            "user_id": str(user_id), "plan_date": today, "routine_id": None,
            "title": pick("Rest day", "Día de descanso"), "exercises": [], "is_rest_day": True,
            "ai_adjusted": adjusted, "ai_reasoning": reasoning,
            "updated_at": datetime.now(timezone.utc).isoformat(),
        }, on_conflict="user_id,plan_date").select("id").execute())
        if not saved:
            raise RuntimeError("Supabase did not return the workout plan ID")
        plan_id = saved[0]["id"]
    except Exception as err:
        logger.exception("Could not save daily workout plan")
        raise HTTPException(status_code=502, detail="Could not save daily workout plan") from err
    return {"plan_id": plan_id, "ai_adjusted": adjusted,
            "reasoning": reasoning, "rest_day": True, "sets_created": True}


async def plan_daily_workout(user_id: UUID, db_session: Any, day: LocalDay | None = None) -> dict[str, Any]:
    """Build today's training plan and store it as a document, apart from completed workouts."""
    start, end = (day.start, day.end) if day else _today_window()
    today = (day.local_date if day else start.date()).isoformat()
    now = datetime.now(timezone.utc)
    # The two full days before today: meals not yet logged today must not read as a deficit.
    since_meals = start - timedelta(days=2)
    since_48h = now - timedelta(hours=RECOVERY_MIN_HOURS)
    since_72h = now - timedelta(hours=RECOVERY_PREFERRED_HOURS)
    local_date = day.local_date if day else start.date()
    week_start = start - timedelta(days=local_date.weekday())
    uid = str(user_id)

    def existing_plan_today() -> list[dict[str, Any]]:
        return _data(
            db_session.table("workout_plans").select("id,is_rest_day,ai_adjusted,ai_reasoning")
            .eq("user_id", uid).eq("plan_date", today).limit(1).execute()
        )

    def workouts_today() -> list[dict[str, Any]]:
        return _data(
            db_session.table("workouts").select("id,end_time").eq("user_id", uid)
            .gte("start_time", start.isoformat()).lt("start_time", end.isoformat()).execute()
        )

    def user_row() -> list[dict[str, Any]]:
        # Only what planning reads: never the password hash.
        return _data(db_session.table("users").select("id,objective,calorie_goal").eq("id", uid).limit(1).execute())

    def recent_meals() -> list[dict[str, Any]]:
        return _data(
            db_session.table("meals").select("calories,proteins,carbs,fats,consumed_at").eq("user_id", uid)
            .gte("consumed_at", since_meals.isoformat()).lt("consumed_at", start.isoformat()).execute()
        )

    def user_routines() -> list[dict[str, Any]]:
        return _data(db_session.table("routines").select("id,name,scheduled_day").eq("user_id", uid).execute())

    def recently_trained() -> dict[str, Any]:
        """Exercise ids and muscle groups trained in the last 72h (preferred) and 48h (minimum),
        plus this week's sessions per muscle group and how hard the latest workout was."""
        empty: dict[str, Any] = {
            "ex_48h": set(),
            "muscles_48h": set(),
            "ex_72h": set(),
            "muscles_72h": set(),
            "muscle_last_trained": {},
            "latest_workout_muscles": set(),
            "latest_workout_exercises": set(),
            "latest_max_rpe": None,
            "week_sessions": [],
            "days_ago_trained": set(),
            "week_training_days": 0,
        }
        recent_workouts = _data(
            db_session.table("workouts").select("id,start_time").eq("user_id", uid)
            .gte("start_time", min(since_72h, week_start, start - timedelta(days=MAX_CONSECUTIVE_TRAINING_DAYS)).isoformat())
            .execute()
        )
        if not recent_workouts:
            return empty
        # Missing start_time (e.g. test fixtures) defaults to now so it counts in both 48h and 72h windows.
        workout_started = {
            str(row["id"]): (instant(row.get("start_time")) or now)
            for row in recent_workouts
            if row.get("id") is not None
        }
        if not workout_started:
            return empty
        recent_sets = _data(
            db_session.table("workout_sets").select("workout_id,exercise_id,rpe")
            .in_("workout_id", list(workout_started)).eq("is_done", True).execute()
        )
        ex_48h: set[str] = set()
        ex_72h: set[str] = set()
        all_ex: set[str] = set()
        for row in recent_sets:
            if not row.get("exercise_id"):
                continue
            ex_id = str(row["exercise_id"])
            wid = str(row.get("workout_id") or "")
            started = workout_started.get(wid, now)
            all_ex.add(ex_id)
            if started >= since_72h:
                ex_72h.add(ex_id)
            if started >= since_48h:
                ex_48h.add(ex_id)
        if not all_ex:
            return empty
        recent_rows = _data(
            db_session.table("exercises").select("id,muscle_group").in_("id", sorted(all_ex)).execute()
        )
        exercise_muscle = {
            str(row["id"]): row["muscle_group"]
            for row in recent_rows
            if row.get("id") and row.get("muscle_group")
        }
        muscles_48h: set[str] = set()
        muscles_72h: set[str] = set()
        muscle_last_trained: dict[str, datetime] = {}
        muscles_by_workout: dict[str, set[str]] = {}
        exercises_by_workout: dict[str, set[str]] = {}
        rpe_by_workout: dict[str, list[float]] = {}
        for row in recent_sets:
            ex_id = str(row.get("exercise_id") or "")
            mg = exercise_muscle.get(ex_id)
            if not mg:
                continue
            wid = str(row.get("workout_id") or "")
            started = workout_started.get(wid, now)
            muscles_by_workout.setdefault(wid, set()).add(mg)
            exercises_by_workout.setdefault(wid, set()).add(ex_id)
            if isinstance(row.get("rpe"), (int, float)):
                rpe_by_workout.setdefault(wid, []).append(float(row["rpe"]))
            if started < since_72h:
                continue  # older sessions this week only count toward the weekly frequency
            muscles_72h.add(mg)
            if started >= since_48h:
                muscles_48h.add(mg)
            prev = muscle_last_trained.get(mg)
            if prev is None or started > prev:
                muscle_last_trained[mg] = started
        latest_workout_muscles: set[str] = set()
        latest_workout_exercises: set[str] = set()
        latest_max_rpe: float | None = None
        recent_wids = [wid for wid in muscles_by_workout if workout_started.get(wid, now) >= since_72h]
        if recent_wids:
            latest_wid = max(recent_wids, key=lambda wid: workout_started.get(wid, now))
            latest_workout_muscles = muscles_by_workout[latest_wid]
            latest_workout_exercises = exercises_by_workout.get(latest_wid, set())
            latest_max_rpe = max(rpe_by_workout.get(latest_wid) or [0.0]) or None
        week_sessions = [
            groups for wid, groups in muscles_by_workout.items()
            if week_start <= workout_started.get(wid, now) < start
        ]
        # Training days by how many local days ago they were (1 = yesterday), from workouts with done sets.
        trained_starts = [workout_started[wid] for wid in exercises_by_workout if wid in workout_started]
        days_ago_trained = {(start - started) // timedelta(days=1) + 1 for started in trained_starts if started < start}
        week_training_days = len({
            (start - started) // timedelta(days=1) for started in trained_starts if week_start <= started < start
        })
        return {
            "ex_48h": ex_48h,
            "muscles_48h": muscles_48h,
            "ex_72h": ex_72h,
            "muscles_72h": muscles_72h,
            "muscle_last_trained": muscle_last_trained,
            "latest_workout_muscles": latest_workout_muscles,
            "latest_workout_exercises": latest_workout_exercises,
            "latest_max_rpe": latest_max_rpe,
            "week_sessions": week_sessions,
            "days_ago_trained": days_ago_trained,
            "week_training_days": week_training_days,
        }

    try:
        # A plan that already exists, or a workout already finished today, ends the request early,
        # so check those two first instead of loading everything else for nothing.
        with ThreadPoolExecutor(max_workers=2) as pool:
            plans_future = pool.submit(existing_plan_today)
            workouts_future = pool.submit(workouts_today)
            existing_plans = plans_future.result()
            workouts = workouts_future.result()
        if not existing_plans and not any(row.get("end_time") for row in workouts):
            # Independent reads, run together like the dashboard's.
            with ThreadPoolExecutor(max_workers=5) as pool:
                users_future = pool.submit(user_row)
                meals_future = pool.submit(recent_meals)
                routines_future = pool.submit(user_routines)
                recent_future = pool.submit(recently_trained)
                activity_future = pool.submit(get_activity_summary, user_id, db_session, today)
                users = users_future.result()
                activity = activity_future.result()
                meals = meals_future.result()
                routines = routines_future.result()
                trained = recent_future.result()
                ex_48h = trained["ex_48h"]
                muscles_48h = trained["muscles_48h"]
                ex_72h = trained["ex_72h"]
                muscles_72h = trained["muscles_72h"]
                muscle_last_trained = trained["muscle_last_trained"]
                latest_workout_muscles = trained["latest_workout_muscles"]
                week_counts = weekly_frequency(trained["week_sessions"])
            if not users:
                raise HTTPException(status_code=404, detail="User not found")
            user = users[0]
    except HTTPException:
        raise
    except Exception as err:
        logger.exception("Could not load daily workout context")
        raise HTTPException(status_code=502, detail="Could not load workout context") from err

    if existing_plans:
        plan = existing_plans[0]
        return {"plan_id": plan["id"], "ai_adjusted": bool(plan.get("ai_adjusted")),
                "reasoning": translate_stored_plan_text(plan.get("ai_reasoning")),
                "rest_day": bool(plan.get("is_rest_day")),
                "sets_created": False}
    if any(row.get("end_time") for row in workouts):
        return {"plan_id": None, "ai_adjusted": False, "reasoning": None, "rest_day": False,
                "sets_created": False}

    today_weekday = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")[(day.local_date if day else start.date()).weekday()]
    all_routines: list[dict[str, Any]] = []
    if routines:
        routine_ids = [str(row["id"]) for row in routines]
        routine_rows = _data(
            db_session.table("routine_exercises")
            .select("routine_id,exercise_id,target_sets,target_reps,set_order,exercises(name,muscle_group)")
            .in_("routine_id", routine_ids).order("set_order").execute()
        )
        exercises_by_routine: dict[str, list[dict[str, Any]]] = {routine_id: [] for routine_id in routine_ids}
        for exercise in routine_rows:
            exercises_by_routine.setdefault(str(exercise["routine_id"]), []).append(exercise)
        all_routines = [
            {
                **routine,
                "exercises": exercises_by_routine.get(str(routine["id"]), []),
                "muscle_groups": sorted({
                    group for exercise in exercises_by_routine.get(str(routine["id"]), [])
                    if (group := _exercise_muscle_group(exercise))
                }),
            }
            for routine in routines
            if len(exercises_by_routine.get(str(routine["id"]), [])) >= 1
        ]

    # Rest days come from rules, never from fatigue alone: high fatigue or a very hard set (RPE >= 9)
    # in the latest workout keeps that workout's muscles out today, so another muscle group is trained.
    fatigue = _recent_fatigue(db_session, user_id)
    fatigue_is_high = fatigue["latest"] >= FATIGUE_HIGH
    latest_was_hard = fatigue_is_high or (trained["latest_max_rpe"] or 0) >= HIGH_RPE
    if latest_was_hard:
        muscles_48h = muscles_48h | latest_workout_muscles
        muscles_72h = muscles_72h | latest_workout_muscles
        ex_48h = ex_48h | trained["latest_workout_exercises"]
        ex_72h = ex_72h | trained["latest_workout_exercises"]
    needed = groups_below_target(week_counts)

    # Priority 1: Accepted weekly plan (scheduled_day) -> Priority 2: Saved routines -> Priority 3: New generated workout.
    scheduled_routines = [r for r in all_routines if r.get("scheduled_day")]
    using_weekly_plan = False
    safe_routines: list[dict[str, Any]] = []
    if scheduled_routines:
        today_scheduled = [r for r in scheduled_routines if r.get("scheduled_day") == today_weekday]
        if not today_scheduled:
            return _save_rest_day(
                db_session,
                user_id,
                today,
                pick(
                    "Today is a scheduled rest day in your weekly plan. Focus on recovery and nutrition.",
                    "Hoy es día de descanso programado en tu plan semanal. Céntrate en recuperar y en tu nutrición.",
                ),
                adjusted=False,
            )
        safe_scheduled = [r for r in today_scheduled if not (set(r["muscle_groups"]) & muscles_48h)]
        if safe_scheduled:
            safe_routines = safe_scheduled
            using_weekly_plan = True

    if not scheduled_routines:
        # No weekly routine sets the rest days, so the rules guarantee them.
        rest_reason = forced_rest_reason(trained["days_ago_trained"], trained["week_training_days"])
        if rest_reason is None and not needed:
            rest_reason = pick(
                "Chest, back, shoulders and legs have each been trained twice this week. Today is a rest day.",
                "Pecho, espalda, hombros y piernas ya se han entrenado dos veces esta semana. Hoy es día de descanso.",
            )
        if rest_reason:
            return _save_rest_day(db_session, user_id, today, f"{rest_reason} {pick(*WEEKLY_ROUTINE_HINT)}", adjusted=True)

    if not safe_routines:
        eligible_routines = [
            routine for routine in all_routines if len(routine["exercises"]) >= MIN_PLAN_EXERCISES
        ]
        safe_routines, _ = _filter_routines_for_recovery(
            eligible_routines, muscles_72h, muscles_48h, muscle_last_trained, latest_workout_muscles,
        )
        safe_routines = sort_by_weekly_need(safe_routines, needed)
    objective = user.get("objective")
    joint_pain = _recent_joint_pain(db_session, user_id)
    active_deload_pct = overtraining_service.get_active_deload_pct(user_id, db_session)
    guidance = fatigue_adjusted_guidance(objective_guidance(objective), fatigue["latest"])
    from_history = False
    if not safe_routines:
        safe_routines = sort_by_weekly_need(_load_history_sessions(
            db_session, user_id, muscles_72h, guidance, fallback_blocked_muscle_groups=muscles_48h,
        ), needed)
        from_history = bool(safe_routines)
    session: dict[str, Any] | None = None
    available_exercises: list[dict[str, Any]] = []
    if not safe_routines:
        catalog = _load_exercise_catalog(db_session)
        seed = f"{user_id}:{today}"
        # Prefer muscle groups still short of twice this week; any recovered group otherwise.
        met_this_week = FREQUENCY_GROUPS - needed
        session = (
            build_session(catalog, muscles_72h | met_this_week, ex_72h, seed) if met_this_week else None
        ) or build_session(catalog, muscles_72h, ex_72h, seed)
        if session:
            available_exercises = session_pool(session)
        elif recent_covers_whole_body(muscles_72h):
            if recent_covers_whole_body(muscles_48h):
                return _save_rest_day(
                    db_session, user_id, today,
                    pick(
                        "Every major muscle group was trained in the last 48 hours. Today is a rest day.",
                        "Todos los grupos musculares principales se entrenaron en las últimas 48 horas. Hoy es día de descanso.",
                    ),
                    adjusted=True,
                )
            session = build_session(catalog, muscles_48h, ex_48h, seed)
            if session:
                available_exercises = session_pool(session)
        if not session:
            available_exercises = _sample_exercise_pool(
                catalog, muscles_72h, ex_72h, seed=seed,
            ) or _sample_exercise_pool(
                catalog, muscles_48h, ex_48h, seed=seed,
            )
        if not available_exercises:
            if not catalog:
                return {"plan_id": None, "ai_adjusted": False, "reasoning": None, "rest_day": False,
                        "sets_created": False}
            return _save_rest_day(
                db_session, user_id, today,
                pick(
                    "Every muscle group was trained in the last 48 hours. Today is a rest day.",
                    "Todos los grupos musculares se entrenaron en las últimas 48 horas. Hoy es día de descanso.",
                ),
                adjusted=True,
            )
    totals = {
        key: sum(float(meal.get(field) or 0) for meal in meals)
        for key, field in (("calories", "calories"), ("protein", "proteins"), ("carbs", "carbs"), ("fat", "fats"))
    }
    calorie_target = user.get("calorie_goal")
    # A day with nothing logged means a forgotten log, not a day without food, so only
    # the full days with meals (yesterday, the day before) count toward the target.
    logged_days = {
        1 if moment >= start - timedelta(days=1) else 2
        for meal in meals
        if (moment := instant(meal.get("consumed_at")))
    }
    logged_yesterday = 1 in logged_days
    activity_burn_48h = activity.active_calories_avg_7d * len(logged_days) if activity.connected else 0
    net_calories = totals["calories"] - activity_burn_48h
    calorie_status = "unknown"
    if calorie_target is not None and logged_yesterday:
        target_48h = float(calorie_target) * len(logged_days)
        if net_calories < target_48h * _DEFICIT_RATIO:
            calorie_status = "severe_deficit"
        elif net_calories > target_48h * _SURPLUS_RATIO:
            calorie_status = "severe_surplus"
        else:
            calorie_status = "near_target"

    schema = {
        "type": "object", "additionalProperties": False,
        "properties": {
            "routine_id": {"anyOf": [{"type": "string"}, {"type": "null"}]},
            "workout_name": {"type": "string"},
            "rest_day": {"type": "boolean"},
            "adjusted": {"type": "boolean"}, "reasoning": {"type": "string"},
            "exercises": {"type": "array", "items": {"type": "object", "additionalProperties": False,
                "properties": {"exercise_id": {"type": "string"}, "sets": {"type": "integer", "minimum": 0}, "reps": {"type": "integer", "minimum": 0}},
                "required": ["exercise_id", "sets", "reps"]}},
        }, "required": ["routine_id", "workout_name", "rest_day", "adjusted", "reasoning", "exercises"],
    }
    target_range = (
        f"{guidance['min_sets']}-{guidance['max_sets']} sets of "
        f"{guidance['min_reps']}-{guidance['max_reps']} reps "
        f"({guidance['summary']}), resting about {guidance['rest_seconds']} seconds between sets."
    )
    if safe_routines:
        if from_history:
            plan_instruction = (
                "Choose one of the user's past sessions in available_routines and return its id. They are ordered "
                "best first, so take the first unless user_commitments point to another. Return every exercise in it, "
                "preserving exercise_id. Keep its sets and reps, lowering them only if the nutrition context calls for it."
            )
        elif using_weekly_plan:
            plan_instruction = (
                "Use today's scheduled routine from the user's weekly plan in available_routines and return its id. "
                "Return every exercise in it, preserving exercise_id. Only trim sets/reps if fatigue, joint pain, "
                "deload week, or severe calorie deficit calls for recovery."
            )
        else:
            order_hint = (
                " They are ordered best first: muscle groups still short of twice this week, then the most rested,"
                " so prefer the first unless user_commitments point to another."
            )
            plan_instruction = (
                "Choose one supplied routine and return its id. Return every exercise in that routine, "
                "preserving exercise_id. Adjust set and rep counts based on the nutrition context." + order_hint
            )
        routine_context = safe_routines
        program_context = None
        exercise_context: list[dict[str, Any]] = []
    else:
        routine_context = []
        exercise_context = [
            {
                "id": exercise.get("id"),
                "exercise_id": exercise.get("exercise_id") or exercise.get("id"),
                "name": exercise.get("name"),
                "muscle_group": exercise.get("muscle_group"),
                "equipment": exercise.get("equipment"),
                "movement": exercise.get("movement"),
                "compound": exercise.get("compound"),
                "slot": exercise.get("slot"),
            }
            for exercise in available_exercises
        ]
        if session:
            target_count = min(TARGET_EXERCISES, len(session["slots"]))
            plan_instruction = (
                "Build today's workout using only the supplied approved exercises, which are grouped by movement "
                "pattern and already filtered for recovery. Each pattern lists its options best first, so pick the "
                "first suitable option and choose exactly one exercise per movement pattern. Keep compound lifts "
                f"before isolation work and never repeat a pattern. Choose {target_count} exercises. Use {target_range} "
                "Sets and reps are calibrated afterwards, so approximate values are fine. Return routine_id as null "
                "and a concise workout_name. Do not invent exercise IDs or names."
            )
            program_context = {
                "template": session["label"],
                "movements": [slot["movement"] for slot in session["slots"]],
            }
        else:
            plan_instruction = (
                "Build a complete workout from the supplied exercise pool only. The pool already excludes "
                "recently trained muscle groups (72h preferred, 48h minimum recovery). Select a balanced group of exercises and choose practical sets and "
                f"reps for each. Use {target_range} Return routine_id as null and provide a concise workout_name. "
                "Do not invent exercise IDs or names."
            )
            program_context = None

    prompt_data = {
        "user_targets": {
            key: user.get(key)
            for key in ("calorie_goal", "protein_goal", "carbs_goal", "fat_goal")
            if user.get(key) is not None
        },
        "user_goal": objective,
        "training_guidance": guidance,
        # Incomplete logs read as starving, so the model must not see them.
        "last_48_hours_intake": totals if calorie_status != "unknown" else None,
        "net_calories_48h": round(net_calories) if calorie_status != "unknown" else None,
        "activity_burn_48h": round(activity_burn_48h),
        "health_activity": activity.model_dump(mode="json") if activity.connected else None,
        "calorie_status": calorie_status,
        "recent_muscle_groups": sorted(muscles_48h),
        "recent_muscle_groups_72h": sorted(muscles_72h),
        "workout_fatigue": {
            "latest": fatigue["latest"],
            "average_last_7_days": fatigue["average"],
            "workouts": fatigue["workouts"],
            "status": "high" if fatigue_is_high else "normal",
        } if fatigue["workouts"] else None,
        "joint_pain": joint_pain if (joint_pain["recent"] or joint_pain["repeated"]) else None,
        "deload_week": {"active": True, "reduction_pct": active_deload_pct, "rpe_cap": 6} if active_deload_pct > 0 else None,
        "program": program_context,
        "available_routines": routine_context,
        "available_exercises": exercise_context if not routine_context else [],
        "instruction": plan_instruction
            + " Set adjusted true if you changed a saved routine or created a new workout; otherwise use false."
            + " Health Connect steps and active calories are energy already spent outside training. When they are high,"
            + " hold the current volume instead of adding load; mention the activity in the reasoning."
            + " Today is a training day: rest days are already decided by the app's recovery and weekly-frequency rules,"
            + " so always set rest_day false. The options already exclude the muscles that need rest, so handle"
            + " fatigue, a calorie deficit or joint pain by trimming sets, reps or load, never by skipping the session."
            + (
                f" Recent self-reported fatigue is {fatigue['latest']}/10 after the latest workout"
                f" (7-day average {fatigue['average']}/10)."
                " Keep sets at the lower end of the range, hold or lower the load, and prefer technique and recovery"
                " over extra volume while respecting the user's goal."
                if fatigue_is_high else ""
            )
            + (
                f" Recent or repeated joint pain was reported in {', '.join(joint_pain['repeated'] or joint_pain['recent'])}."
                " Avoid heavy axial or high-stress loading on those joints and prefer lower-stress alternatives."
                if (joint_pain["repeated"] or joint_pain["recent"]) else ""
            )
            + (
                f" A 7-day deload week (-{active_deload_pct}% volume and load, RPE 6 cap) is active; keep volume light."
                if active_deload_pct > 0 else ""
            )
            + (
                " Write \"reasoning\" (and \"workout_name\" when creating a new workout or rest day) in natural Spanish."
                " Keep JSON keys and exercise_id values exactly as given."
                if get_language() == "es" else ""
            ),
    }
    commitments = accepted_training_notes(user_id, start, db_session)
    if commitments:
        prompt_data["user_commitments"] = {
            "notes": commitments,
            "instruction": "Follow these when the supplied options allow it. They never override recovery or the supplied options.",
        }
    result = await _request_json(json.dumps(prompt_data), schema)
    if (
        not isinstance(result, dict)
        or not isinstance(result.get("rest_day"), bool)
        or not isinstance(result.get("adjusted"), bool)
        or not isinstance(result.get("reasoning"), str)
        or not isinstance(result.get("exercises"), list)
        or any(not isinstance(item, dict) or not isinstance(item.get("exercise_id"), str) for item in result["exercises"])
    ):
        raise HTTPException(status_code=502, detail="The AI returned an invalid workout plan")

    if result["rest_day"]:
        # Rest days are the rules' call; these options are recovered, so train them as supplied.
        if safe_routines:
            result.update(rest_day=False, adjusted=False, exercises=[], routine_id=str(safe_routines[0]["id"]))
        elif session:
            result.update(
                rest_day=False, adjusted=True, routine_id=None,
                exercises=fallback_exercises(session, guidance),
                workout_name=template_label(session["template"], session["label"]),
                reasoning=pick(
                    "Your recovered muscles are ready, so today trains them with a balanced session.",
                    "Tus músculos recuperados están listos, así que hoy toca una sesión equilibrada para ellos.",
                ),
            )
        else:
            return _save_rest_day(
                db_session, user_id, today, result["reasoning"], bool(result["adjusted"]),
            )

    selected_routine_id = str(result["routine_id"]) if result.get("routine_id") else None
    if safe_routines:
        selected_routine = next((row for row in safe_routines if str(row["id"]) == selected_routine_id), None)
        if selected_routine is None and not from_history:
            raise HTTPException(status_code=502, detail="The AI selected an unavailable routine")
        selected_routine = selected_routine or safe_routines[0]
        routine_exercises = selected_routine["exercises"]
        workout_name = selected_routine["name"]
    else:
        catalog_by_id = {row["exercise_id"]: row for row in available_exercises}
        generated_exercises = result.get("exercises") or []
        if not isinstance(generated_exercises, list) or any(not isinstance(item, dict) for item in generated_exercises):
            raise HTTPException(status_code=502, detail="The AI returned an invalid generated workout")
        generated_ids = [str(item.get("exercise_id")) for item in generated_exercises]
        if (
            selected_routine_id is not None
            or not generated_exercises
            or any(not item.get("exercise_id") for item in generated_exercises)
            or len(set(generated_ids)) != len(generated_ids)
            or any(exercise_id not in catalog_by_id for exercise_id in generated_ids)
        ):
            raise HTTPException(status_code=502, detail="The AI returned exercises outside the available catalog")
        if any(
            not isinstance(item.get("sets"), int) or item["sets"] < 1
            or not isinstance(item.get("reps"), int) or item["reps"] < 1
            for item in generated_exercises
        ):
            raise HTTPException(status_code=502, detail="The AI returned invalid generated set targets")
        if session:
            generated_exercises = await _quality_checked_exercises(
                result, prompt_data, schema, catalog_by_id, session, guidance,
            )
        routine_exercises = [
            {**catalog_by_id[item["exercise_id"]], "target_sets": item["sets"], "target_reps": item["reps"]}
            for item in generated_exercises
        ]
        workout_name = result.get("workout_name")
        if not isinstance(workout_name, str) or not workout_name.strip():
            raise HTTPException(status_code=502, detail="The AI returned a workout without a name")
        workout_name = workout_name.strip()
        result["adjusted"] = True

    by_id = {str(row.get("exercise_id")): row for row in routine_exercises}
    recommendations = {item["exercise_id"]: item for item in result["exercises"]}
    if result["adjusted"] and set(recommendations) != set(by_id) and not from_history:
        raise HTTPException(status_code=502, detail="The AI returned an invalid exercise plan")

    plan_exercises = []
    for exercise_id, source in by_id.items():
        recommendation = recommendations.get(exercise_id, {}) if result["adjusted"] else {}
        sets = int(recommendation.get("sets") or source.get("target_sets") or 0)
        reps = int(recommendation.get("reps") or source.get("target_reps") or 0)
        planned = {"exercise_id": exercise_id, "name": _exercise_name(source), "sets": sets, "reps": reps}
        if from_history:  # the model may ease a past session, never make it harder
            planned["sets"] = min(sets, source["target_sets"])
            planned["reps"] = min(reps, source["target_reps"])
            planned["previous_weight_kg"] = source["previous_weight_kg"]
        plan_exercises.append(planned)

    if fatigue_is_high:
        for planned in plan_exercises:
            planned["sets"] = max(guidance["min_sets"], min(int(planned["sets"]), guidance["max_sets"]))

    if from_history:
        selected_routine_id = None  # a past workout's id is not a saved routine
        reason = pick(
            f"Based on your {workout_name} session from {selected_routine['last_done']}. Its muscles have recovered.",
            f"Basado en tu sesión «{workout_name}» del {selected_routine['last_done']}. Sus músculos ya están recuperados.",
        )
        result["reasoning"] = f"{reason} {result['reasoning']}" if result["adjusted"] else reason
        result["adjusted"] = True

    if latest_was_hard and latest_workout_muscles:
        hard_note = pick(
            "Your last workout was very hard, so its muscles rest today and other muscle groups are trained.",
            "Tu último entreno fue muy duro, así que sus músculos descansan hoy y se entrenan otros grupos.",
        )
        existing = result["reasoning"].strip()
        result["reasoning"] = f"{existing} {hard_note}" if existing else hard_note
        result["adjusted"] = True

    if fatigue_is_high:
        note = pick(
            f"Latest fatigue was {fatigue['latest']}/10, so volume was trimmed to "
            f"{guidance['min_sets']}-{guidance['max_sets']} sets per exercise.",
            f"Tu última fatiga fue de {fatigue['latest']}/10, así que el volumen se redujo a "
            f"{guidance['min_sets']}-{guidance['max_sets']} series por ejercicio.",
        )
        existing = result["reasoning"].strip()
        result["reasoning"] = f"{existing} {note}" if existing else note
        result["adjusted"] = True

    if active_deload_pct > 0:
        plan_exercises = overtraining_service._apply_deload_to_exercises(plan_exercises, active_deload_pct)
        deload_note = pick(
            f"Deload week active: volume and load reduced by {active_deload_pct}%, target RPE capped at 6.",
            f"Semana de descarga activa: volumen y carga reducidos un {active_deload_pct} %, RPE objetivo limitado a 6.",
        )
        existing = result["reasoning"].strip()
        if deload_note not in existing:
            result["reasoning"] = f"{existing} {deload_note}".strip() if existing else deload_note
        result["adjusted"] = True

    try:
        saved = _data(db_session.table("workout_plans").upsert({
            "user_id": str(user_id), "plan_date": today, "routine_id": selected_routine_id,
            "title": workout_name, "exercises": plan_exercises, "is_rest_day": False,
            "ai_adjusted": bool(result["adjusted"]),
            "ai_reasoning": result["reasoning"] if result["adjusted"] else None,
            "updated_at": datetime.now(timezone.utc).isoformat(),
        }, on_conflict="user_id,plan_date").select("id").execute())
        if not saved:
            raise RuntimeError("Supabase did not return the workout plan ID")
        plan_id = saved[0]["id"]
    except Exception as err:
        logger.exception("Could not save daily workout plan")
        raise HTTPException(status_code=502, detail="Could not save daily workout plan") from err

    return {"plan_id": plan_id, "ai_adjusted": result["adjusted"],
            "reasoning": result["reasoning"], "rest_day": False, "sets_created": True}


_SET_ACTIONS = ("reduce_load", "reduce_reps", "drop_set", "stop_exercise")


def _remaining_sets(exercise: dict[str, Any]) -> list[dict[str, Any]]:
    return [
        set_row for set_row in exercise.get("sets") or []
        if isinstance(set_row, dict) and not set_row.get("is_completed")
    ]


def _heaviest_value(exercise: dict[str, Any], field: str) -> float | None:
    values = [
        float(set_row.get(field) or 0) for set_row in exercise.get("sets") or []
        if isinstance(set_row, dict) and float(set_row.get(field) or 0) > 0
    ]
    return max(values) if values else None


async def suggest_live_adjustment(workout: dict[str, Any]) -> list[dict[str, Any]]:
    """Return proposed changes for the live workout session JSON sent by the client."""
    exercises = workout.get("exercises")
    if not isinstance(exercises, list) or not exercises:
        raise HTTPException(status_code=422, detail="Workout has no exercises to evaluate")
    if any(not isinstance(exercise.get("exercise_id"), str) for exercise in exercises):
        raise HTTPException(status_code=422, detail="Workout exercises are missing IDs")
    schema = {
        "type": "array", "items": {"type": "object", "additionalProperties": False,
            "properties": {"action": {"type": "string", "enum": list(_SET_ACTIONS)},
                "exercise_id": {"type": "string"}, "reason": {"type": "string"},
                "new_weight_kg": {"anyOf": [{"type": "number", "minimum": 0}, {"type": "null"}]},
                "new_reps": {"anyOf": [{"type": "integer", "minimum": 1}, {"type": "null"}]}},
            "required": ["action", "exercise_id", "reason", "new_weight_kg", "new_reps"]},
    }
    workout_context = {key: workout.get(key) for key in ("name", "duration_seconds", "user_goal", "exercises")}
    result = await _request_json(json.dumps({
        "workout": workout_context,
        "instruction": "You are coaching a workout in progress. "
            "Suggest only specific, conservative changes to the sets that are not completed yet: "
            "reduce_load with a new_weight_kg value and new_reps null, "
            "reduce_reps with a new_reps value and new_weight_kg null, "
            "drop_set with both new_weight_kg and new_reps null, "
            "or stop_exercise with both new_weight_kg and new_reps null on the affected exercise. "
            "Warmup sets are preparation, not fatigue evidence. Weigh drop and failure sets by their RPE. "
            "Respect the routine targets and the user's goal when choosing values. "
            "Return an empty list when the current plan can be kept as is."
            + (
                " Write each \"reason\" in natural Spanish while keeping JSON keys, action values and exercise_id unchanged."
                if get_language() == "es" else ""
            ),
    }), schema)
    by_id = {str(exercise.get("exercise_id")): exercise for exercise in exercises}
    suggestions: list[dict[str, Any]] = []
    for item in result:
        if (
            not isinstance(item, dict)
            or item.get("exercise_id") not in by_id
            or item.get("action") not in _SET_ACTIONS
            or not isinstance(item.get("reason"), str)
        ):
            raise HTTPException(status_code=502, detail="The AI returned invalid workout adjustments")
        exercise = by_id[item["exercise_id"]]
        if not _remaining_sets(exercise):
            continue
        if item["action"] == "reduce_load":
            new_weight = item.get("new_weight_kg")
            reference = _heaviest_value(exercise, "weight_kg")
            if (
                not isinstance(new_weight, (int, float)) or isinstance(new_weight, bool)
                or new_weight <= 0 or (reference is not None and new_weight >= reference)
            ):
                raise HTTPException(status_code=502, detail="The AI suggested a load that is not a reduction")
        elif item["action"] == "reduce_reps":
            new_reps = item.get("new_reps")
            reference = _heaviest_value(exercise, "reps")
            if (
                not isinstance(new_reps, int) or isinstance(new_reps, bool)
                or new_reps < 1 or (reference is not None and new_reps >= reference)
            ):
                raise HTTPException(status_code=502, detail="The AI suggested reps that are not a reduction")
        else:
            item = {key: value for key, value in item.items() if key not in ("new_weight_kg", "new_reps")}
        suggestions.append(item)
    return suggestions
