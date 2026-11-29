from types import SimpleNamespace

import httpx
import pytest

from app.db import supabase_client


def test_client_uses_http1_because_http2_drops_parallel_requests(monkeypatch):
    built = {}

    def http_client(**options):
        built.update(options)
        return "http-client"

    monkeypatch.setattr(supabase_client.httpx, "Client", http_client)
    monkeypatch.setattr(supabase_client, "create_client", lambda _url, _key, options: options)
    monkeypatch.setattr(supabase_client, "ClientOptions", lambda httpx_client: httpx_client)
    monkeypatch.setattr(supabase_client, "get_settings", lambda: SimpleNamespace(
        supabase_url="https://example.test", supabase_key="key", supabase_service_role_key="",
    ))

    assert supabase_client.get_supabase.__wrapped__() == "http-client"
    assert built["http2"] is False
    assert built["follow_redirects"] is True
    assert isinstance(built["transport"], supabase_client._RetryingTransport)


def test_retrying_transport_retries_idempotent_gets_on_disconnect():
    attempts = 0

    class FakeTransport(httpx.BaseTransport):
        def handle_request(self, request: httpx.Request) -> httpx.Response:
            nonlocal attempts
            attempts += 1
            if attempts == 1:
                raise httpx.RemoteProtocolError("Server disconnected without sending a response.")
            return httpx.Response(200, request=request, json={"ok": True})

    client = httpx.Client(
        http2=False,
        follow_redirects=True,
        transport=supabase_client._RetryingTransport(FakeTransport()),
    )
    response = client.get("https://example.test/rest/v1/users")
    assert response.status_code == 200
    assert attempts == 2


def test_retrying_transport_never_retries_non_idempotent_posts():
    attempts = 0

    class FakeTransport(httpx.BaseTransport):
        def handle_request(self, _request: httpx.Request) -> httpx.Response:
            nonlocal attempts
            attempts += 1
            raise httpx.RemoteProtocolError("Server disconnected without sending a response.")

    client = httpx.Client(
        http2=False,
        follow_redirects=True,
        transport=supabase_client._RetryingTransport(FakeTransport()),
    )
    with pytest.raises(httpx.RemoteProtocolError):
        client.post("https://example.test/rest/v1/workouts", json={"name": "Push"})
    assert attempts == 1
