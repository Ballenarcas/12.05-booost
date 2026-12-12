import calendar
import logging
import math
from collections import defaultdict
from datetime import date, datetime, timedelta, timezone
from typing import Any, Iterable
from uuid import UUID

from fastapi import HTTPException

from app.db.supabase_client import get_supabase
from app.services.exercise_catalog import get_cached_exercise
from app.schemas.workout_statistics import (
    FatigueHistoryPoint,
    MuscleGroupVolume,
    MuscleRecencyEntry,
    VolumeProgressionPoint,
    WorkoutCalendarDay,
    WorkoutCalendarItem,
    WorkoutStatisticsRange,
    WorkoutStatisticsResponse,
)

logger = logging.getLogger(__name__)

_RANGE_MONTHS = {"1M": 1, "3M": 3}
_MUSCLE_RECENCY_DAYS = 30
_WORKOUT_SELECT = (
    "id,name,start_time,end_time,"
    "workout_sets(set_number,reps,weight,is_done,exercise_id,"
    "exercises(muscles))"
)
_MUSCLE_RECENCY_SELECT = (
    "id,name,start_time,end_time,"
    "workout_sets(set_number,reps,weight,is_done,exercise_id,"
    "exercises(muscle_group,muscles,muscles_secondary))"
)
_FATIGUE_SELECT = "id,name,start_time,fatigue_level"

_MUSCLE_TO_BODY_SLUGS: dict[str, tuple[str, ...]] = {
    "pectorals": ("chest",),
    "chest": ("chest",),
    "upper chest": ("chest",),
    "rear deltoids": ("deltoids",),
    "rear delts": ("deltoids",),
    "rotator cuff": ("deltoids",),
    "delts": ("deltoids",),
    "deltoids": ("deltoids",),
    "shoulders": ("deltoids",),
    "biceps": ("biceps",),
    "brachialis": ("biceps",),
    "triceps": ("triceps",),
    "forearms": ("forearm",),
    "forearm": ("forearm",),
    "grip muscles": ("forearm",),
    "wrist extensors": ("forearm",),
    "wrist flexors": ("forearm",),
    "wrists": ("forearm",),
    "hands": ("forearm",),
    "arms": ("biceps", "triceps"),
    "abs": ("abs",),
    "abdominals": ("abs",),
    "lower abs": ("abs",),
    "core": ("abs",),
    "serratus anterior": ("abs",),
    "obliques": ("obliques",),
    "traps": ("trapezius",),
    "trapezius": ("trapezius",),
    "levator scapulae": ("trapezius",),
    "neck": ("neck",),
    "sternocleidomastoid": ("neck",),
    "lats": ("upper-back",),
    "latissimus dorsi": ("upper-back",),
    "upper back": ("upper-back",),
    "rhomboids": ("upper-back",),
    "back": ("upper-back",),
    "spine": ("lower-back",),
    "lower back": ("lower-back",),
    "glutes": ("gluteal",),
    "gluteal": ("gluteal",),
    "abductors": ("gluteal",),
    "abductor": ("gluteal",),
    "quads": ("quadriceps",),
    "quadriceps": ("quadriceps",),
    "hip flexors": ("quadriceps",),
    "hamstrings": ("hamstring",),
    "hamstring": ("hamstring",),
    "adductors": ("adductors",),
    "adductor": ("adductors",),
    "inner thighs": ("adductors",),
    "groin": ("adductors",),
    "shins": ("tibialis",),
    "tibialis": ("tibialis",),
    "calves": ("calves",),
    "soleus": ("calves",),
    "ankles": ("calves",),
    "ankle stabilizers": ("calves",),
    "legs": ("quadriceps", "hamstring"),
}
_IGNORED_MUSCLE_NAMES = frozenset({"cardio", "cardiovascular system", "feet", "general"})


def _shift_months(value: datetime, months: int) -> datetime:
    """Shift a datetime by whole calendar months, clamping the day when needed."""
    month_index = value.month - 1 - months
    year = value.year + month_index // 12
    month = month_index % 12 + 1
    day = min(value.day, calendar.monthrange(year, month)[1])
    return value.replace(year=year, month=month, day=day)


def resolve_range_bounds(
    range_key: WorkoutStatisticsRange,
    now: datetime | None = None,
) -> tuple[datetime, datetime]:
    """Return the inclusive start and end instants for a statistics range."""
    end = (now or datetime.now(timezone.utc)).astimezone(timezone.utc)
    if range_key == "1W":
        start = end - timedelta(days=7)
    elif range_key in _RANGE_MONTHS:
        start = _shift_months(end, _RANGE_MONTHS[range_key])
    else:
        raise ValueError(f"Unsupported statistics range: {range_key}")
    return start, end


