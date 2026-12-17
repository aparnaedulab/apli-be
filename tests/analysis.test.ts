import { describe, expect, it } from 'vitest';
import { goAnalysis, questionReport, type TracedQuestion } from '../src/modules/analysis/analysis.js';
import { traced } from '../src/modules/analysis/trace.js';

/** Reading a go at any test, and a question across many goes. */

const q = (n: number, section: string, ms: number, right: boolean | null, more: Partial<TracedQuestion> = {}): TracedQuestion => ({
  id: `q${n}`,
  n,
  section,
  kind: 'one',
  ms,
  visits: 1,
  changes: 0,
  skipped: false,
  answered: true,
  right,
  firstRight: right,
  ...more,
});

describe('one go, read', () => {
  const meta = { totalMs: 100_000, awayCount: 2, awayMs: 9_000, endedBy: 'TIMEOUT' };

  it('splits time by section, and pace by the go’s own middle time', () => {
    const a = goAnalysis(
      [q(1, 'Quant', 5_000, true), q(2, 'Quant', 40_000, false), q(3, 'SEO', 4_000, false), q(4, 'SEO', 30_000, true)],
      meta,
    );
    expect(a.sections).toEqual([
      { section: 'Quant', ms: 45_000, correct: 1, total: 2 },
      { section: 'SEO', ms: 34_000, correct: 1, total: 2 },
    ]);
    expect(a.pace).toMatchObject({ quickRight: 1, quickWrong: 1, slowRight: 1, slowWrong: 1 });
    expect(a.slowest.map((s) => s.n)).toEqual([2, 4, 1]);
    expect(a).toMatchObject({ endedBy: 'TIMEOUT', awayCount: 2 });
  });

  it('counts what changing answers did, blanks, and questions come back to', () => {
    const a = goAnalysis(
      [
        q(1, 'S', 1, true, { changes: 2, firstRight: false }),
        q(2, 'S', 1, false, { changes: 1, firstRight: true }),
        q(3, 'S', 1, false, { answered: false, skipped: true }),
        q(4, 'S', 1, true, { skipped: true }),
        q(5, 'S', 1, null, { kind: 'text' }),
      ],
      meta,
    );
    expect(a.changes).toEqual({ questions: 2, wrongToRight: 1, rightToWrong: 1 });
    expect(a.unanswered).toBe(1);
    expect(a.cameBack).toBe(1);
    // A written answer is timed but not marked.
    expect(a.sections[0]).toMatchObject({ total: 4, correct: 2 });
  });

  it('judges a changed pick-one by the first answer the screen noted', () => {
    const [one] = traced(
      [{ id: 'a', section: 'S', kind: 'one', answered: true, right: true, judge: (x) => x === 2 }],
      { ms: 10, away: { count: 0, ms: 0 }, endedBy: 'SUBMIT', questions: { a: { ms: 5, visits: 2, changes: 1, skipped: false, first: 0 } } },
    );
    expect(one).toMatchObject({ firstRight: false, right: true, ms: 5, visits: 2 });
  });
});

describe('one question, across goes', () => {
  const go = (right: boolean, chosen: number[], goShare: number, ms: number | null = 10_000) => ({
    answered: chosen.length > 0,
    right,
    chosen,
    ms,
    changes: 0,
    goShare,
  });

  it('finds the wrong answer most chosen, and flags a likely wrong key', () => {
    const r = questionReport(
      [go(false, [2], 0.9), go(false, [2], 0.8), go(false, [2], 0.7), go(true, [1], 0.3), go(false, [0], 0.2), go(true, [1], 0.1)],
      ['A', 'B', 'C'],
      [1],
    );
    expect(r).toMatchObject({ goes: 6, rightShare: 33, topWrong: { option: 'C', share: 50 }, averageMs: 10_000 });
    expect(r.flags.join(' ')).toMatch(/answer key/);
    // The stronger half got it wrong more than the weaker half.
    expect(r.strongShare).toBeLessThan(r.weakShare!);
    expect(r.flags.join(' ')).toMatch(/mislead/);
  });

  it('says nothing of a question with too few goes to judge', () => {
    expect(questionReport([go(false, [0], 1)], ['A', 'B'], [1]).flags).toEqual([]);
  });
});
