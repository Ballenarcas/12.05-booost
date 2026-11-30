from datetime import datetime, timezone
from types import SimpleNamespace
from uuid import uuid4

import pytest

from app.core.local_day import utc_day
from app.facades import ai_chat_facade as chat

USER = uuid4()
RACER = str(uuid4())
MEDICAL = "Is this knee pain an injury?"  # answered without calling the model


class _Table:
    """Just enough of the Supabase client for the chat limit: rows live in one list per table."""

    def __init__(self, rows: list[dict]):
        self.rows, self.filters, self.action, self.sort = rows, [], None, None

    def select(self, *_a, **_k):
        return self

    def order(self, column, *_a, **_k):
        self.sort = self.sort or column  # the first order() decides; later ones only break ties
        return self

    def eq(self, key, value):
        self.filters.append(lambda row: str(row.get(key)) == str(value))
        return self

    def gte(self, *_a):
        return self

    def insert(self, row):
        self.action = ("insert", row)
        return self

    def update(self, values):
        self.action = ("update", values)
        return self

    def delete(self):
        self.action = ("delete", None)
        return self

    def execute(self):
        matching = [row for row in self.rows if all(check(row) for check in self.filters)]
        if self.action and self.action[0] == "insert":
            row = {"id": str(uuid4()), "created_at": datetime.now(timezone.utc).isoformat(),
                   **self.action[1]}
            self.rows.append(row)
            return SimpleNamespace(data=[row])
        if self.action and self.action[0] == "delete":
            for row in matching:
                self.rows.remove(row)
        if self.sort:
            matching.sort(key=lambda row: row[self.sort])
        return SimpleNamespace(data=matching)


@pytest.fixture
def store(monkeypatch):
    tables: dict[str, list[dict]] = {chat.MESSAGES: [], chat.CONVERSATIONS: []}
    session = SimpleNamespace(table=lambda name: _Table(tables[name]))
    monkeypatch.setattr(chat, "get_supabase", lambda admin=False: session)
    monkeypatch.setattr(chat, "has_active_premium", lambda *_a: False)
    return tables


def _questions(tables) -> list[dict]:
    return [row for row in tables[chat.MESSAGES] if row["role"] == "user"]


def test_the_last_free_message_is_answered_and_the_next_is_refused(store):
    for _ in range(chat.FREE_DAILY_MESSAGES):
        chat.ai_chat_facade.send_message(USER, utc_day(), MEDICAL)
    with pytest.raises(chat.DailyLimitReached):
        chat.ai_chat_facade.send_message(USER, utc_day(), MEDICAL)
    assert len(_questions(store)) == chat.FREE_DAILY_MESSAGES


def _racer(created_at: datetime) -> dict:
    """A question another request saved for the same last slot, still waiting for its answer."""
    return {"id": RACER, "user_id": str(USER), "role": "user", "content": "hi", "created_at": created_at.isoformat()}


def test_of_two_questions_racing_for_the_last_slot_the_earlier_one_is_answered(store, monkeypatch):
    for _ in range(chat.FREE_DAILY_MESSAGES - 1):
        chat.ai_chat_facade.send_message(USER, utc_day(), MEDICAL)
    store[chat.MESSAGES].append(_racer(datetime(2999, 1, 1, tzinfo=timezone.utc)))  # saved after ours
    # Both requests passed the first check before either question was saved.
    monkeypatch.setattr(chat, "_used", lambda *_a: chat.FREE_DAILY_MESSAGES - 1)
    reply = chat.ai_chat_facade.send_message(USER, utc_day(), MEDICAL)
    assert reply.message.role == "assistant"


def test_of_two_questions_racing_for_the_last_slot_the_later_one_is_refused(store, monkeypatch):
    for _ in range(chat.FREE_DAILY_MESSAGES - 1):
        chat.ai_chat_facade.send_message(USER, utc_day(), MEDICAL)
    store[chat.MESSAGES].append(_racer(datetime(2000, 1, 1, tzinfo=timezone.utc)))  # saved before ours
    monkeypatch.setattr(chat, "_used", lambda *_a: chat.FREE_DAILY_MESSAGES - 1)
    with pytest.raises(chat.DailyLimitReached):
        chat.ai_chat_facade.send_message(USER, utc_day(), MEDICAL)
    assert any(row["id"] == RACER for row in _questions(store))  # the earlier one is not touched
