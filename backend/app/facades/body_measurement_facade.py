from datetime import timedelta
from uuid import UUID

from app.core.local_day import LocalDay
from app.schemas.body_measurement import MAX_BACKDATE_DAYS, BodyMeasurement, BodyMeasurementSave, BodyMeasurementSaved
from app.services import body_measurement_service
from app.services.settings_service import update_profile_weight


class BodyMeasurementFacade:
    def list(self, user_id: UUID) -> list[BodyMeasurement]:
        return body_measurement_service.list_measurements(user_id)

    def save(self, user_id: UUID, day: LocalDay, payload: BodyMeasurementSave) -> BodyMeasurementSaved:
        if payload.measured_on > day.local_date:
            raise ValueError("A check-in can't be dated in the future.")
        if payload.measured_on < day.local_date - timedelta(days=MAX_BACKDATE_DAYS):
            raise ValueError("This date is too far in the past.")
        entry = body_measurement_service.save_measurement(user_id, payload)
        return BodyMeasurementSaved(entry=entry, profile_weight_kg=self._sync_profile_weight(user_id))

    def delete(self, user_id: UUID, entry_id: UUID) -> float | None:
        entry = body_measurement_service.get_measurement(user_id, entry_id)
        body_measurement_service.delete_measurement(user_id, entry_id)
        # Removing the newest weigh-in puts the profile back on the one before it.
        return self._sync_profile_weight(user_id) if entry.weight_kg is not None else None

    @staticmethod
    def _sync_profile_weight(user_id: UUID) -> float | None:
        """The newest weigh-in is the profile weight, which the calorie and hydration goals read."""
        latest = body_measurement_service.latest_weight(user_id)
        if latest is None:
            return None
        update_profile_weight(str(user_id), latest[1])
        return latest[1]


body_measurement_facade = BodyMeasurementFacade()
