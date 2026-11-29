from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field

# Body weight a profile accepts, in kg. The frontend mirrors it in src/utils/bodyLimits.ts.
MIN_BODY_WEIGHT_KG = 20.0
MAX_BODY_WEIGHT_KG = 450.0

AppMode = Literal["both", "workouts", "nutrition"]


class UserOnboardingRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=15, description="First name")
    surname: str = Field(..., min_length=1, max_length=25, description="Last name")
    email: str = Field(..., min_length=3, max_length=255, pattern=r"^[^\s@]+@[^\s@]+\.[^\s@]+$", description="Email address")
    password: str = Field(..., min_length=12, max_length=128)
    age: int | None = Field(default=None, ge=12, le=120)
    gender: str | None = None
    weight: float | None = Field(default=None, ge=MIN_BODY_WEIGHT_KG, le=MAX_BODY_WEIGHT_KG)
    height: int | None = Field(default=None, ge=80, le=250)
    objective: str | None = None
    app_mode: AppMode = "both"


class UserOnboardingResponse(BaseModel):
    status: str
    user_id: str
    name: str
    surname: str
    email: str
    calorie_goal: int | None = None
    app_mode: AppMode = "both"
    message: str
    saved_to_supabase: bool
    access_token: str
    token_expires_at: datetime


class AccountDeleteRequest(BaseModel):
    password: str = Field(..., min_length=1, max_length=1024, description="Current password, to confirm the deletion")


class UserLoginRequest(BaseModel):
    email: str = Field(
        ...,
        min_length=3,
        max_length=255,
        pattern=r"^[^\s@]+@[^\s@]+\.[^\s@]+$",
        description="Email address",
    )
    password: str = Field(..., min_length=1, max_length=1024)


class PasswordResetRequest(BaseModel):
    email: str = Field(..., min_length=3, max_length=255, pattern=r"^[^\s@]+@[^\s@]+\.[^\s@]+$")


class PasswordResetConfirm(BaseModel):
    token: str = Field(..., min_length=20, max_length=200)
    new_password: str = Field(..., min_length=12, max_length=128)


class PasswordResetResponse(BaseModel):
    message: str


class UserLoginResponse(BaseModel):
    id: str
    email: str
    name: str
    surname: str
    is_premium: bool | None = None
    premium_plan: str | None = None
    premium_started_at: datetime | None = None
    premium_expires_at: datetime | None = None
    premium_cancel_at_period_end: bool = False
    age: int | None = None
    gender: str | None = None
    weight: float | None = None
    height: int | None = None
    objective: str | None = None
    app_mode: AppMode = "both"
    access_token: str
    token_expires_at: datetime
