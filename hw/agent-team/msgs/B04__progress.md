# B04 progress · done
Files: web/lib/answer.ts · web/lib/answer.test.ts · web/lib/answer.cases.json (shared cases) · ai/eval/answer.py · ai/eval/test_answer.py
- vitest 48/48 passed · pytest 47/47 passed (same 34 cases + 12 toInt cases from answer.cases.json)
- tsc --strict (target ES2017, no bigint literals) passed
- differential fuzz TS vs Python 60,000 inputs: 0 differences
Scratch tools (vitest/pytest/fuzz) are in work/B04 · not put in app/ (web/package.json is not there yet; B13 has to add vitest)
