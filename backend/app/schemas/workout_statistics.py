from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, Field

WorkoutStatisticsRange = Literal["1W", "1M", "3M"]
ProgressionGranularity = Literal["day", "week"]


class VolumeProgressionPoint(BaseModel):
    date: date
    volume_kg: float = Field(ge=0)


class MuscleGroupVolume(BaseModel):
    muscle_group: str
    volume_kg: float = Field(ge=0)


class MuscleRecencyEntry(BaseModel):
    muscle: str
    last_trained_at: datetime
    last_trained_date: date
    days_since_trained: int = Field(ge=0)
    hours_since_trained: int = Field(ge=0)
    role: Literal["primary", "secondary"]
    intensity: float = Field(ge=0.0, le=1.0)
    weighted_sets: float = Field(ge=0.0)
    primary_sets: int = Field(default=0, ge=0)
    secondary_sets: int = Field(default=0, ge=0)
    last_workout_name: str = ""
    last_primary_date: date | None = None
    last_secondary_date: date | None = None


class FatigueHistoryPoint(BaseModel):
    date: date
    fatigue_level: int = Field(ge=1, le=10)
    workout_id: str
    name: str
    workout_count: int = Field(default=1, ge=1)


class WorkoutCalendarItem(BaseModel):
    label: str
    duration_seconds: int = Field(default=0, ge=0)
    volume_kg: float = Field(default=0.0, ge=0)


class WorkoutCalendarDay(BaseModel):
    date: date
    workout_count: int = Field(ge=1)
    total_duration_seconds: int = Field(default=0, ge=0)
    items: list[WorkoutCalendarItem] = Field(default_factory=list)


class WorkoutStatisticsResponse(BaseModel):
    range: WorkoutStatisticsRange
    start_date: datetime
    end_date: datetime
    total_workouts: int = Field(ge=0)
    total_volume_kg: float = Field(ge=0)
    total_duration_seconds: int = Field(ge=0)
    workouts_with_duration: int = Field(ge=0)
    eligible_set_count: int = Field(ge=0)
    progression_granularity: ProgressionGranularity
    volume_progression: list[VolumeProgressionPoint]
    muscle_group_distribution: list[MuscleGroupVolume]
    muscle_recency: list[MuscleRecencyEntry] = Field(default_factory=list)
    classified_volume_kg: float = Field(ge=0)
    unclassified_volume_kg: float = Field(ge=0)
    calendar_days: list[WorkoutCalendarDay] = Field(default_factory=list)
    fatigue_history: list[FatigueHistoryPoint] = Field(default_factory=list)
    fatigue_workouts: int = Field(default=0, ge=0)
    fatigue_days: int = Field(default=0, ge=0)
    fatigue_average: float | None = Field(default=None, ge=1, le=10)
    fatigue_latest: int | None = Field(default=None, ge=1, le=10)


class OneRepMaxPoint(BaseModel):
    date: date
    e1rm_kg: float = Field(ge=0)


class ExerciseOneRepMax(BaseModel):
    exercise_id: str
    name: str
    sessions: int = Field(ge=1)
    current_e1rm_kg: float = Field(gt=0)
    best_weight_kg: float = Field(gt=0)
    best_reps: int = Field(ge=1)
    previous_e1rm_kg: float | None = Field(default=None, gt=0)
    change_pct: float | None = None
    history: list[OneRepMaxPoint] = Field(default_factory=list)


class ExercisePlateau(BaseModel):
    exercise_id: str
    name: str
    best_e1rm_kg: float = Field(gt=0)
    last_e1rm_kg: float = Field(gt=0)
    last_improvement_date: date
    last_session_date: date
    sessions_since_improvement: int = Field(ge=1)
    days_since_improvement: int = Field(ge=0)


class MuscleHardSets(BaseModel):
    muscle_group: str
    total_sets: int = Field(ge=1)
    weekly_average: float = Field(ge=0)


class CardioProgressionPoint(BaseModel):
    date: date
    duration_seconds: int = Field(ge=0)
    distance_km: float = Field(ge=0)


class CardioPeriodTotals(BaseModel):
    sessions: int = Field(default=0, ge=0)
    duration_seconds: int = Field(default=0, ge=0)
    distance_km: float = Field(default=0.0, ge=0)


class CardioExerciseProgress(BaseModel):
    exercise_id: str
    name: str
    sessions: int = Field(ge=1)
    duration_seconds: int = Field(ge=0)
    distance_km: float = Field(ge=0)
    pace_seconds_per_km: float | None = Field(default=None, gt=0)
    previous_pace_seconds_per_km: float | None = Field(default=None, gt=0)


class CardioProgression(BaseModel):
    current: CardioPeriodTotals
    previous: CardioPeriodTotals
    points: list[CardioProgressionPoint] = Field(default_factory=list)
    exercises: list[CardioExerciseProgress] = Field(default_factory=list)


class AdvancedWorkoutStatisticsResponse(BaseModel):
    """Premium statistics. One-rep maxes are estimates from logged sets, never tested lifts."""

    range: WorkoutStatisticsRange
    start_date: datetime
    end_date: datetime
    progression_granularity: ProgressionGranularity
    one_rep_maxes: list[ExerciseOneRepMax] = Field(default_factory=list)
    plateau_window_days: int = Field(ge=1)
    plateaus: list[ExercisePlateau] = Field(default_factory=list)
    hard_set_min_rpe: float = Field(ge=1, le=10)
    weeks_in_range: float = Field(gt=0)
    hard_sets: list[MuscleHardSets] = Field(default_factory=list)
    cardio: CardioProgression