def _parse_datetime(value: Any) -> datetime | None:
    if isinstance(value, datetime):
        parsed = value
    elif isinstance(value, str) and value.strip():
        try:
            parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
        except ValueError:
            return None
    else:
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


def _to_number(value: Any) -> float | None:
    if isinstance(value, bool) or value is None:
        return None
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if math.isfinite(number) else None


def _fatigue_level(value: Any) -> int | None:
    """Return a valid 1-10 fatigue rating, ignoring missing or malformed values."""
    if isinstance(value, bool) or value is None:
        return None
    if isinstance(value, float) and not value.is_integer():
        return None
    try:
        level = int(value)
    except (TypeError, ValueError):
        return None
    return level if 1 <= level <= 10 else None


def _is_completed_set(set_row: dict[str, Any]) -> bool:
    value = set_row.get("is_done", set_row.get("is_completed"))
    if isinstance(value, str):
        return value.strip().lower() in {"true", "t", "1", "yes"}
    if isinstance(value, (int, float)):
        return value == 1
    return value is True


def _first_nested(value: Any) -> dict[str, Any] | None:
    if isinstance(value, dict):
        return value
    if isinstance(value, list) and value and isinstance(value[0], dict):
        return value[0]
    return None


def _primary_muscle(exercise: Any) -> str | None:
    """Use exactly one canonical primary muscle so volume is never double counted.

    The catalogue stores an ordered primary-muscle list; secondary muscles are
    intentionally ignored for distribution. Exercises without primary metadata
    remain unclassified rather than being guessed from their names.
    """
    metadata = _first_nested(exercise)
    if metadata is None:
        return None
    muscles = metadata.get("muscles")
    if isinstance(muscles, str):
        candidates = [muscles]
    elif isinstance(muscles, list):
        candidates = muscles
    else:
        candidates = []
    for candidate in candidates:
        if isinstance(candidate, str) and candidate.strip():
            return candidate.strip()
    return None


def _local_date(value: datetime, timezone_offset_minutes: int) -> date:
    """Convert a UTC instant to the client's local calendar date.

    JavaScript reports getTimezoneOffset() as UTC minus local time, so a
    positive value means a western timezone.
    """
    offset = max(-1440, min(1440, timezone_offset_minutes))
    return value.astimezone(timezone(timedelta(minutes=-offset))).date()


def _bucket_date(day: date, range_key: WorkoutStatisticsRange) -> date:
    if range_key == "3M":
        return day - timedelta(days=day.weekday())
    return day


def _aggregate_fatigue_history(
    rows: Iterable[dict[str, Any]] | None,
    *,
    timezone_offset_minutes: int = 0,
) -> tuple[list[FatigueHistoryPoint], int]:
    """Group rated workouts by local workout date, keeping that day's latest rating.

    Fatigue is stored on each workout row. When a user trains more than once in a
    day, the most recent rating represents how they felt at the end of that day.
    """
    by_day: dict[date, dict[str, Any]] = {}
    rated_workouts = 0
    seen_workouts: set[str] = set()

    for index, row in enumerate(rows or []):
        if not isinstance(row, dict):
            continue
        workout_key = str(row.get("id") or f"fatigue-row-{index}")
        if workout_key in seen_workouts:
            continue

        started_at = _parse_datetime(row.get("start_time"))
        level = _fatigue_level(row.get("fatigue_level"))
        if started_at is None or level is None:
            continue

        seen_workouts.add(workout_key)
        rated_workouts += 1
        day = _local_date(started_at, timezone_offset_minutes)
        entry = by_day.get(day)
        if entry is None:
            by_day[day] = {
                "workout_id": workout_key,
                "name": str(row.get("name") or "Workout"),
                "started_at": started_at,
                "fatigue_level": level,
                "workout_count": 1,
            }
            continue

        entry["workout_count"] += 1
        if started_at >= entry["started_at"]:
            entry.update(
                workout_id=workout_key,
                name=str(row.get("name") or "Workout"),
                started_at=started_at,
                fatigue_level=level,
            )

    history = [
        FatigueHistoryPoint(
            date=day,
            fatigue_level=entry["fatigue_level"],
            workout_id=entry["workout_id"],
            name=entry["name"],
            workout_count=entry["workout_count"],
        )
        for day, entry in sorted(by_day.items())
    ]
    return history, rated_workouts


