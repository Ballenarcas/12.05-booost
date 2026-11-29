from datetime import date

from pydantic import BaseModel, Field, model_validator

from app.schemas.user import MAX_BODY_WEIGHT_KG, MIN_BODY_WEIGHT_KG

# Every value a check-in can hold; lengths are in cm. The table's CHECK constraints use the same ranges.
MEASUREMENT_FIELDS: tuple[str, ...] = (
    "weight_kg",
    "body_fat_pct",
    "muscle_mass_pct",
    "chest_cm",
    "shoulders_cm",
    "waist_cm",
    "hips_cm",
    "arm_left_cm",
    "arm_right_cm",
    "thigh_left_cm",
    "thigh_right_cm",
    "calf_cm",
)

# How far back a check-in may be dated.
MAX_BACKDATE_DAYS = 365 * 5


class BodyMeasurementValues(BaseModel):
    weight_kg: float | None = Field(None, ge=MIN_BODY_WEIGHT_KG, le=MAX_BODY_WEIGHT_KG)
    body_fat_pct: float | None = Field(None, ge=2, le=75)
    muscle_mass_pct: float | None = Field(None, ge=10, le=80)
    chest_cm: float | None = Field(None, ge=40, le=250)
    shoulders_cm: float | None = Field(None, ge=40, le=250)
    waist_cm: float | None = Field(None, ge=40, le=250)
    hips_cm: float | None = Field(None, ge=40, le=250)
    arm_left_cm: float | None = Field(None, ge=10, le=100)
    arm_right_cm: float | None = Field(None, ge=10, le=100)
    thigh_left_cm: float | None = Field(None, ge=20, le=150)
    thigh_right_cm: float | None = Field(None, ge=20, le=150)
    calf_cm: float | None = Field(None, ge=15, le=100)


class BodyMeasurementSave(BodyMeasurementValues):
    """One day's check-in. Saving a day that already has one replaces it."""

    measured_on: date

    @model_validator(mode="after")
    def require_a_value(self) -> "BodyMeasurementSave":
        if all(getattr(self, name) is None for name in MEASUREMENT_FIELDS):
            raise ValueError("Enter at least one measurement.")
        return self


class BodyMeasurement(BodyMeasurementValues):
    id: str
    measured_on: date
    created_at: str | None = None
    updated_at: str | None = None


class BodyMeasurementSaved(BaseModel):
    entry: BodyMeasurement
    # Set when this check-in is the newest weight, which also became the profile weight.
    profile_weight_kg: float | None = None
