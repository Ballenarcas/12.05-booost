"""Premium workout statistics: estimated 1RM, plateaus, weekly hard sets and cardio progression.

Every figure is computed from the user's own logged sets. Nothing here recommends a load:
the 1RM is an estimate from a set the user already lifted, and a plateau is only reported.
"""
import logging
from collections import defaultdict
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from typing import Any, Iterable
from uuid import UUID

from fastapi import HTTPException

from app.db.supabase_client import get_supabase
from app.schemas.workout_statistics import (
    AdvancedWorkoutStatisticsResponse,
    CardioExerciseProgress,
    CardioPeriodTotals,
    CardioProgression,
    CardioProgressionPoint,
    ExerciseOneRepMax,
    ExercisePlateau,
    MuscleHardSets,
    OneRepMaxPoint,
    WorkoutStatisticsRange,
)
from app.services.exercise_catalog import exercise_label, get_cached_exercise
from app.services.workout_statistics_service import (
    _bucket_date,
    _first_nested,
    _is_completed_set,
    _local_date,
    _parse_datetime,
    _primary_muscle,
    _to_number,
    resolve_range_bounds,
)

logger = logging.getLogger(__name__)

_ADVANCED_SELECT = (
    "id,start_time,end_time,"
    "workout_sets(set_number,reps,weight,rpe,is_done,exercise_id,duration_seconds,distance_km,"
    "exercises(name,muscle_group,muscles))"
)

# Rep-based 1RM formulas lose accuracy fast above about a dozen reps.
E1RM_MAX_REPS = 12
# A set without an RPE counts as hard; one rated below this was a warm-up or an easy set.
HARD_SET_MIN_RPE = 7.0
# Plateaus are always read from the last 8 weeks, whatever range is on screen.
PLATEAU_WINDOW = timedelta(days=56)
PLATEAU_MIN_SESSIONS = 4
PLATEAU_MIN_STALLED_SESSIONS = 3
PLATEAU_MIN_DAYS = 14
# An exercise not trained for 3 weeks was dropped, not stalled.
PLATEAU_RECENT_DAYS = 21
# A new best must beat the previous one by more than 1% to count as progress.
IMPROVEMENT_THRESHOLD = 0.01
MAX_ONE_REP_MAX_EXERCISES = 12
MAX_CARDIO_EXERCISES = 6


@dataclass(frozen=True)
class _StrengthSession:
    exercise_id: str
    name: str
    started_at: datetime
    day: date
    e1rm: float
    weight: float
    reps: int


@dataclass(frozen=True)
class _CardioSession:
    exercise_id: str
    name: str
    started_at: datetime
    day: date
    duration_seconds: int
    distance_km: float


def estimate_one_rep_max(weight_kg: float, reps: int) -> float | None:
    """Epley estimate from one set, or None when the set cannot give a reliable estimate."""
    if weight_kg <= 0 or reps < 1 or reps > E1RM_MAX_REPS:
        return None
    return weight_kg if reps == 1 else weight_kg * (1 + reps / 30)


def _exercise_name(exercise_id: str, metadata: dict[str, Any] | None) -> str:
    name = metadata.get("name") if metadata else None
    if not isinstance(name, str) or not name.strip():
        cached = get_cached_exercise(exercise_id) if exercise_id else None
        name = cached.name if cached else ""
    name = (name or "").strip()
    return exercise_label(name) if name else "Exercise"


def _is_cardio(exercise_id: str, metadata: dict[str, Any] | None, set_row: dict[str, Any]) -> bool:
    if set_row.get("duration_seconds") is not None or set_row.get("distance_km") is not None:
        return True
    if metadata:
        group = str(metadata.get("muscle_group") or "").casefold()
        muscles = metadata.get("muscles")
        if "cardio" in group or (isinstance(muscles, list) and any("cardio" in str(m).casefold() for m in muscles)):
            return True
    cached = get_cached_exercise(exercise_id) if exercise_id else None
    if cached is None:
        return False
    return (
        "cardio" in (cached.category or "").casefold()
        or "cardio" in (cached.muscle_group or "").casefold()
        or any("cardio" in m.casefold() for m in (cached.muscles or []))
    )


