from datetime import datetime, timezone
from unittest.mock import MagicMock, patch

from fastapi.testclient import TestClient
from main import app

from app.schemas.health import HealthActivitySummary
from app.services.calorie_adjustment_service import classify_objective, propose_adjustment
from app.services.user_profile_service import calculate_calorie_goal
from tests.auth_helpers import auth_headers

client = TestClient(app)

USER_ID = "11111111-1111-1111-1111-111111111111"
ADJUSTMENT_ID = "33333333-3333-3333-3333-333333333333"

PENDING_ROW = {
    "id": ADJUSTMENT_ID,
    "user_id": USER_ID,
    "previous_goal": 2200,
    "proposed_goal": 2050,
    "reason": "Your average intake is 2280 kcal against a 2200 kcal goal, so the deficit is not happening.",
    "status": "pending",
    "created_at": "2099-01-01T00:00:00+00:00",
}

REJECTED_ROW = {
    **PENDING_ROW,
    "status": "rejected",
    "created_at": "2099-01-01T00:00:00+00:00",
}

ACCEPTED_ROW = {
    **PENDING_ROW,
    "status": "accepted",
    "created_at": "2099-01-01T00:00:00+00:00",
}


def _metrics(**overrides) -> dict:
    base = {
        "goal": 2200,
        "objective": "lose weight",
        "avg_intake": 2280,
        "days_logged": 7,
        "days_within": 6,
        "compliance": 0.86,
        "volume_this_week": 12000,
        "volume_prev_week": 9000,
    }
    return {**base, **overrides}


def test_each_gender_gets_its_own_formula():
    assert calculate_calorie_goal(70, 170, 30, "Male", "Maintenance") == 2022
    assert calculate_calorie_goal(70, 170, 30, "Female", "Maintenance") == 1814


def test_both_weight_loss_labels_get_the_same_deficit():
    profile = (80, 175, 30, "male")
    maintenance = calculate_calorie_goal(*profile, "Maintenance")
    assert calculate_calorie_goal(*profile, "Weight Loss") == maintenance - 500
    assert calculate_calorie_goal(*profile, "Lose Weight") == maintenance - 500


def test_goal_is_never_lowered_past_a_500_kcal_deficit():
    at_limit = propose_adjustment(_metrics(goal=2200, deficit_floor=2200))
    assert at_limit["has_change"] is False
    assert "2200 kcal safety floor" in at_limit["reason"]
    assert propose_adjustment(_metrics(goal=2200, deficit_floor=2100))["proposed_goal"] == 2100
    assert propose_adjustment(_metrics(goal=2200, deficit_floor=2150))["has_change"] is False  # step under 100
    assert propose_adjustment(_metrics(goal=2000, deficit_floor=2100))["has_change"] is False  # already past it


def test_objectives_map_to_the_three_rule_branches():
    assert classify_objective("lose weight") == "fat_loss"
    assert classify_objective("Weight Loss") == "fat_loss"
    assert classify_objective("Hypertrophy") == "muscle_gain"
    assert classify_objective("strength") == "muscle_gain"
    assert classify_objective("maintain") == "maintenance"
    assert classify_objective(None) == "maintenance"


def test_high_activity_holds_a_fat_loss_cut():
    result = propose_adjustment(_metrics(health=HealthActivitySummary(
        connected=True, source="preview", steps_avg_7d=11000, active_calories_avg_7d=520,
    )))

    assert result["has_change"] is False
    assert result["proposed_goal"] == 2200
    assert "Activity is already widening the deficit" in result["reason"]


def test_low_activity_cut_suggests_walking_instead():
    result = propose_adjustment(_metrics(health=HealthActivitySummary(
        connected=True, source="preview", steps_avg_7d=2500, active_calories_avg_7d=90,
    )))

    assert result["has_change"] is True
    assert result["proposed_goal"] == 2050
    assert "daily walk" in result["reason"]


