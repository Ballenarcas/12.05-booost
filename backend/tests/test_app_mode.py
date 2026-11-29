from types import SimpleNamespace
from uuid import UUID

import pytest
from fastapi.testclient import TestClient

from app.api import settings as settings_api
from app.core.auth import current_user
from app.core.security import hash_password
from app.facades.onboarding_facade import OnboardingFacade
from app.schemas.user import UserLoginRequest, UserOnboardingRequest
from app.services.ai_tips_service import (
    BOTH_REQUIRED_TIP_KINDS,
    NUTRITION_ONLY_TIP_KINDS,
    WORKOUT_ONLY_TIP_KINDS,
    build_candidates,
)
from app.services.app_mode import get_app_mode, normalize_app_mode, set_app_mode
from main import app


class _Query:
    def __init__(self, handler) -> None:
        self._handler = handler
        self._op = "select"
        self._payload = None
        self._filters: dict[str, str] = {}

    def select(self, _columns: str) -> "_Query":
        self._op = "select"
        return self

    def insert(self, payload: dict) -> "_Query":
        self._op = "insert"
        self._payload = payload
        return self

    def update(self, payload: dict) -> "_Query":
        self._op = "update"
        self._payload = payload
        return self

    def eq(self, col: str, value: str) -> "_Query":
        self._filters[col] = value
        return self

    def limit(self, _count: int) -> "_Query":
        return self

    def execute(self) -> SimpleNamespace:
        return SimpleNamespace(data=self._handler(self._op, self._payload, self._filters))


class _FakeSession:
    def __init__(self, handler) -> None:
        self._handler = handler

    def table(self, _name: str) -> _Query:
        return _Query(self._handler)


def test_normalize_and_get_app_mode_defaults_safely() -> None:
    assert normalize_app_mode("workouts") == "workouts"
    assert normalize_app_mode("nutrition") == "nutrition"
    assert normalize_app_mode("both") == "both"
    assert normalize_app_mode("invalid") == "both"
    assert normalize_app_mode(None) == "both"

    session = _FakeSession(lambda *_args: [{"app_mode": "nutrition"}])
    assert get_app_mode(session, "11111111-1111-1111-1111-111111111111") == "nutrition"

    def broken(*_args):
        raise RuntimeError("column users.app_mode does not exist")

    assert get_app_mode(_FakeSession(broken), "11111111-1111-1111-1111-111111111111") == "both"


def test_set_app_mode_validates_and_requires_existing_user() -> None:
    updated: list[dict] = []

    def handler(op, payload, _filters):
        if op == "update":
            updated.append(payload)
            return [{"id": "u1", **payload}]
        return []

    assert set_app_mode(_FakeSession(handler), "u1", "workouts") == "workouts"
    assert updated == [{"app_mode": "workouts"}]

    with pytest.raises(ValueError):
        set_app_mode(_FakeSession(handler), "u1", "cardio-only")

    missing = _FakeSession(lambda *_args: [])
    with pytest.raises(LookupError):
        set_app_mode(missing, "u-missing", "nutrition")


def test_onboarding_register_and_login_persist_and_return_app_mode() -> None:
    inserted: list[dict] = []

    def handler(op, payload, _filters):
        if op == "select":
            return []
        if op == "insert":
            inserted.append(payload)
            return [{"id": "11111111-1111-1111-1111-111111111111"}]
        return []

    facade = OnboardingFacade(supabase_provider=lambda admin: _FakeSession(handler))
    req = UserOnboardingRequest(
        name="Sam",
        surname="Lee",
        email="sam@example.com",
        password="very-secure-password-123",
        age=28,
        gender="Male",
        weight=75.0,
        height=178,
        objective="Hypertrophy",
        app_mode="workouts",
    )
    res = facade.register(req)
    assert res.app_mode == "workouts"
    assert inserted[0]["app_mode"] == "workouts"

    # Also verify graceful fallback if the app_mode column is missing from DB yet.
    inserted_fallback: list[dict] = []

    def missing_col_handler(op, payload, _filters):
        if op == "select":
            return []
        if op == "insert":
            if "app_mode" in payload:
                raise RuntimeError("PGRST204 Could not find the 'app_mode' column of 'users'")
            inserted_fallback.append(payload)
            return [{"id": "22222222-2222-2222-2222-222222222222"}]
        return []

    fallback_facade = OnboardingFacade(supabase_provider=lambda admin: _FakeSession(missing_col_handler))
    res_fallback = fallback_facade.register(req.model_copy(update={"app_mode": "nutrition"}))
    assert res_fallback.app_mode == "nutrition"
    assert "app_mode" not in inserted_fallback[0]

    login_session = _FakeSession(
        lambda *_args: [
            {
                "id": "11111111-1111-1111-1111-111111111111",
                "email": "sam@example.com",
                "password": hash_password("very-secure-password-123"),
                "Name": "Sam",
                "Surname": "Lee",
                "app_mode": "nutrition",
            }
        ]
    )
    login_facade = OnboardingFacade(supabase_provider=lambda admin: login_session)
    login_res = login_facade.login(UserLoginRequest(email="sam@example.com", password="very-secure-password-123"))
    assert login_res.app_mode == "nutrition"


