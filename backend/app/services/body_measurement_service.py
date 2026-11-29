"""Body check-ins: weight, body composition and tape measurements, one row per user and day."""

from __future__ import annotations

from datetime import date, datetime, timezone
from typing import Any
from uuid import UUID

from app.db.supabase_client import get_supabase
from app.schemas.body_measurement import MEASUREMENT_FIELDS, BodyMeasurement, BodyMeasurementSave

TABLE = "body_measurements"
# A weekly check-in for more than two years; the page and the profile only need the recent ones.
MAX_ENTRIES = 120
COLUMNS = ",".join(("id", "measured_on", "created_at", "updated_at", *MEASUREMENT_FIELDS))


class BodyStorageUnavailable(RuntimeError):
    """Supabase is unreachable, so check-ins cannot be read or saved."""


def _session() -> Any:
    session = get_supabase(admin=True)
    if session is None:
        raise BodyStorageUnavailable("Database connection unavailable")
    return session


def _number(value: Any) -> float | None:
    try:
        return None if value is None else round(float(value), 1)
    except (TypeError, ValueError):
        return None


def _entry(row: dict[str, Any]) -> BodyMeasurement:
    return BodyMeasurement(
        id=str(row["id"]),
        measured_on=date.fromisoformat(str(row["measured_on"])[:10]),
        created_at=row.get("created_at"),
        updated_at=row.get("updated_at"),
        **{name: _number(row.get(name)) for name in MEASUREMENT_FIELDS},
    )


def list_measurements(user_id: UUID) -> list[BodyMeasurement]:
    """The user's check-ins, newest first."""
    rows = (
        _session()
        .table(TABLE)
        .select(COLUMNS)
        .eq("user_id", str(user_id))
        .order("measured_on", desc=True)
        .limit(MAX_ENTRIES)
        .execute()
        .data
        or []
    )
    return [_entry(row) for row in rows]


def save_measurement(user_id: UUID, payload: BodyMeasurementSave) -> BodyMeasurement:
    """Stores one day's check-in; a day that already has one is replaced, so a retry is harmless."""
    row = {
        "user_id": str(user_id),
        "measured_on": payload.measured_on.isoformat(),
        "updated_at": datetime.now(timezone.utc).isoformat(),
        # Every field is written, so a value cleared in the form is cleared in the row too.
        **{name: getattr(payload, name) for name in MEASUREMENT_FIELDS},
    }
    saved = _session().table(TABLE).upsert(row, on_conflict="user_id,measured_on").execute().data or []
    if not saved:
        raise RuntimeError("The check-in was not saved")
    return _entry(saved[0])


def get_measurement(user_id: UUID, entry_id: UUID) -> BodyMeasurement:
    rows = (
        _session()
        .table(TABLE)
        .select(COLUMNS)
        .eq("id", str(entry_id))
        .eq("user_id", str(user_id))
        .limit(1)
        .execute()
        .data
        or []
    )
    if not rows:
        raise LookupError("Check-in not found")
    return _entry(rows[0])


def delete_measurement(user_id: UUID, entry_id: UUID) -> None:
    deleted = (
        _session()
        .table(TABLE)
        .delete()
        .eq("id", str(entry_id))
        .eq("user_id", str(user_id))
        .execute()
        .data
        or []
    )
    if not deleted:
        raise LookupError("Check-in not found")


def latest_weight(user_id: UUID) -> tuple[date, float] | None:
    """The newest check-in that has a weight, as ``(day, kg)``."""
    rows = (
        _session()
        .table(TABLE)
        .select("measured_on,weight_kg")
        .eq("user_id", str(user_id))
        .not_.is_("weight_kg", "null")
        .order("measured_on", desc=True)
        .limit(1)
        .execute()
        .data
        or []
    )
    if not rows:
        return None
    kg = _number(rows[0].get("weight_kg"))
    if kg is None:
        return None
    return date.fromisoformat(str(rows[0]["measured_on"])[:10]), kg