def test_activity_raises_a_maintenance_target():
    result = propose_adjustment(_metrics(
        objective="maintenance",
        health=HealthActivitySummary(
            connected=True, source="preview", steps_avg_7d=9000, active_calories_avg_7d=420,
        ),
    ))

    assert result["has_change"] is True
    assert result["proposed_goal"] == 2305
    assert "active kcal" in result["reason"]


def test_activity_raises_a_muscle_gain_target():
    result = propose_adjustment(_metrics(
        objective="hypertrophy",
        health=HealthActivitySummary(
            connected=True, source="preview", steps_avg_7d=9000, active_calories_avg_7d=420,
        ),
    ))

    assert result["has_change"] is True
    assert result["proposed_goal"] == 2505
    assert "Training volume rose" in result["reason"]
    assert "active kcal" in result["reason"]


def test_fat_loss_with_high_compliance_lowers_the_goal():
    result = propose_adjustment(_metrics())

    assert result["has_change"] is True
    assert result["proposed_goal"] == 2050
    assert "deficit is not happening" in result["reason"]


def test_fat_loss_never_goes_below_the_safety_floor():
    result = propose_adjustment(_metrics(goal=1250, avg_intake=1300))

    assert result["proposed_goal"] == 1250
    assert result["has_change"] is False
    assert "floor" in result["reason"]


def test_fat_loss_holds_when_the_deficit_is_already_working():
    result = propose_adjustment(_metrics(avg_intake=1800))

    assert result["has_change"] is False
    assert "deficit is working" in result["reason"]


def test_low_compliance_returns_logging_advice_and_no_change():
    result = propose_adjustment(_metrics(objective="lose weight", days_within=3, compliance=0.43))

    assert result["has_change"] is False
    assert result["proposed_goal"] == 2200
    assert "Consistency first" in result["reason"]


def test_muscle_gain_raises_the_goal_when_volume_rises():
    result = propose_adjustment(_metrics(objective="hypertrophy"))

    assert result["has_change"] is True
    assert result["proposed_goal"] == 2400
    assert "volume rose from 9000 kg to 12000 kg" in result["reason"]


def test_muscle_gain_holds_when_volume_flat_or_unknown():
    flat = propose_adjustment(_metrics(objective="hypertrophy", volume_this_week=9000))
    first_week = propose_adjustment(_metrics(objective="hypertrophy", volume_prev_week=0))

    assert flat["has_change"] is False
    assert first_week["has_change"] is False
    assert "not rising" in flat["reason"]


def test_high_fatigue_raises_the_goal_in_proportion():
    result = propose_adjustment(_metrics(objective="maintain", goal=2200, fatigue_latest=8))

    assert result["has_change"] is True
    assert result["proposed_goal"] == 2320  # (8 - 5) x 40 kcal
    assert "8.0/10" in result["reason"]


def test_fatigue_bump_is_capped():
    result = propose_adjustment(_metrics(objective="hypertrophy", goal=2200, fatigue_latest=10))

    assert result["proposed_goal"] == 2400  # 5 x 40 = 200, the cap
    assert "training quality" in result["reason"]


def test_fatigue_during_a_cut_never_goes_past_maintenance():
    raised = propose_adjustment(_metrics(goal=2000, maintenance=2100, fatigue_latest=9))
    at_maintenance = propose_adjustment(_metrics(goal=2100, maintenance=2100, fatigue_latest=9))

    assert raised["proposed_goal"] == 2100
    assert "keeping a deficit" in raised["reason"]
    assert at_maintenance["has_change"] is False
    assert "already at maintenance" in at_maintenance["reason"]


def test_fatigue_at_the_ceiling_keeps_the_goal():
    result = propose_adjustment(_metrics(objective="maintain", goal=5000, fatigue_latest=9))

    assert result["has_change"] is False
    assert "5000 kcal ceiling" in result["reason"]


def test_fatigue_at_or_below_the_threshold_changes_nothing():
    for level in (5, "tired"):
        assert not propose_adjustment(_metrics(fatigue_latest=level))["reason"].startswith("Your latest workout fatigue")


