from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException

from app.core.auth import current_user
from app.core.local_day import LocalDay, local_day
from app.schemas.ai import (
    AiTipDecisionRequest,
    AiTipDecisionResponse,
    AiTipResponse,
    CalorieAdjustmentDecisionRequest,
    CalorieAdjustmentDecisionResponse,
    CalorieAdjustmentResponse,
)
from app.facades.ai_facade import ai_facade

router = APIRouter(prefix="/ai", tags=["ai"])


@router.get("/calorie-adjustment", response_model=CalorieAdjustmentResponse)
def get_calorie_adjustment(
    user_id: UUID = Depends(current_user),
    day: LocalDay = Depends(local_day),
):
    try:
        return ai_facade.calorie_adjustment(user_id=user_id, today=day.local_date.isoformat(), tz=day.start.tzinfo)
    except RuntimeError as error:
        raise HTTPException(status_code=502, detail="Could not build the calorie adjustment.") from error
    except Exception as error:
        raise HTTPException(status_code=502, detail="Could not build the calorie adjustment.") from error


@router.post("/calorie-adjustment/decision", response_model=CalorieAdjustmentDecisionResponse)
def decide_calorie_adjustment(
    request: CalorieAdjustmentDecisionRequest,
    user_id: UUID = Depends(current_user),
):
    try:
        result = ai_facade.decide_calorie_adjustment(
            user_id=user_id,
            adjustment_id=UUID(request.adjustment_id),
            status=request.status,
        )
    except ValueError as error:
        raise HTTPException(status_code=404, detail=str(error)) from error
    except RuntimeError as error:
        raise HTTPException(status_code=502, detail="Could not apply the calorie adjustment.") from error
    return CalorieAdjustmentDecisionResponse(
        adjustment_id=str(result["adjustment_id"]),
        status=str(result["status"]),
        calorie_goal=int(result["calorie_goal"]),
    )


@router.get("/tips/current", response_model=AiTipResponse)
def get_current_tip(user_id: UUID = Depends(current_user), day: LocalDay = Depends(local_day)):
    try:
        return AiTipResponse(tip=ai_facade.current_tip(user_id=user_id, day=day))
    except Exception as error:
        raise HTTPException(status_code=502, detail="Could not build the tip.") from error


@router.post("/tips/{tip_id}/decision", response_model=AiTipDecisionResponse)
def decide_tip(
    tip_id: UUID,
    request: AiTipDecisionRequest,
    user_id: UUID = Depends(current_user),
    day: LocalDay = Depends(local_day),
):
    try:
        return AiTipDecisionResponse(**ai_facade.decide_tip(user_id=user_id, tip_id=tip_id, status=request.status, day=day))
    except ValueError as error:
        raise HTTPException(status_code=404, detail=str(error)) from error
    except Exception as error:
        raise HTTPException(status_code=502, detail="Could not update the tip.") from error


@router.post("/tips/{tip_id}/undo", response_model=AiTipDecisionResponse)
def undo_tip(tip_id: UUID, user_id: UUID = Depends(current_user), day: LocalDay = Depends(local_day)):
    try:
        return AiTipDecisionResponse(**ai_facade.undo_tip(user_id=user_id, tip_id=tip_id, day=day))
    except ValueError as error:
        raise HTTPException(status_code=404, detail=str(error)) from error
    except Exception as error:
        raise HTTPException(status_code=502, detail="Could not undo the tip.") from error
