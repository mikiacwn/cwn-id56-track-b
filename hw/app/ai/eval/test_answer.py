"""Unit tests for answer.py · uses the same cases as web/lib/answer.test.ts (web/lib/answer.cases.json = TEST-DATA.md section 3).

Run: pytest ai/eval/test_answer.py   (override the cases file with env ANSWER_CASES=/path/answer.cases.json)
"""
import json
import os
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent))
from answer import (  # noqa: E402
    answer_from_raw,
    build_answer,
    conf_pct,
    parse_answer,
    parse_completion,
    select_total_logprobs,
    to_int,
)

CASES_PATH = Path(os.environ.get("ANSWER_CASES") or
                  Path(__file__).resolve().parents[2] / "web" / "lib" / "answer.cases.json")
DATA = json.loads(CASES_PATH.read_text(encoding="utf-8"))
CASES = DATA["cases"]


@pytest.mark.parametrize("value,want", DATA["to_int"], ids=[repr(x[0]) for x in DATA["to_int"]])
def test_to_int(value, want):
    got = to_int(value)
    assert (None if got is None else str(got)) == (None if want is None else str(want))


def test_has_all_test_data_cases():
    ids = {c["id"] for c in CASES}
    for i in range(1, 12):
        assert f"TC-ANS-{i}" in ids
    for i in range(1, 7):
        assert f"TC-CONF-{i}" in ids


@pytest.mark.parametrize("c", CASES, ids=[c["id"] for c in CASES])
def test_case(c):
    exp = c["expected"]
    if "body" in c:
        r = parse_completion(c["body"])
        assert r["answer"] == exp["answer"]
        assert [t["token"] for t in r["raw"]["logprobs"]] == (exp["selected"] or [])
        if exp.get("raw") is not None:
            assert r["raw"] == exp["raw"]
        return
    # DESIGN 4.1
    assert parse_answer(c.get("text"), c.get("finish_reason")) == exp["fields"]
    # DESIGN 5.4 rules 1-3
    sel = select_total_logprobs(c.get("logprobs"))
    assert (None if sel is None else [t["token"] for t in sel]) == exp["selected"]
    # full answer
    r = build_answer(c.get("text"), c.get("finish_reason"), c.get("logprobs"))
    assert r["answer"] == exp["answer"]
    if exp["answer"] is not None:
        assert conf_pct(sel) == exp["answer"]["conf_pct"]
        assert answer_from_raw(r["raw"]) == exp["answer"]  # K9: recomputing from raw must match
        for k in ("total", "sum_items", "n_items", "conf_pct"):
            v = r["answer"][k]
            assert v is None or (isinstance(v, int) and not isinstance(v, bool))