def test_metrics_set_a_deficit_floor_500_kcal_under_maintenance():
    from app.services.calorie_adjustment_service import MAX_DAILY_DEFICIT, collect_metrics

    supabase = _supabase([])
    supabase._users.select.return_value.eq.return_value.limit.return_value.execute.return_value = MagicMock(
        data=[{"calorie_goal": 2200, "objective": "lose weight", "weight": 70, "height": 170, "age": 30,
               "gender": "Male"}]
    )
    with patch("app.services.calorie_adjustment_service.get_activity_summary", return_value=None):
        metrics = collect_metrics(supabase, USER_ID, today="2026-10-14")

    maintenance = calculate_calorie_goal(70, 170, 30, "Male", None)
    assert metrics["maintenance"] == maintenance
    assert metrics["deficit_floor"] == maintenance - MAX_DAILY_DEFICIT
    assert metrics["days_logged"] == 7
    assert metrics["days_within"] == 7


def test_metrics_without_a_body_profile_still_have_a_deficit_floor():
    from app.services.calorie_adjustment_service import MAX_DAILY_DEFICIT, collect_metrics

    supabase = _supabase([])
    supabase._users.select.return_value.eq.return_value.limit.return_value.execute.return_value = MagicMock(
        data=[{"calorie_goal": 1655, "objective": "Lose Weight", "weight": None, "height": None, "age": None}]
    )
    with patch("app.services.calorie_adjustment_service.get_activity_summary", return_value=None):
        metrics = collect_metrics(supabase, USER_ID, today="2026-10-14")

    maintenance = calculate_calorie_goal(None, None, None, None, None)
    assert metrics["deficit_floor"] == maintenance - MAX_DAILY_DEFICIT
    # The goal is already 500 under the typical maintenance, so it must not go lower.
    assert propose_adjustment({**metrics, "goal": 1655, "compliance": 1.0, "avg_intake": 1700})["has_change"] is False


def test_meals_count_for_the_users_local_day():
    from datetime import timedelta

    from app.services.calorie_adjustment_service import _day_key

    madrid = timezone(timedelta(hours=1))
    # 00:30 in Madrid on the 14th is still the 13th in UTC.
    assert _day_key("2026-10-13T23:30:00Z", madrid) == "2026-10-14"
    assert _day_key("2026-10-13T23:30:00Z") == "2026-10-13"


def test_metrics_split_volume_by_week_and_keep_the_latest_fatigue():
    from app.services.calorie_adjustment_service import collect_metrics

    supabase = _supabase([])
    sets = [{"exercise_id": "", "weight": 100, "reps": 5, "is_done": True},
            {"exercise_id": "", "weight": 100, "reps": 5, "is_done": False}]
    supabase.table.side_effect = None
    workouts = MagicMock()
    workouts.select.return_value.eq.return_value.gte.return_value.execute.return_value = MagicMock(data=[
        {"start_time": "2026-10-13T10:00:00Z", "fatigue_level": 7, "workout_sets": sets},
        {"start_time": "2026-10-10T10:00:00Z", "fatigue_level": "bad", "workout_sets": sets},
        {"start_time": "2026-10-02T10:00:00Z", "fatigue_level": None, "workout_sets": sets},
        {"start_time": None},
        {"start_time": "not a date"},
    ])
    tables = {"users": supabase._users, "meals": _supabase([]).table("meals"), "workouts": workouts}
    supabase.table.side_effect = lambda name: tables[name]
    with patch("app.services.calorie_adjustment_service.get_activity_summary", return_value=None), \
         patch("app.services.calorie_adjustment_service._utc_now",
               return_value=datetime(2026, 10, 14, 12, tzinfo=timezone.utc)):
        metrics = collect_metrics(supabase, USER_ID, today="2026-10-14")

    assert metrics["volume_this_week"] == 1000  # undone sets are not counted
    assert metrics["volume_prev_week"] == 500
    assert metrics["fatigue_latest"] == 7
    assert metrics["fatigue_workouts"] == 1


