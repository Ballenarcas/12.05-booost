import logging
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException

from app.core.auth import current_user
from app.core.local_day import LocalDay, local_day
from app.facades.body_measurement_facade import body_measurement_facade
from app.schemas.body_measurement import BodyMeasurement, BodyMeasurementSave, BodyMeasurementSaved
from app.services.body_measurement_service import BodyStorageUnavailable

router = APIRouter(prefix="/body-measurements", tags=["body-measurements"])
logger = logging.getLogger(__name__)


@router.get("", response_model=list[BodyMeasurement])
def list_body_measurements(user_id: UUID = Depends(current_user)) -> list[BodyMeasurement]:
    try:
        return body_measurement_facade.list(user_id)
    except PermissionError as err:
        raise HTTPException(status_code=403, detail=str(err)) from err
    except BodyStorageUnavailable as err:
        logger.exception("Body measurement storage is unavailable")
        raise HTTPException(status_code=503, detail="Body measurements can't be loaded right now.") from err
    except Exception as err:
        logger.exception("Failed to load body measurements")
        raise HTTPException(status_code=500, detail="Could not load your body measurements.") from err


@router.put("", response_model=BodyMeasurementSaved)
def save_body_measurement(
    payload: BodyMeasurementSave,
    user_id: UUID = Depends(current_user),
    day: LocalDay = Depends(local_day),
) -> BodyMeasurementSaved:
    try:
        # The owner always comes from the signed session, never from the body.
        return body_measurement_facade.save(user_id, day, payload)
    except PermissionError as err:
        raise HTTPException(status_code=403, detail=str(err)) from err
    except ValueError as err:
        raise HTTPException(status_code=422, detail=str(err)) from err
    except BodyStorageUnavailable as err:
        logger.exception("Body measurement storage is unavailable")
        raise HTTPException(status_code=503, detail="Body measurements can't be saved right now.") from err
    except LookupError as err:
        raise HTTPException(status_code=404, detail="Profile not found.") from err
    except Exception as err:
        logger.exception("Failed to save a body measurement")
        raise HTTPException(status_code=500, detail="Could not save your measurements.") from err


@router.delete("/{entry_id}")
def delete_body_measurement(entry_id: UUID, user_id: UUID = Depends(current_user)) -> dict[str, float | None]:
    try:
        return {"profile_weight_kg": body_measurement_facade.delete(user_id, entry_id)}
    except PermissionError as err:
        raise HTTPException(status_code=403, detail=str(err)) from err
    except BodyStorageUnavailable as err:
        logger.exception("Body measurement storage is unavailable")
        raise HTTPException(status_code=503, detail="Body measurements can't be updated right now.") from err
    except LookupError as err:
        raise HTTPException(status_code=404, detail="This check-in no longer exists.") from err
    except Exception as err:
        logger.exception("Failed to delete a body measurement")
        raise HTTPException(status_code=500, detail="Could not delete this check-in.") from err
