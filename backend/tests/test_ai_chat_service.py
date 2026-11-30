"""The coach respects recovery and accepts the minutes the user says they have."""

from datetime import datetime, timedelta, timezone
from uuid import uuid4

from app.core.local_day import LocalDay
from app.schemas.workout_log import WorkoutHistoryEntry, WorkoutHistoryExercise, WorkoutHistorySet
from app.services import ai_chat_service as coach
from app.services.exercise_catalog import load_cached_exercises, supabase_uuid_for

START = datetime(2026, 3, 10, tzinfo=timezone.utc)
DAY = LocalDay(START.date(), START, START + timedelta(days=1))


def _exercise(category):
    return next(e for e in load_cached_exercises() if e.category == category)


def _entry(category, days_ago, fatigue=None, rpe=None, joint_pain=()):
    exercise = _exercise(category)
    started = START - timedelta(days=days_ago) + timedelta(hours=10)
    return WorkoutHistoryEntry(
        id=uuid4(), name=category, started_at=started, duration_seconds=3600, fatigue_level=fatigue,
        joint_pain=list(joint_pain),
        exercises=[WorkoutHistoryExercise(
            exercise_id=supabase_uuid_for(exercise), name=exercise.name,
            sets=[WorkoutHistorySet(set_number=1, reps=8, weight_kg=50, rpe=rpe, is_completed=True)],
        )],
    )


def test_minutes_the_user_has_become_a_fact_but_never_another_unit():
    assert coach.session_minutes("Tengo 45 minutos para entrenar") == ["Time the user has for this session: 45 minutes"]
    assert coach.session_minutes("I have 30 min") == ["Time the user has for this session: 30 minutes"]
    assert coach.session_minutes("Tengo 2000 kcal") == []
    assert coach.session_minutes("Tengo 2 minutos") == []
    facts = coach.session_minutes("Tengo 45 minutos")
    assert coach.is_safe_chat_reply("En 45 minutos puedes hacer una sesión completa.", [], facts, [])
    assert not coach.is_safe_chat_reply("Come 45 kcal más.", [], facts, [])


def test_yesterday_and_a_very_hard_session_are_still_recovering():
    recovering, _ = coach.recovery([_entry("Chest", 1), _entry("Back", 2), _entry("Legs", 2, fatigue=9)], DAY)
    assert recovering == {"Chest", "Legs"}
    recovering, _ = coach.recovery([_entry("Back", 2, rpe=9.5)], DAY)
    assert recovering == {"Back"}


def test_recent_joint_pain_is_reported():
    _, joints = coach.recovery([_entry("Back", 3, joint_pain=["shoulder"]), _entry("Legs", 9, joint_pain=["knee"])], DAY)
    assert joints == {"shoulder"}


def test_without_a_bench_no_bench_exercise_is_offered():
    offered = coach.candidate_exercises("No tengo banco hoy, ¿qué hago de pecho?", [])
    names = [coach.get_cached_exercise(item["id"]).name for item in offered]
    assert names
    assert not [name for name in names if coach.BENCH_EXERCISE.search(name)]
    assert any(coach.BENCH_EXERCISE.search(coach.get_cached_exercise(item["id"]).name)
               for item in coach.candidate_exercises("¿Qué hago de pecho?", []))


def test_the_coach_only_sees_the_parts_of_the_app_that_are_on():
    facts = ["Time of day: evening", "Today so far: 483 of 3062 kcal, 20 of 152 g protein",
             "Left today: 2579 kcal, 132 g protein", "Last workout: 1 days ago (Push Day)",
             "Muscle groups still recovering, do not train today: Chest", 'Routine "Push": Bench 3 sets of 8 reps']
    training = coach.facts_for_mode(facts, "workouts")
    nutrition = coach.facts_for_mode(facts, "nutrition")
    assert coach.facts_for_mode(facts, "both") == facts
    assert not [f for f in training if "kcal" in f] and "Last workout: 1 days ago (Push Day)" in training
    assert not [f for f in nutrition[:-1] if "workout" in f.lower() or "Routine" in f] and facts[1] in nutrition
    assert "turned nutrition off" in training[-1] and "turned workouts off" in nutrition[-1]


def test_recovering_muscles_are_not_offered_unless_named():
    offered = coach.candidate_exercises("¿Qué entreno hoy?", [], avoid={"Chest"})
    assert offered
    assert all(coach.get_cached_exercise(item["id"]).category != "Chest" for item in offered)