def _supabase(pending: list[dict], metrics_overrides: dict | None = None) -> MagicMock:
    users = MagicMock()
    users.select.return_value.eq.return_value.limit.return_value.execute.return_value = MagicMock(
        data=[{"calorie_goal": 2200, "objective": "lose weight"}]
    )
    users.update.return_value.eq.return_value.eq.return_value.select.return_value.execute.return_value = MagicMock(
        data=[{"calorie_goal": 2050}]
    )
    meals = MagicMock()
    meals.select.return_value.eq.return_value.gte.return_value.execute.return_value = MagicMock(
        data=[{"calories": 2200, "consumed_at": f"2026-10-{day:02d}T12:00:00Z"} for day in range(8, 15)]
    )
    workouts = MagicMock()
    workouts.select.return_value.eq.return_value.gte.return_value.execute.return_value = MagicMock(data=[])
    adjustments = MagicMock()
    adjustments.select.return_value.eq.return_value.order.return_value.limit.return_value.execute.return_value = MagicMock(
        data=pending
    )
    adjustments.select.return_value.eq.return_value.eq.return_value.limit.return_value.execute.return_value = MagicMock(
        data=pending
    )
    adjustments.select.return_value.eq.return_value.eq.return_value.order.return_value.limit.return_value.execute.return_value = MagicMock(
        data=pending
    )
    adjustments.insert.return_value.select.return_value.execute.return_value = MagicMock(data=[PENDING_ROW])
    flip = {"status": "pending"}
    adjustments.update.return_value.eq.return_value.eq.return_value.select.return_value.execute.side_effect = (
        lambda: MagicMock(data=[{**PENDING_ROW, "status": flip["status"]}])
    )
    supabase = MagicMock()
    supabase.table.side_effect = lambda name: {
        "users": users, "meals": meals, "workouts": workouts, "ai_calorie_adjustments": adjustments,
    }[name]
    supabase._users = users
    supabase._adjustments = adjustments
    supabase._flip = flip
    return supabase


def test_endpoint_returns_the_pending_proposal():
    supabase = _supabase([PENDING_ROW])
    with patch("app.services.calorie_adjustment_service.get_supabase", return_value=supabase):
        response = client.get("/api/v1/ai/calorie-adjustment", params={"user_id": USER_ID}, headers=auth_headers(USER_ID))

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["adjustment_id"] == ADJUSTMENT_ID
    assert body["has_change"] is True
    assert body["proposed_goal"] == 2050
    assert body["reason"] == PENDING_ROW["reason"]


def test_endpoint_stores_the_proposal_once_when_none_is_pending():
    supabase = _supabase([])
    with patch("app.services.calorie_adjustment_service.get_supabase", return_value=supabase):
        response = client.get("/api/v1/ai/calorie-adjustment", params={"user_id": USER_ID}, headers=auth_headers(USER_ID))
        inserted = supabase._adjustments.insert.call_args[0][0]

    assert response.status_code == 200, response.text
    assert inserted["previous_goal"] == 2200
    assert inserted["proposed_goal"] == 2050
    assert inserted["status"] == "pending"


def test_endpoint_returns_advice_without_storing_when_compliance_is_low():
    supabase = _supabase([])
    supabase.table.side_effect = lambda name: {
        "users": supabase._users,
        "meals": _low_compliance_meals(),
        "workouts": _no_workouts(),
        "ai_calorie_adjustments": supabase._adjustments,
    }[name]
    with patch("app.services.calorie_adjustment_service.get_supabase", return_value=supabase):
        response = client.get("/api/v1/ai/calorie-adjustment", params={"user_id": USER_ID}, headers=auth_headers(USER_ID))

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["has_change"] is False
    assert body["adjustment_id"] is None
    assert "Consistency first" in body["reason"]
    assert not supabase._adjustments.insert.called


def test_rejected_proposal_is_not_recomputed_inside_the_cooldown():
    supabase = _supabase([REJECTED_ROW])
    with patch("app.services.calorie_adjustment_service.get_supabase", return_value=supabase):
        response = client.get("/api/v1/ai/calorie-adjustment", params={"user_id": USER_ID}, headers=auth_headers(USER_ID))

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["adjustment_id"] == ADJUSTMENT_ID
    assert body["status"] == "rejected"
    assert not supabase._adjustments.insert.called


