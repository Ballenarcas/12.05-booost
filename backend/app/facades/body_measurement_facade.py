import logging
from datetime import date, timedelta
from uuid import UUID

from app.core.local_day import LocalDay
from app.schemas.body_measurement import MAX_BACKDATE_DAYS, BodyMeasurement, BodyMeasurementSave, BodyMeasurementSaved
from app.services import body_measurement_service
from app.services.premium_service import has_active_premium
from app.services.settings_service import update_profile_weight

logger = logging.getLogger(__name__)
PREMIUM_REQUIRED = "Body measurements are a Premium feature."


def _require_premium(user_id: UUID) -> None:
    if not has_active_premium(str(user_id)):
        raise PermissionError(PREMIUM_REQUIRED)


class BodyMeasurementFacade:
    def list(self, user_id: UUID) -> list[BodyMeasurement]:
        _require_premium(user_id)
        return body_measurement_service.list_measurements(user_id)

    def save(self, user_id: UUID, day: LocalDay, payload: BodyMeasurementSave) -> BodyMeasurementSaved:
        _require_premium(user_id)
        if payload.measured_on > day.local_date:
            raise ValueError("A check-in can't be dated in the future.")
        if payload.measured_on < day.local_date - timedelta(days=MAX_BACKDATE_DAYS):
            raise ValueError("This date is too far in the past.")
        newest_before = self._newest_weigh_in_day(user_id)
        entry = body_measurement_service.save_measurement(user_id, payload)
        # Only the newest weigh-in sets the profile weight: a tape-only or backdated check-in must not
        # undo a weight the user typed in Profile, nor the calorie goal that follows it.
        becomes_newest = payload.weight_kg is not None and (newest_before is None or payload.measured_on >= newest_before)
        edits_newest = newest_before == payload.measured_on
        profile_weight = self._sync_profile_weight(user_id) if becomes_newest or edits_newest else None
        return BodyMeasurementSaved(entry=entry, profile_weight_kg=profile_weight)

    def delete(self, user_id: UUID, entry_id: UUID) -> float | None:
        _require_premium(user_id)
        entry = body_measurement_service.get_measurement(user_id, entry_id)
        newest_before = self._newest_weigh_in_day(user_id)
        body_measurement_service.delete_measurement(user_id, entry_id)
        # Removing the newest weigh-in puts the profile back on the one before it; older ones change nothing.
        if entry.weight_kg is None or newest_before != entry.measured_on:
            return None
        return self._sync_profile_weight(user_id)

    @staticmethod
    def _newest_weigh_in_day(user_id: UUID) -> date | None:
        latest = body_measurement_service.latest_weight(user_id)
        return latest[0] if latest else None

    @staticmethod
    def _sync_profile_weight(user_id: UUID) -> float | None:
        """The newest weigh-in is the profile weight, which the calorie and hydration goals read.

        The check-in is already stored, so a failure here is logged rather than reported as a failed save.
        """
        try:
            latest = body_measurement_service.latest_weight(user_id)
            if latest is None:
                return None
            update_profile_weight(str(user_id), latest[1])
            return latest[1]
        except Exception:
            logger.exception("Could not update the profile weight from a body check-in")
            return None


body_measurement_facade = BodyMeasurementFacade()