def _muscle_for(exercise_id: str, metadata: dict[str, Any] | None) -> str | None:
    muscle = _primary_muscle(metadata)
    if muscle is None:
        cached = get_cached_exercise(exercise_id) if exercise_id else None
        if cached and cached.muscles:
            muscle = next((m.strip() for m in cached.muscles if isinstance(m, str) and m.strip()), None)
    return muscle


def _change_pct(current: float, previous: float | None) -> float | None:
    if previous is None or previous <= 0:
        return None
    return round((current - previous) / previous * 100, 1)


def _pace(sessions: list[_CardioSession]) -> float | None:
    """Seconds per km across sessions that logged both time and distance."""
    timed = [s for s in sessions if s.duration_seconds > 0 and s.distance_km > 0]
    distance = sum(s.distance_km for s in timed)
    if distance <= 0:
        return None
    return round(sum(s.duration_seconds for s in timed) / distance, 1)


def _totals(sessions: list[_CardioSession]) -> CardioPeriodTotals:
    return CardioPeriodTotals(
        sessions=len(sessions),
        duration_seconds=sum(s.duration_seconds for s in sessions),
        distance_km=round(sum(s.distance_km for s in sessions), 2),
    )


def _find_plateau(sessions: list[_StrengthSession], end: datetime, offset: int) -> ExercisePlateau | None:
    """Report a stall: enough recent sessions and no new best by more than 1% for a while."""
    if len(sessions) < PLATEAU_MIN_SESSIONS:
        return None
    end_day = _local_date(end, offset)
    last = sessions[-1]
    if (end_day - last.day).days > PLATEAU_RECENT_DAYS:
        return None

    best = sessions[0]
    best_index = 0
    for index, session in enumerate(sessions[1:], start=1):
        if session.e1rm > best.e1rm * (1 + IMPROVEMENT_THRESHOLD):
            best, best_index = session, index
    stalled_sessions = len(sessions) - 1 - best_index
    stalled_days = (last.day - best.day).days
    if stalled_sessions < PLATEAU_MIN_STALLED_SESSIONS or stalled_days < PLATEAU_MIN_DAYS:
        return None
    return ExercisePlateau(
        exercise_id=last.exercise_id,
        name=last.name,
        best_e1rm_kg=round(max(s.e1rm for s in sessions), 1),
        last_e1rm_kg=round(last.e1rm, 1),
        last_improvement_date=best.day,
        last_session_date=last.day,
        sessions_since_improvement=stalled_sessions,
        days_since_improvement=(end_day - best.day).days,
    )


def _read_sessions(
    rows: Iterable[dict[str, Any]],
    *,
    load_start: datetime,
    range_start: datetime,
    range_end: datetime,
    offset: int,
) -> tuple[list[_StrengthSession], list[_CardioSession], dict[str, int], dict[str, str]]:
    """Turn completed workout rows into one best strength session and one cardio session per exercise."""
    strength: list[_StrengthSession] = []
    cardio: list[_CardioSession] = []
    hard_sets: dict[str, int] = defaultdict(int)
    muscle_labels: dict[str, str] = {}
    seen_workouts: set[str] = set()

    for workout_index, row in enumerate(rows):
        if not isinstance(row, dict) or not row.get("end_time"):
            continue
        workout_key = str(row.get("id") or f"row-{workout_index}")
        started_at = _parse_datetime(row.get("start_time"))
        if workout_key in seen_workouts or started_at is None:
            continue
        if started_at < load_start or started_at > range_end:
            continue
        seen_workouts.add(workout_key)
        in_range = started_at >= range_start
        day = _local_date(started_at, offset)

        best_sets: dict[str, tuple[float, float, int, str]] = {}
        cardio_sums: dict[str, list[Any]] = {}
        seen_sets: set[tuple[str, str]] = set()
        for set_index, set_row in enumerate(row.get("workout_sets") or []):
            if not isinstance(set_row, dict) or not _is_completed_set(set_row):
                continue
            exercise_id = str(set_row.get("exercise_id") or "")
            set_number = set_row.get("set_number")
            dedupe_key = (exercise_id, str(set_number) if set_number is not None else f"row-{set_index}")
            if not exercise_id or dedupe_key in seen_sets:
                continue
            seen_sets.add(dedupe_key)
            metadata = _first_nested(set_row.get("exercises"))

            if _is_cardio(exercise_id, metadata, set_row):
                duration = _to_number(set_row.get("duration_seconds")) or 0.0
                distance = _to_number(set_row.get("distance_km")) or 0.0
                if duration <= 0 and distance <= 0:
                    continue
                sums = cardio_sums.setdefault(exercise_id, [0, 0.0, _exercise_name(exercise_id, metadata)])
                sums[0] += int(max(0.0, duration))
                sums[1] += max(0.0, distance)
                continue

            reps_value = _to_number(set_row.get("reps"))
            reps = int(reps_value) if reps_value is not None and reps_value > 0 else 0
            if reps <= 0:
                continue
            weight = _to_number(set_row.get("weight")) or 0.0

            if in_range:
                rpe = _to_number(set_row.get("rpe"))
                muscle = _muscle_for(exercise_id, metadata)
                if muscle is not None and (rpe is None or rpe >= HARD_SET_MIN_RPE):
                    key = muscle.casefold()
                    muscle_labels.setdefault(key, muscle)
                    hard_sets[key] += 1

            e1rm = estimate_one_rep_max(weight, reps)
            if e1rm is not None and (exercise_id not in best_sets or e1rm > best_sets[exercise_id][0]):
                best_sets[exercise_id] = (e1rm, weight, reps, _exercise_name(exercise_id, metadata))

        for exercise_id, (e1rm, weight, reps, name) in best_sets.items():
            strength.append(_StrengthSession(exercise_id, name, started_at, day, e1rm, weight, reps))
        for exercise_id, (duration, distance, name) in cardio_sums.items():
            cardio.append(_CardioSession(exercise_id, name, started_at, day, duration, distance))

    strength.sort(key=lambda s: s.started_at)
    cardio.sort(key=lambda s: s.started_at)
    return strength, cardio, hard_sets, muscle_labels