def _map_muscle_to_body_slugs(raw: Any) -> tuple[str, ...]:
    if not isinstance(raw, str):
        return ()
    key = " ".join(raw.strip().casefold().split())
    if not key or key in _IGNORED_MUSCLE_NAMES or "cardio" in key:
        return ()
    return _MUSCLE_TO_BODY_SLUGS.get(key, ())


def _string_list(value: Any) -> list[str]:
    if isinstance(value, str):
        return [value] if value.strip() else []
    if isinstance(value, list):
        return [item for item in value if isinstance(item, str) and item.strip()]
    return []


def _is_cardio_exercise(exercise_id: str, metadata: dict[str, Any] | None) -> bool:
    muscle = _primary_muscle(metadata)
    if muscle and "cardio" in muscle.casefold():
        return True
    group = metadata.get("muscle_group") if metadata else None
    if isinstance(group, str) and "cardio" in group.casefold():
        return True
    cached = get_cached_exercise(exercise_id) if exercise_id else None
    if cached is None:
        return False
    return (
        "cardio" in (cached.category or "").casefold()
        or "cardio" in (cached.muscle_group or "").casefold()
        or any("cardio" in m.casefold() for m in (cached.muscles or []))
    )


def _resolve_body_slugs_for_set(
    exercise_id: str,
    exercise_meta: Any,
) -> tuple[tuple[str, ...], tuple[str, ...]]:
    """Return canonical (primary_slugs, secondary_slugs) without overlapping slugs."""
    metadata = _first_nested(exercise_meta)
    cached = get_cached_exercise(exercise_id) if exercise_id else None

    raw_primary: list[str] = []
    if metadata is not None:
        raw_primary.extend(_string_list(metadata.get("muscles")))
    if not raw_primary and cached is not None:
        raw_primary.extend(cached.muscles or [])
    if not raw_primary and metadata is not None:
        raw_primary.extend(_string_list(metadata.get("muscle_group")))
    if not raw_primary and cached is not None and cached.muscle_group:
        raw_primary.append(cached.muscle_group)

    primary_slugs: list[str] = []
    for raw in raw_primary:
        for slug in _map_muscle_to_body_slugs(raw):
            if slug not in primary_slugs:
                primary_slugs.append(slug)

    raw_secondary: list[str] = []
    if metadata is not None:
        raw_secondary.extend(_string_list(metadata.get("muscles_secondary")))
    if cached is not None:
        for item in cached.muscles_secondary or []:
            if item not in raw_secondary:
                raw_secondary.append(item)

    primary_set = set(primary_slugs)
    secondary_slugs: list[str] = []
    for raw in raw_secondary:
        for slug in _map_muscle_to_body_slugs(raw):
            if slug not in primary_set and slug not in secondary_slugs:
                secondary_slugs.append(slug)

    return tuple(primary_slugs), tuple(secondary_slugs)


def _recency_base_intensity(days_ago: int) -> float:
    if days_ago <= 0:
        return 1.0
    if days_ago == 1:
        return 0.88
    if days_ago == 2:
        return 0.72
    if days_ago == 3:
        return 0.56
    if days_ago <= 5:
        return 0.38
    if days_ago <= 7:
        return 0.22
    if days_ago <= 14:
        return 0.12
    return 0.0


