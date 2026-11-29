import threading
import time
from functools import lru_cache
from typing import Any

import httpx

try:
    from supabase import Client, ClientOptions, create_client
except ImportError:
    Client = None
    ClientOptions = None
    create_client = None

from app.core.config import get_settings

REQUEST_TIMEOUT_SECONDS = 120  # the Supabase client's own default
IDEMPOTENT_METHODS = frozenset({"GET", "HEAD", "OPTIONS"})
MAX_DISCONNECT_RETRIES = 2
RETRY_BACKOFF_SECONDS = 0.05
KEEPALIVE_EXPIRY_SECONDS = 4.0


class _RetryingTransport(httpx.BaseTransport):
    """Retries idempotent reads when Supabase closes an idle keep-alive socket mid-request."""

    def __init__(self, transport: httpx.BaseTransport) -> None:
        self._transport = transport

    def handle_request(self, request: httpx.Request) -> httpx.Response:
        for attempt in range(MAX_DISCONNECT_RETRIES + 1):
            try:
                return self._transport.handle_request(request)
            except (httpx.RemoteProtocolError, httpx.ReadError):
                if request.method not in IDEMPOTENT_METHODS or attempt >= MAX_DISCONNECT_RETRIES:
                    raise
                time.sleep(RETRY_BACKOFF_SECONDS * (attempt + 1))
        raise RuntimeError("Unreachable retry loop exit")

    def close(self) -> None:
        self._transport.close()


@lru_cache
def get_supabase(admin: bool = False) -> Any | None:
    if create_client is None:
        return None
    settings = get_settings()
    if not settings.supabase_url:
        return None
    key = (settings.supabase_service_role_key or settings.supabase_key) if admin else settings.supabase_key
    if not key:
        return None
    # Keep HTTP/1.1 because HTTP/2 multiplexes onto one connection, and cap keepalive_expiry
    # below upstream idle timeouts plus retry idempotent reads if a pooled socket drops cleanly.
    transport = _RetryingTransport(
        httpx.HTTPTransport(
            http2=False,
            retries=1,
            limits=httpx.Limits(
                max_connections=100,
                max_keepalive_connections=20,
                keepalive_expiry=KEEPALIVE_EXPIRY_SECONDS,
            ),
        )
    )
    http_client = httpx.Client(
        http2=False,
        timeout=REQUEST_TIMEOUT_SECONDS,
        follow_redirects=True,
        transport=transport,
    )
    return create_client(settings.supabase_url, key, options=ClientOptions(httpx_client=http_client))


@lru_cache
def get_storage() -> Any | None:
    """Storage on its own client, so file requests never touch the connection table queries use."""
    client = get_supabase.__wrapped__(admin=True)
    return None if client is None else client.storage


def _warm_client(admin: bool) -> None:
    try:
        client = get_supabase(admin=True) if admin else get_supabase()
        if client is not None:
            client.table("users").select("id").limit(1).execute()
    except Exception:
        pass


def _warm_storage() -> None:
    try:
        storage = get_storage()
        if storage is not None:
            storage.list_buckets()
    except Exception:
        pass


def warm_supabase() -> None:
    """Open the first connection before a user request needs it.

    The first call to Supabase pays DNS, TLS and wake-up costs. Running it once
    at startup keeps the first save or dashboard load fast.
    """
    threads = [
        *[threading.Thread(target=_warm_client, args=(admin,), daemon=True) for admin in (False, True)],
        threading.Thread(target=_warm_storage, daemon=True),
    ]
    for thread in threads:
        thread.start()