def _one_rep_maxes(
    sessions: list[_StrengthSession],
    range_start: datetime,
    previous_start: datetime,
) -> list[ExerciseOneRepMax]:
    by_exercise: dict[str, list[_StrengthSession]] = defaultdict(list)
    for session in sessions:
        by_exercise[session.exercise_id].append(session)

    results: list[ExerciseOneRepMax] = []
    for exercise_id, items in by_exercise.items():
        current = [s for s in items if s.started_at >= range_start]
        if not current:
            continue
        previous = [s for s in items if previous_start <= s.started_at < range_start]
        top = max(current, key=lambda s: s.e1rm)
        previous_best = round(max(s.e1rm for s in previous), 1) if previous else None
        daily: dict[date, float] = {}
        for session in current:
            daily[session.day] = max(daily.get(session.day, 0.0), session.e1rm)
        current_e1rm = round(top.e1rm, 1)
        results.append(ExerciseOneRepMax(
            exercise_id=exercise_id,
            name=top.name,
            sessions=len(current),
            current_e1rm_kg=current_e1rm,
            best_weight_kg=round(top.weight, 2),
            best_reps=top.reps,
            previous_e1rm_kg=previous_best,
            change_pct=_change_pct(current_e1rm, previous_best),
            history=[OneRepMaxPoint(date=day, e1rm_kg=round(value, 1)) for day, value in sorted(daily.items())],
        ))
    results.sort(key=lambda item: (-item.sessions, -item.current_e1rm_kg, item.name.casefold()))
    return results[:MAX_ONE_REP_MAX_EXERCISES]


def _cardio_progression(
    sessions: list[_CardioSession],
    *,
    range_key: WorkoutStatisticsRange,
    range_start: datetime,
    previous_start: datetime,
) -> CardioProgression:
    current = [s for s in sessions if s.started_at >= range_start]
    previous = [s for s in sessions if previous_start <= s.started_at < range_start]

    buckets: dict[date, list[float]] = defaultdict(lambda: [0, 0.0])
    for session in current:
        bucket = buckets[_bucket_date(session.day, range_key)]
        bucket[0] += session.duration_seconds
        bucket[1] += session.distance_km
    points = [
        CardioProgressionPoint(date=day, duration_seconds=int(values[0]), distance_km=round(values[1], 2))
        for day, values in sorted(buckets.items())
    ]

    by_exercise: dict[str, list[_CardioSession]] = defaultdict(list)
    for session in current:
        by_exercise[session.exercise_id].append(session)
    exercises = [
        CardioExerciseProgress(
            exercise_id=exercise_id,
            name=items[-1].name,
            sessions=len(items),
            duration_seconds=sum(s.duration_seconds for s in items),
            distance_km=round(sum(s.distance_km for s in items), 2),
            pace_seconds_per_km=_pace(items),
            previous_pace_seconds_per_km=_pace([s for s in previous if s.exercise_id == exercise_id]),
        )
        for exercise_id, items in by_exercise.items()
    ]
    exercises.sort(key=lambda item: (-item.sessions, -item.duration_seconds, item.name.casefold()))
    return CardioProgression(
        current=_totals(current),
        previous=_totals(previous),
        points=points,
        exercises=exercises[:MAX_CARDIO_EXERCISES],
    )