def _aggregate_muscle_recency(
    rows: Iterable[dict[str, Any]] | None,
    *,
    now: datetime,
    timezone_offset_minutes: int = 0,
) -> list[MuscleRecencyEntry]:
    """Compute per-muscle recency across completed workouts, weighting secondary muscles at 0.5x."""
    today_local = _local_date(now, timezone_offset_minutes)
    seen_workouts: set[str] = set()
    stats: dict[str, dict[str, Any]] = {}

    def _ensure_slot(slug: str) -> dict[str, Any]:
        slot = stats.get(slug)
        if slot is None:
            slot = {
                "primary_sets": 0,
                "secondary_sets": 0,
                "weighted_sets": 0.0,
                "last_primary_at": None,
                "last_primary_name": "",
                "last_secondary_at": None,
                "last_secondary_name": "",
            }
            stats[slug] = slot
        return slot

    for workout_index, row in enumerate(rows or []):
        if not isinstance(row, dict) or not row.get("end_time"):
            continue
        workout_key = str(row.get("id") or f"muscle-row-{workout_index}")
        if workout_key in seen_workouts:
            continue

        started_at = _parse_datetime(row.get("start_time"))
        if started_at is None or started_at > now:
            continue

        seen_workouts.add(workout_key)
        workout_name = str(row.get("name") or "").strip() or "Workout"
        seen_sets: set[tuple[str, str]] = set()

        for set_index, set_row in enumerate(row.get("workout_sets") or []):
            if not isinstance(set_row, dict) or not _is_completed_set(set_row):
                continue

            exercise_id = str(set_row.get("exercise_id") or "")
            set_number = set_row.get("set_number")
            dedupe_key = (
                exercise_id,
                str(set_number) if set_number is not None else f"row-{set_index}",
            )
            if dedupe_key in seen_sets:
                continue
            seen_sets.add(dedupe_key)

            metadata = _first_nested(set_row.get("exercises"))
            if _is_cardio_exercise(exercise_id, metadata):
                continue

            reps = _to_number(set_row.get("reps"))
            if reps is None or reps <= 0:
                continue

            primary_slugs, secondary_slugs = _resolve_body_slugs_for_set(exercise_id, metadata)
            for slug in primary_slugs:
                slot = _ensure_slot(slug)
                slot["primary_sets"] += 1
                slot["weighted_sets"] += 1.0
                if slot["last_primary_at"] is None or started_at >= slot["last_primary_at"]:
                    slot["last_primary_at"] = started_at
                    slot["last_primary_name"] = workout_name

            for slug in secondary_slugs:
                slot = _ensure_slot(slug)
                slot["secondary_sets"] += 1
                slot["weighted_sets"] += 0.5
                if slot["last_secondary_at"] is None or started_at >= slot["last_secondary_at"]:
                    slot["last_secondary_at"] = started_at
                    slot["last_secondary_name"] = workout_name

    entries: list[MuscleRecencyEntry] = []
    for slug, slot in stats.items():
        primary_at: datetime | None = slot["last_primary_at"]
        secondary_at: datetime | None = slot["last_secondary_at"]
        if primary_at is None and secondary_at is None:
            continue

        primary_date = _local_date(primary_at, timezone_offset_minutes) if primary_at is not None else None
        secondary_date = _local_date(secondary_at, timezone_offset_minutes) if secondary_at is not None else None

        primary_score = (
            _recency_base_intensity(max(0, (today_local - primary_date).days))
            if primary_date is not None
            else 0.0
        )
        secondary_score = (
            0.5 * _recency_base_intensity(max(0, (today_local - secondary_date).days))
            if secondary_date is not None
            else 0.0
        )
        intensity = round(max(primary_score, secondary_score), 3)

        if primary_at is not None and (secondary_at is None or primary_at >= secondary_at):
            last_trained_at = primary_at
            last_workout_name = slot["last_primary_name"]
        else:
            assert secondary_at is not None
            last_trained_at = secondary_at
            last_workout_name = slot["last_secondary_name"]

        role = "primary" if primary_score >= secondary_score and primary_at is not None else "secondary"
        last_trained_date = _local_date(last_trained_at, timezone_offset_minutes)
        days_since_trained = max(0, (today_local - last_trained_date).days)
        hours_since_trained = max(0, int((now - last_trained_at).total_seconds() // 3600))

        entries.append(
            MuscleRecencyEntry(
                muscle=slug,
                last_trained_at=last_trained_at,
                last_trained_date=last_trained_date,
                days_since_trained=days_since_trained,
                hours_since_trained=hours_since_trained,
                role=role,
                intensity=intensity,
                weighted_sets=round(slot["weighted_sets"], 1),
                primary_sets=slot["primary_sets"],
                secondary_sets=slot["secondary_sets"],
                last_workout_name=last_workout_name,
                last_primary_date=primary_date,
                last_secondary_date=secondary_date,
            )
        )

    entries.sort(key=lambda item: (-item.intensity, item.days_since_trained, item.muscle))
    return entries


def aggregate_workout_statistics(
    rows: Iterable[dict[str, Any]] | None,
    *,
    range_key: WorkoutStatisticsRange,
    start: datetime,
    end: datetime,
    timezone_offset_minutes: int = 0,
    fatigue_rows: Iterable[dict[str, Any]] | None = None,
    muscle_rows: Iterable[dict[str, Any]] | None = None,
) -> WorkoutStatisticsResponse:
    """Aggregate completed workout rows into the statistics dashboard data.

    A workout is complete when it has an end_time. A set contributes weighted
    volume only when it is marked done, has positive finite reps and weight, and
    is not a duplicate. Weight is stored in kilograms by the workout log API.

    Fatigue history is not limited to the statistics range. The caller can pass
    all rated workout rows through ``fatigue_rows``; when omitted, the range rows
    are used.
    """
    range_start = _parse_datetime(start)
    range_end = _parse_datetime(end)
    if range_start is None or range_end is None or range_start > range_end:
        raise ValueError("Statistics range bounds are invalid")

    workout_rows = list(rows or [])
    fatigue_source = workout_rows if fatigue_rows is None else list(fatigue_rows or [])
    muscle_source = workout_rows if muscle_rows is None else list(muscle_rows or [])

    total_workouts = 0
    total_volume = 0.0
    total_duration_seconds = 0
    workouts_with_duration = 0
    eligible_set_count = 0
    progression: dict[date, float] = defaultdict(float)
    muscle_volume: dict[str, float] = defaultdict(float)
    muscle_labels: dict[str, str] = {}
    calendar_by_day: dict[date, list[WorkoutCalendarItem]] = defaultdict(list)
    seen_workouts: set[str] = set()

    for workout_index, row in enumerate(workout_rows):
        if not isinstance(row, dict):
            continue
        workout_key = str(row.get("id") or f"row-{workout_index}")
        if workout_key in seen_workouts:
            continue

        started_at = _parse_datetime(row.get("start_time"))
        if started_at is None or started_at < range_start or started_at > range_end:
            continue
        if not row.get("end_time"):
            continue

        seen_workouts.add(workout_key)
        total_workouts += 1

        completed_at = _parse_datetime(row.get("end_time"))
        workout_duration = 0
        if completed_at is not None and completed_at > started_at:
            workout_duration = int((completed_at - started_at).total_seconds())
            total_duration_seconds += workout_duration
            workouts_with_duration += 1

        local_day = _local_date(started_at, timezone_offset_minutes)
        bucket = _bucket_date(local_day, range_key)
        seen_sets: set[tuple[str, str]] = set()
        workout_muscles: dict[str, float] = defaultdict(float)
        workout_muscle_labels: dict[str, str] = {}
        workout_volume = 0.0
        for set_index, set_row in enumerate(row.get("workout_sets") or []):
            if not isinstance(set_row, dict) or not _is_completed_set(set_row):
                continue

            exercise_id = str(set_row.get("exercise_id") or "")
            set_number = set_row.get("set_number")
            dedupe_key = (
                exercise_id,
                str(set_number) if set_number is not None else f"row-{set_index}",
            )
            if dedupe_key in seen_sets:
                continue
            seen_sets.add(dedupe_key)

            muscle = _primary_muscle(set_row.get("exercises"))
            cached = get_cached_exercise(exercise_id) if exercise_id else None
            if (
                (muscle and "cardio" in muscle.casefold())
                or (cached and ("cardio" in (cached.category or "").casefold() or any("cardio" in m.casefold() for m in (cached.muscles or []))))
            ):
                continue

            reps = _to_number(set_row.get("reps"))
            weight = _to_number(set_row.get("weight", set_row.get("weight_kg")))
            if reps is None or weight is None or reps <= 0 or weight <= 0:
                continue

            volume = reps * weight
            if not math.isfinite(volume) or volume <= 0:
                continue

            total_volume += volume
            workout_volume += volume
            eligible_set_count += 1
            progression[bucket] += volume

            if muscle is not None:
                muscle_key = muscle.casefold()
                muscle_labels.setdefault(muscle_key, muscle)
                muscle_volume[muscle_key] += volume
                workout_muscle_labels.setdefault(muscle_key, muscle)
                workout_muscles[muscle_key] += volume

        if workout_muscles:
            top_muscle_key = min(
                workout_muscles,
                key=lambda key: (-workout_muscles[key], workout_muscle_labels[key].casefold()),
            )
            pill_label = workout_muscle_labels[top_muscle_key]
        else:
            pill_label = str(row.get("name") or "Workout").strip() or "Workout"
        calendar_by_day[local_day].append(
            WorkoutCalendarItem(
                label=pill_label,
                duration_seconds=workout_duration,
                volume_kg=round(workout_volume, 2),
            )
        )

    volume_progression = [
        VolumeProgressionPoint(date=day, volume_kg=round(volume, 2))
        for day, volume in sorted(progression.items())
        if volume > 0
    ]
    muscle_group_distribution = [
        MuscleGroupVolume(muscle_group=muscle_labels[key], volume_kg=round(volume, 2))
        for key, volume in muscle_volume.items()
        if volume > 0
    ]
    muscle_group_distribution.sort(key=lambda item: (-item.volume_kg, item.muscle_group.casefold()))
    classified_volume = round(sum(muscle_volume.values()), 2)
    rounded_total_volume = round(total_volume, 2)
    calendar_days = [
        WorkoutCalendarDay(
            date=day,
            workout_count=len(items),
            total_duration_seconds=sum(item.duration_seconds for item in items),
            items=items,
        )
        for day, items in sorted(calendar_by_day.items())
    ]
    fatigue_history, fatigue_workouts = _aggregate_fatigue_history(
        fatigue_source,
        timezone_offset_minutes=timezone_offset_minutes,
    )
    muscle_recency = _aggregate_muscle_recency(
        muscle_source,
        now=range_end,
        timezone_offset_minutes=timezone_offset_minutes,
    )
    fatigue_average = (
        round(sum(point.fatigue_level for point in fatigue_history) / len(fatigue_history), 1)
        if fatigue_history
        else None
    )

    return WorkoutStatisticsResponse(
        range=range_key,
        start_date=range_start,
        end_date=range_end,
        total_workouts=total_workouts,
        total_volume_kg=rounded_total_volume,
        total_duration_seconds=total_duration_seconds,
        workouts_with_duration=workouts_with_duration,
        eligible_set_count=eligible_set_count,
        progression_granularity="week" if range_key == "3M" else "day",
        volume_progression=volume_progression,
        muscle_group_distribution=muscle_group_distribution,
        muscle_recency=muscle_recency,
        classified_volume_kg=classified_volume,
        unclassified_volume_kg=round(max(0.0, total_volume - classified_volume), 2),
        calendar_days=calendar_days,
        fatigue_history=fatigue_history,
        fatigue_workouts=fatigue_workouts,
        fatigue_days=len(fatigue_history),
        fatigue_average=fatigue_average,
        fatigue_latest=fatigue_history[-1].fatigue_level if fatigue_history else None,
    )


def get_workout_statistics(
    user_id: UUID,
    range_key: WorkoutStatisticsRange,
    timezone_offset_minutes: int = 0,
    now: datetime | None = None,
) -> WorkoutStatisticsResponse:
    supabase = get_supabase(admin=True)
    if supabase is None:
        raise HTTPException(status_code=503, detail="Supabase is not configured")

    start, end = resolve_range_bounds(range_key, now)
    try:
        rows = (
            supabase.table("workouts")
            .select(_WORKOUT_SELECT)
            .eq("user_id", str(user_id))
            .not_.is_("end_time", "null")
            .gte("start_time", start.isoformat())
            .lte("start_time", end.isoformat())
            .order("start_time")
            .execute()
            .data or []
        )
    except HTTPException:
        raise
    except Exception as err:
        logger.exception("Failed to load workout statistics")
        raise HTTPException(status_code=502, detail="Could not load workout statistics") from err

    try:
        fatigue_rows = (
            supabase.table("workouts")
            .select(_FATIGUE_SELECT)
            .eq("user_id", str(user_id))
            .not_.is_("end_time", "null")
            .not_.is_("fatigue_level", "null")
            .order("start_time")
            .execute()
            .data or []
        )
    except Exception:
        # Keep the main statistics working until the fatigue migration is applied.
        logger.exception("Failed to load workout fatigue history")
        fatigue_rows = []

    recency_start = end - timedelta(days=_MUSCLE_RECENCY_DAYS)
    try:
        muscle_rows = (
            supabase.table("workouts")
            .select(_MUSCLE_RECENCY_SELECT)
            .eq("user_id", str(user_id))
            .not_.is_("end_time", "null")
            .gte("start_time", recency_start.isoformat())
            .lte("start_time", end.isoformat())
            .order("start_time")
            .execute()
            .data or []
        )
    except Exception:
        logger.warning("Failed to load muscle recency history; falling back to range rows", exc_info=True)
        muscle_rows = None

    return aggregate_workout_statistics(
        rows,
        range_key=range_key,
        start=start,
        end=end,
        timezone_offset_minutes=timezone_offset_minutes,
        fatigue_rows=fatigue_rows,
        muscle_rows=muscle_rows,
    )
