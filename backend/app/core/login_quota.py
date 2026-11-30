"""Limit on failed sign-ins per email, so passwords can't be guessed without end."""

import time
from threading import Lock

MAX_FAILURES = 10
WINDOW_SECONDS = 15 * 60

# shortcut: counts live in this process, so a restart resets them and each worker keeps its own.
# Move them to the database before raising WEB_CONCURRENCY above 1.
_failures: dict[str, list[float]] = {}
_lock = Lock()


def _recent(email: str, now: float) -> list[float]:
    return [at for at in _failures.get(email, []) if now - at < WINDOW_SECONDS]


def login_blocked(email: str, now: float | None = None) -> bool:
    now = time.time() if now is None else now
    with _lock:
        recent = _recent(email, now)
        if recent:
            _failures[email] = recent
        else:
            _failures.pop(email, None)
        return len(recent) >= MAX_FAILURES


def record_failed_login(email: str, now: float | None = None) -> None:
    now = time.time() if now is None else now
    with _lock:
        _failures[email] = [*_recent(email, now), now]


def clear_failed_logins(email: str) -> None:
    with _lock:
        _failures.pop(email, None)