def load_start_for(start: datetime, end: datetime) -> datetime:
    """Earliest workout needed: the previous period of equal length, or the plateau window."""
    return min(start - (end - start), end - PLATEAU_WINDOW)


def aggregate_advanced_statistics(
    rows: Iterable[dict[str, Any]] | None,
    *,
    range_key: WorkoutStatisticsRange,
    start: datetime,
    end: datetime,
    timezone_offset_minutes: int = 0,
) -> AdvancedWorkoutStatisticsResponse:
    range_start = _parse_datetime(start)
    range_end = _parse_datetime(end)
    if range_start is None or range_end is None or range_start >= range_end:
        raise ValueError("Statistics range bounds are invalid")
    previous_start = range_start - (range_end - range_start)
    plateau_start = range_end - PLATEAU_WINDOW

    strength, cardio, hard_sets, muscle_labels = _read_sessions(
        rows or [],
        load_start=load_start_for(range_start, range_end),
        range_start=range_start,
        range_end=range_end,
        offset=timezone_offset_minutes,
    )

    recent_by_exercise: dict[str, list[_StrengthSession]] = defaultdict(list)
    for session in strength:
        if session.started_at >= plateau_start:
            recent_by_exercise[session.exercise_id].append(session)
    plateaus = [
        plateau
        for items in recent_by_exercise.values()
        if (plateau := _find_plateau(items, range_end, timezone_offset_minutes)) is not None
    ]
    plateaus.sort(key=lambda item: (-item.days_since_improvement, item.name.casefold()))

    weeks_in_range = round((range_end - range_start).total_seconds() / timedelta(days=7).total_seconds(), 2)
    hard_set_items = [
        MuscleHardSets(
            muscle_group=muscle_labels[key],
            total_sets=count,
            weekly_average=round(count / weeks_in_range, 1),
        )
        for key, count in hard_sets.items()
        if count > 0
    ]
    hard_set_items.sort(key=lambda item: (-item.total_sets, item.muscle_group.casefold()))

    return AdvancedWorkoutStatisticsResponse(
        range=range_key,
        start_date=range_start,
        end_date=range_end,
        progression_granularity="week" if range_key == "3M" else "day",
        one_rep_maxes=_one_rep_maxes(strength, range_start, previous_start),
        plateau_window_days=PLATEAU_WINDOW.days,
        plateaus=plateaus,
        hard_set_min_rpe=HARD_SET_MIN_RPE,
        weeks_in_range=weeks_in_range,
        hard_sets=hard_set_items,
        cardio=_cardio_progression(
            cardio,
            range_key=range_key,
            range_start=range_start,
            previous_start=previous_start,
        ),
    )


def get_advanced_workout_statistics(
    user_id: UUID,
    range_key: WorkoutStatisticsRange,
    timezone_offset_minutes: int = 0,
    now: datetime | None = None,
) -> AdvancedWorkoutStatisticsResponse:
    supabase = get_supabase(admin=True)
    if supabase is None:
        raise HTTPException(status_code=503, detail="Supabase is not configured")

    start, end = resolve_range_bounds(range_key, now)
    try:
        rows = (
            supabase.table("workouts")
            .select(_ADVANCED_SELECT)
            .eq("user_id", str(user_id))
            .not_.is_("end_time", "null")
            .gte("start_time", load_start_for(start, end).isoformat())
            .lte("start_time", end.isoformat())
            .order("start_time")
            .execute()
            .data or []
        )
    except Exception as err:
        logger.exception("Failed to load advanced workout statistics")
        raise HTTPException(status_code=502, detail="Could not load advanced workout statistics") from err

    return aggregate_advanced_statistics(
        rows,
        range_key=range_key,
        start=start,
        end=end,
        timezone_offset_minutes=timezone_offset_minutes,
    )
