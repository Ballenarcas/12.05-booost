import logging
from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Response

from app.core.auth import current_user
from app.core.i18n import get_language, pick, use_language
from app.facades.account_facade import account_facade
from app.facades.onboarding_facade import onboarding_facade
from app.services.account_service import AccountStorageUnavailable, WrongPassword
from app.services.email_service import send_password_reset_email
from app.schemas.user import (
    AccountDeleteRequest,
    PasswordResetConfirm,
    PasswordResetRequest,
    PasswordResetResponse,
    UserLoginRequest,
    UserLoginResponse,
    UserOnboardingRequest,
    UserOnboardingResponse,
)

router = APIRouter(prefix="/users", tags=["users"])
logger = logging.getLogger(__name__)


def _send_reset_email_in_language(to: str, link: str, language: str) -> None:
    with use_language(language):
        send_password_reset_email(to, link)


@router.post("/login", response_model=UserLoginResponse)
def login_user(payload: UserLoginRequest) -> UserLoginResponse:
    return onboarding_facade.login(payload)


@router.post("/password-reset/request", response_model=PasswordResetResponse)
def request_password_reset(payload: PasswordResetRequest, background_tasks: BackgroundTasks) -> PasswordResetResponse:
    reset = onboarding_facade.request_password_reset(payload)
    if reset:
        # Sent after the response, so its timing doesn't reveal that the account exists.
        background_tasks.add_task(_send_reset_email_in_language, *reset, get_language())
    return PasswordResetResponse(
        message=pick(
            "If an account exists for that email, we sent a reset link.",
            "Si existe una cuenta con ese correo, te hemos enviado un enlace para restablecer la contraseña.",
        )
    )


@router.post("/password-reset/confirm", response_model=PasswordResetResponse)
def confirm_password_reset(payload: PasswordResetConfirm) -> PasswordResetResponse:
    onboarding_facade.confirm_password_reset(payload)
    return PasswordResetResponse(
        message=pick(
            "Password updated. Sign in with your new password.",
            "Contraseña actualizada. Inicia sesión con tu nueva contraseña.",
        )
    )


@router.post("/onboarding", response_model=UserOnboardingResponse)
def submit_onboarding(payload: UserOnboardingRequest) -> UserOnboardingResponse:
    return onboarding_facade.register(payload)


@router.post("/me/delete", status_code=204)
def delete_account(payload: AccountDeleteRequest, user_id: UUID = Depends(current_user)) -> Response:
    """Deletes the signed-in account and all its data. The owner comes from the session, never the body."""
    try:
        account_facade.delete(user_id, payload.password)
    except WrongPassword as err:
        raise HTTPException(status_code=403, detail="The password is incorrect.") from err
    except LookupError as err:
        raise HTTPException(status_code=404, detail="Profile not found.") from err
    except AccountStorageUnavailable as err:
        logger.exception("Account storage is unavailable")
        raise HTTPException(status_code=503, detail="Your account can't be deleted right now. Try again later.") from err
    except Exception as err:
        logger.exception("Failed to delete an account")
        raise HTTPException(status_code=500, detail="Could not delete your account. Try again.") from err
    return Response(status_code=204)