def test_settings_app_mode_endpoints(monkeypatch) -> None:
    uid = UUID("11111111-1111-1111-1111-111111111111")
    stored = {"app_mode": "both"}
    monkeypatch.setattr(settings_api.settings_facade, "app_mode", lambda _uid: stored["app_mode"])

    def _set(_uid: str, mode: str) -> str:
        if _uid == "missing":
            raise LookupError("missing")
        stored["app_mode"] = mode
        return mode

    monkeypatch.setattr(settings_api.settings_facade, "set_app_mode", _set)
    app.dependency_overrides[current_user] = lambda: uid
    client = TestClient(app)
    try:
        res_get = client.get("/api/v1/settings/app-mode")
        assert res_get.status_code == 200
        assert res_get.json() == {"app_mode": "both"}

        res_put = client.put("/api/v1/settings/app-mode", json={"app_mode": "nutrition"})
        assert res_put.status_code == 200
        assert res_put.json() == {"app_mode": "nutrition"}
        assert stored["app_mode"] == "nutrition"

        res_bad = client.put("/api/v1/settings/app-mode", json={"app_mode": "invalid"})
        assert res_bad.status_code == 422

        app.dependency_overrides[current_user] = lambda: "missing"
        res_missing = client.put("/api/v1/settings/app-mode", json={"app_mode": "workouts"})
        assert res_missing.status_code == 404
    finally:
        app.dependency_overrides.pop(current_user, None)


def _base_state(app_mode: str) -> dict:
    return {
        "goal": 2200,
        "eaten_kcal": 1200,
        "meals_count": 2,
        "protein_eaten": 40,
        "protein_goal": 140,
        "workouts_done_today": 1,
        "workout_seconds": 2700,
        "weight_kg": 75.0,
        "streak_days": 4,
        "objective": "Hypertrophy",
        "accepted_recent": [],
        "local_hour": 19,
        "week_days_logged": 5,
        "week_protein_avg": 80,
        "week_days_on_goal": 5,
        "muscle_gap": {"muscle": "Legs", "days": 9},
        "days_since_workout": 0,
        "lift_progress": {"exercise": "Bench Press", "before": 80, "after": 85},
        "today_rpe": 9.0,
        "today_effort_load": 20.0,
        "sets_last_7d": 30,
        "sets_prev_7d": 30,
        "planned_sets_today": 10,
        "plan": None,
        "app_mode": app_mode,
    }


def test_ai_tips_filter_candidates_by_app_mode() -> None:
    both_kinds = {tip["kind"] for tip in build_candidates(_base_state("both"), lang="en")}
    workout_kinds = {tip["kind"] for tip in build_candidates(_base_state("workouts"), lang="en")}
    nutrition_kinds = {tip["kind"] for tip in build_candidates(_base_state("nutrition"), lang="en")}

    assert "workout_done_kcal" in both_kinds
    assert workout_kinds & NUTRITION_ONLY_TIP_KINDS == set()
    assert workout_kinds & BOTH_REQUIRED_TIP_KINDS == set()
    assert workout_kinds & WORKOUT_ONLY_TIP_KINDS

    assert nutrition_kinds & WORKOUT_ONLY_TIP_KINDS == set()
    assert nutrition_kinds & BOTH_REQUIRED_TIP_KINDS == set()
    assert nutrition_kinds & NUTRITION_ONLY_TIP_KINDS
