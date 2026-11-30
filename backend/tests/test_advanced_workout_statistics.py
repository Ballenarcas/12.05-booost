from datetime import datetime, timedelta, timezone

from app.services.advanced_workout_statistics_service import (
    _StrengthSession,
    _find_plateau,
    estimate_one_rep_max,
)

END = datetime(2026, 11, 30, 12, tzinfo=timezone.utc)


def _sessions(e1rms: list[float], every_days: int = 5) -> list[_StrengthSession]:
    first = END - timedelta(days=every_days * (len(e1rms) - 1))
    return [
        _StrengthSession("bench", "Bench Press", at, at.date(), e1rm, e1rm, 1)
        for e1rm, at in ((value, first + timedelta(days=every_days * index)) for index, value in enumerate(e1rms))
    ]


def test_one_rep_max_uses_epley_and_skips_unreliable_sets():
    assert estimate_one_rep_max(100, 1) == 100
    assert round(estimate_one_rep_max(100, 10), 1) == 133.3
    assert estimate_one_rep_max(100, 13) is None  # too many reps to trust
    assert estimate_one_rep_max(0, 5) is None


def test_three_sessions_without_a_new_best_over_two_weeks_is_a_plateau():
    plateau = _find_plateau(_sessions([100, 100.5, 99, 100.8]), END, 0)
    assert plateau is not None
    assert plateau.sessions_since_improvement == 3
    assert plateau.best_e1rm_kg == 100.8


def test_steady_progress_or_too_little_data_is_not_a_plateau():
    assert _find_plateau(_sessions([100, 102, 104, 106]), END, 0) is None
    assert _find_plateau(_sessions([100, 100, 100]), END, 0) is None  # under 4 sessions
    assert _find_plateau(_sessions([100, 100, 100, 100], every_days=2), END, 0) is None  # under 14 days


def test_an_exercise_not_trained_for_three_weeks_was_dropped_not_stalled():
    old = _sessions([100, 100, 100, 100])
    later_end = END + timedelta(days=22)
    assert _find_plateau(old, later_end, 0) is None
