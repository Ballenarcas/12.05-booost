from enum import Enum
from typing import Any, Literal
from pydantic import BaseModel, Field

from app.schemas.health import HealthActivitySummary


class CalorieAdjustmentResponse(BaseModel):
    adjustment_id: str | None = None
    previous_goal: int
    proposed_goal: int
    has_change: bool
    reason: str
    status: str
    objective: str
    avg_daily_intake: int
    compliance_rate: float
    weekly_volume: int
    fatigue_avg: float = 0
    fatigue_latest: float = 0
    fatigue_workouts: int = 0
    activity: HealthActivitySummary = Field(default_factory=HealthActivitySummary)


class CalorieAdjustmentDecisionRequest(BaseModel):
    # Ignored: the owner is taken from the bearer session. Kept optional so
    # older clients that still send it keep working.
    user_id: str | None = None
    adjustment_id: str
    status: Literal["accepted", "rejected"]


class CalorieAdjustmentDecisionResponse(BaseModel):
    adjustment_id: str
    status: str
    calorie_goal: int


class EntityType(str, Enum):
    FOOD = "food"
    EXERCISE = "exercise"
    ROUTINE = "routine"
    MEAL = "meal"


class MatchedEntity(BaseModel):
    id: str
    name: str
    category: EntityType
    score: float = Field(ge=0.0, le=1.0)
    matched_term: str
    metadata: dict[str, Any] = Field(default_factory=dict)


class ParseNaturalLanguageResponse(BaseModel):
    original_text: str
    detected_intent: str = "general"
    foods: list[MatchedEntity] = Field(default_factory=list)
    exercises: list[MatchedEntity] = Field(default_factory=list)
    routines: list[MatchedEntity] = Field(default_factory=list)
    meals: list[MatchedEntity] = Field(default_factory=list)


class AiTip(BaseModel):
    id: str
    kind: str
    message: str
    reasoning: str


class AiTipResponse(BaseModel):
    tip: AiTip | None = None


class AiTipDecisionRequest(BaseModel):
    status: Literal["accepted", "dismissed"]


class AiTipDecisionResponse(BaseModel):
    tip: AiTip | None = None
    applied: bool
    notice: str | None = None
    confirmation: str | None = None