def test_accepting_the_proposal_updates_the_saved_goal():
    supabase = _supabase([PENDING_ROW])
    supabase._flip["status"] = "accepted"
    with patch("app.services.calorie_adjustment_service.get_supabase", return_value=supabase):
        response = client.post(
            "/api/v1/ai/calorie-adjustment/decision",
            json={"user_id": USER_ID, "adjustment_id": ADJUSTMENT_ID, "status": "accepted"},
            headers=auth_headers(USER_ID),
        )

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["calorie_goal"] == 2050
    assert body["status"] == "accepted"
    assert supabase._users.update.call_args[0][0] == {"calorie_goal": 2050}
    assert supabase._adjustments.update.call_args[0][0] == {"status": "accepted"}


def test_rejecting_leaves_the_saved_goal_alone():
    supabase = _supabase([PENDING_ROW])
    supabase._flip["status"] = "rejected"
    with patch("app.services.calorie_adjustment_service.get_supabase", return_value=supabase):
        response = client.post(
            "/api/v1/ai/calorie-adjustment/decision",
            json={"user_id": USER_ID, "adjustment_id": ADJUSTMENT_ID, "status": "rejected"},
            headers=auth_headers(USER_ID),
        )

    assert response.status_code == 200
    body = response.json()
    assert body["calorie_goal"] == 2200
    assert body["status"] == "rejected"
    assert not supabase._users.update.called
    assert supabase._adjustments.update.call_args[0][0] == {"status": "rejected"}


def test_deciding_an_already_decided_proposal_changes_nothing():
    supabase = _supabase([ACCEPTED_ROW])
    with patch("app.services.calorie_adjustment_service.get_supabase", return_value=supabase):
        response = client.post(
            "/api/v1/ai/calorie-adjustment/decision",
            json={"user_id": USER_ID, "adjustment_id": ADJUSTMENT_ID, "status": "rejected"},
            headers=auth_headers(USER_ID),
        )

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["status"] == "accepted"
    assert body["calorie_goal"] == 2050
    assert not supabase._users.update.called
    assert not supabase._adjustments.update.called


def test_lost_race_on_insert_returns_the_existing_pending_proposal():
    supabase = _supabase([])
    supabase._adjustments.insert.return_value.select.return_value.execute.side_effect = Exception(
        'APIError: 23505 duplicate key value violates unique constraint "ai_calorie_adjustments_one_pending_idx"'
    )
    supabase._adjustments.select.return_value.eq.return_value.eq.return_value.order.return_value.limit.return_value.execute.return_value = MagicMock(
        data=[PENDING_ROW]
    )
    with patch("app.services.calorie_adjustment_service.get_supabase", return_value=supabase):
        response = client.get("/api/v1/ai/calorie-adjustment", params={"user_id": USER_ID}, headers=auth_headers(USER_ID))

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["adjustment_id"] == ADJUSTMENT_ID
    assert body["status"] == "pending"


def test_unexpected_read_errors_are_not_reported_as_a_missing_table():
    supabase = _supabase([])
    supabase._adjustments.select.return_value.eq.return_value.order.return_value.limit.return_value.execute.side_effect = Exception(
        "connection reset by peer"
    )
    with patch("app.services.calorie_adjustment_service.get_supabase", return_value=supabase):
        response = client.get("/api/v1/ai/calorie-adjustment", params={"user_id": USER_ID}, headers=auth_headers(USER_ID))

    assert response.status_code == 502
    assert "table is missing" not in response.json()["detail"]


def _low_compliance_meals() -> MagicMock:
    meals = MagicMock()
    meals.select.return_value.eq.return_value.gte.return_value.execute.return_value = MagicMock(
        data=[{"calories": 3000, "consumed_at": "2026-10-14T12:00:00Z"}]
    )
    return meals


def _no_workouts() -> MagicMock:
    workouts = MagicMock()
    workouts.select.return_value.eq.return_value.gte.return_value.execute.return_value = MagicMock(data=[])
    return workouts
