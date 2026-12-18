// Unit tests for answer.ts · uses the same cases as ai/eval/test_answer.py (web/lib/answer.cases.json = TEST-DATA.md section 3)
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  answerFromRaw,
  answerToJSON,
  buildAnswer,
  confPct,
  parseAnswer,
  parseCompletion,
  selectTotalLogprobs,
  toInt,
  type Answer,
  type ParsedFields,
} from './answer';

interface Case {
  id: string;
  desc: string;
  text?: unknown;
  finish_reason?: string;
  logprobs?: unknown;
  body?: unknown;
  expected: {
    fields: { total: number | null; n_items: number; sum_items: number } | null;
    answer: { total: number | null; n_items: number; sum_items: number; conf_pct: number } | null;
    selected: string[] | null;
    raw?: unknown;
  };
}

const data = JSON.parse(readFileSync(new URL('./answer.cases.json', import.meta.url), 'utf8')) as {
  to_int: Array<[unknown, number | string | null]>;
  cases: Case[];
};

const fieldsJSON = (f: ParsedFields | null) =>
  f === null ? null : { total: f.total === null ? null : Number(f.total), n_items: f.n_items, sum_items: Number(f.sum_items) };

describe('toInt (PROBLEM.md section 2: strip every character that is not 0-9)', () => {
  it.each(data.to_int)('toInt(%j) = %j', (input, want) => {
    const got = toInt(input);
    expect(got === null ? null : got.toString()).toBe(want === null ? null : String(want));
  });
});

describe('answer cases (TEST-DATA.md section 3)', () => {
  it('has cases TC-ANS-1..11 and TC-CONF-1..6 in full', () => {
    const ids = new Set(data.cases.map((c) => c.id));
    for (let i = 1; i <= 11; i++) expect(ids.has(`TC-ANS-${i}`)).toBe(true);
    for (let i = 1; i <= 6; i++) expect(ids.has(`TC-CONF-${i}`)).toBe(true);
  });

  it.each(data.cases.map((c) => [c.id, c] as const))('%s', (_id, c) => {
    if (c.body !== undefined) {
      const r = parseCompletion(c.body);
      expect(answerToJSON(r.answer)).toEqual(c.expected.answer);
      expect(r.raw.logprobs.map((t) => t.token)).toEqual(c.expected.selected ?? []);
      if (c.expected.raw) expect(r.raw).toEqual(c.expected.raw);
      return;
    }
    // DESIGN 4.1
    expect(fieldsJSON(parseAnswer(c.text, c.finish_reason))).toEqual(c.expected.fields);
    // DESIGN 5.4 rules 1-3
    const sel = selectTotalLogprobs(c.logprobs);
    expect(sel === null ? null : sel.map((t) => t.token)).toEqual(c.expected.selected);
    // full answer
    const r = buildAnswer(c.text, c.finish_reason, c.logprobs);
    expect(answerToJSON(r.answer)).toEqual(c.expected.answer);
    if (c.expected.answer !== null) {
      expect(confPct(sel)).toBe(c.expected.answer.conf_pct);
      // K9: recomputing from the stored raw must match
      expect(answerToJSON(answerFromRaw(r.raw))).toEqual(c.expected.answer);
    }
  });
});

describe('answer types', () => {
  it('total and sum_items are bigint (used directly by rules.ts)', () => {
    const c = data.cases.find((x) => x.id === 'TC-ANS-1')!;
    const a = buildAnswer(c.text, c.finish_reason, c.logprobs).answer as Answer;
    expect(a.total).toBe(BigInt(60000));
    expect(a.sum_items).toBe(BigInt(60000));
    expect(Number.isInteger(a.conf_pct)).toBe(true);
  });
});
