"""Account deletion: checks the password, then removes the user and all their data."""

from __future__ import annotations

import logging
from typing import Any

from app.core.security import verify_password
from app.db.supabase_client import get_supabase

logger = logging.getLogger(__name__)


class AccountStorageUnavailable(RuntimeError):
    """Supabase is unreachable, so the account cannot be deleted now."""


class WrongPassword(ValueError):
    """The password given to confirm the deletion does not match."""


def _session() -> Any:
    session = get_supabase(admin=True)
    if session is None:
        raise AccountStorageUnavailable("Database connection unavailable")
    return session


def check_password(user_id: str, password: str) -> None:
    rows = _session().table("users").select("password").eq("id", user_id).limit(1).execute().data or []
    if not rows:
        raise LookupError("User profile was not found")
    stored = rows[0].get("password")
    if not stored or not verify_password(password, stored):
        raise WrongPassword("The password is incorrect.")


def stored_media(user_id: str) -> tuple[list[str], list[str]]:
    """The user's avatar and post photo paths, read before the rows that name them are deleted."""
    session = _session()
    avatars: list[str] = []
    photos: list[str] = []
    try:
        rows = session.table("users").select("avatar_path").eq("id", user_id).limit(1).execute().data or []
        if rows and rows[0].get("avatar_path"):
            avatars.append(str(rows[0]["avatar_path"]))
    except Exception:
        # Before the community migration there is no avatar column, and nothing to remove.
        logger.warning("Could not read the avatar of a deleted account", exc_info=True)
    try:
        posts = session.table("social_posts").select("image_paths").eq("user_id", user_id).execute().data or []
        photos = [str(path) for post in posts for path in (post.get("image_paths") or [])]
    except Exception:
        logger.warning("Could not read the post photos of a deleted account", exc_info=True)
    return avatars, photos


def delete_account_rows(user_id: str) -> None:
    """Deletes every row of the user in one transaction (db/migrations/create_delete_user_account_function.sql)."""
    _session().rpc("delete_user_account", {"p_user_id": user_id}).execute()
