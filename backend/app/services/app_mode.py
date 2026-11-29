"""Which parts of BOOOST the user wants to use ('both', 'workouts', or 'nutrition')."""

import logging
from typing import Any

logger = logging.getLogger(__name__)

DEFAULT_APP_MODE = "both"
ALLOWED_APP_MODES = frozenset({"both", "workouts", "nutrition"})


def normalize_app_mode(value: Any) -> str:
    """Return a valid app mode, defaulting to 'both' for missing or unknown values."""
    return value if isinstance(value, str) and value in ALLOWED_APP_MODES else DEFAULT_APP_MODE


def get_app_mode(session: Any, user_id: Any) -> str:
    """Read the user's app mode. A missing column or failed read defaults to 'both'."""
    try:
        rows = session.table("users").select("app_mode").eq("id", str(user_id)).limit(1).execute().data or []
    except Exception:
        logger.warning("Could not read the user app mode", exc_info=True)
        return DEFAULT_APP_MODE
    value = rows[0].get("app_mode") if rows else None
    return normalize_app_mode(value)


def set_app_mode(session: Any, user_id: Any, mode: str) -> str:
    """Persist the user's chosen app mode and return the normalized value."""
    if mode not in ALLOWED_APP_MODES:
        raise ValueError(f"Unsupported app mode: {mode!r}")
    saved = session.table("users").update({"app_mode": mode}).eq("id", str(user_id)).execute().data
    if not saved:
        raise LookupError("User profile was not found")
    return mode
