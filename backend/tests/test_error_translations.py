"""Every fixed error message the API can send has a Spanish translation."""

import re
from pathlib import Path

from app.core.i18n import translate_error_detail

APP = Path(__file__).resolve().parent.parent / "app"
DETAIL = re.compile(r"""detail\s*=\s*(["'])(.+?)\1""")


def test_every_literal_error_detail_is_translated():
    missing = []
    for path in sorted(APP.rglob("*.py")):
        for number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
            for _, text in DETAIL.findall(line):
                if "{" not in text and translate_error_detail(text, "es") == text:
                    missing.append(f"{path.name}:{number}: {text}")
    assert not missing, "Add these to _ERROR_EXACT_ES in app/core/i18n.py:\n" + "\n".join(missing)
