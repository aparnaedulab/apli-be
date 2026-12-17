import type { ProctorSummary } from './trace.js';
/**
 * Reading one go at a test - any test: a mock, the starting test, a Learn
 * check, a simulation's quick check. Pure, so it is tested without a
 * database and the student and their admins read the same numbers.
 *
 * Everything here comes from what the student's screen noted while they
 * answered (see trace.ts), marked by the server when the go ended.
 */

export interface TracedQuestion {
  id: string;
  /** Its position in the test, from 1. */
  n: number;
  section: string;
  /** one, many, sort, order - or text for a written answer, which is not marked. */
  kind: string;
  /** Time the question was in front of the student. */
  ms: number;
  /** How many times they came to it. */
  visits: number;
  /** How many times they changed an answer they had already given. */
  changes: number;
  /** They left it unanswered at least once and came back. */
  skipped: boolean;
  answered: boolean;
  /** Null for a written answer, which a person reads. */
  right: boolean | null;
  /** Whether their first answer was right - for pick-one questions they changed; otherwise as `right`. */
  firstRight: boolean | null;
}

export interface GoMeta {
  totalMs: number;
  awayCount: number;
  awayMs: number;
  endedBy: string;
  /** Proctoring on a proctored test; null otherwise. */
  proctor?: ProctorSummary | null;
}

const median = (xs: number[]) => {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : Math.round((s[m - 1]! + s[m]!) / 2);
};

/**
 * One go, read: where the time went, how fast and how sure, what changing
 * answers did, and what was left.
 *
 * Quick or slow is against this go's own middle time, so it describes the
 * student's pace, not a fixed rule: quick and wrong suggests rushing or
 * guessing, slow and wrong a topic not known yet.
 */
export function goAnalysis(qs: TracedQuestion[], meta: GoMeta) {
  const marked = qs.filter((q) => q.right !== null);

  const sections: { section: string; ms: number; correct: number; total: number }[] = [];
  for (const q of qs) {
    let s = sections.find((x) => x.section === q.section);
    if (!s) sections.push((s = { section: q.section, ms: 0, correct: 0, total: 0 }));
    s.ms += q.ms;
    if (q.right !== null) {
      s.total += 1;
      if (q.right) s.correct += 1;
    }
  }

  const answered = marked.filter((q) => q.answered);
  const thresholdMs = median(answered.map((q) => q.ms));
  const pace = { thresholdMs, quickRight: 0, slowRight: 0, quickWrong: 0, slowWrong: 0 };
  for (const q of answered) {
    const quick = q.ms <= thresholdMs;
    if (q.right) quick ? pace.quickRight++ : pace.slowRight++;
    else quick ? pace.quickWrong++ : pace.slowWrong++;
  }

  const changed = answered.filter((q) => q.changes > 0 && q.kind === 'one');
  const changes = {
    questions: answered.filter((q) => q.changes > 0).length,
    wrongToRight: changed.filter((q) => q.firstRight === false && q.right).length,
    rightToWrong: changed.filter((q) => q.firstRight === true && !q.right).length,
  };

  return {
    totalMs: meta.totalMs,
    awayCount: meta.awayCount,
    awayMs: meta.awayMs,
    endedBy: meta.endedBy,
    proctor: meta.proctor ?? null,
    sections,
    pace,
    changes,
    unanswered: marked.filter((q) => !q.answered).length,
    cameBack: qs.filter((q) => q.skipped && q.answered).length,
    slowest: [...qs]
      .filter((q) => q.ms > 0)
      .sort((a, b) => b.ms - a.ms)
      .slice(0, 3)
      .map((q) => ({ n: q.n, section: q.section, ms: q.ms, right: q.right })),
  };
}

export type GoAnalysis = ReturnType<typeof goAnalysis>;

/** One question across many goes - for the people who wrote the test. */
export interface QuestionGo {
  answered: boolean;
  right: boolean;
  /** For pick one and pick several: the options chosen. */
  chosen: number[];
  /** From the trace, when the go has one. */
  ms: number | null;
  changes: number | null;
  /** The go's whole share right, to compare strong and weak students. */
  goShare: number;
}

/**
 * How one question did across every go: share right, time, blanks, the
 * wrong answer most chosen, and whether stronger students did worse on it
 * than weaker ones - the usual sign of a misleading question or a wrong key.
 */
export function questionReport(goes: QuestionGo[], options: string[], rightOptions: number[]) {
  const n = goes.length;
  const share = (k: number) => (n ? Math.round((100 * k) / n) : null);
  const timed = goes.filter((g) => g.ms !== null && g.answered).map((g) => g.ms!);

  const wrongCounts = new Map<number, number>();
  for (const g of goes) {
    if (!g.answered || g.right) continue;
    for (const c of g.chosen) if (!rightOptions.includes(c)) wrongCounts.set(c, (wrongCounts.get(c) ?? 0) + 1);
  }
  const top = [...wrongCounts].sort((a, b) => b[1] - a[1])[0];
  const rightCount = goes.filter((g) => g.right).length;

  // Strong and weak by the whole go: top half and bottom half.
  const ranked = [...goes].sort((a, b) => b.goShare - a.goShare);
  const half = Math.floor(n / 2);
  const rate = (gs: QuestionGo[]) => (gs.length ? gs.filter((g) => g.right).length / gs.length : 0);
  const strong = half >= 2 ? rate(ranked.slice(0, half)) : null;
  const weak = half >= 2 ? rate(ranked.slice(n - half)) : null;

  const rightShare = share(rightCount);
  const flags: string[] = [];
  if (n >= 5) {
    if (top && top[1] > rightCount) flags.push('More chose a wrong answer than the right one - check the answer key.');
    if (rightShare !== null && rightShare >= 95) flags.push('Almost everyone gets it right.');
    if (rightShare !== null && rightShare <= 20) flags.push('Very few get it right.');
    if (strong !== null && weak !== null && strong < weak) flags.push('Stronger students do worse on it than weaker ones - it may mislead.');
    if (share(goes.filter((g) => !g.answered).length)! >= 30) flags.push('Often left blank.');
  }

  return {
    goes: n,
    rightShare,
    blankShare: share(goes.filter((g) => !g.answered).length),
    averageMs: timed.length ? Math.round(timed.reduce((a, b) => a + b, 0) / timed.length) : null,
    changedShare: (() => {
      const t = goes.filter((g) => g.changes !== null);
      return t.length ? Math.round((100 * t.filter((g) => g.changes! > 0).length) / t.length) : null;
    })(),
    topWrong: top ? { option: options[top[0]] ?? '?', share: share(top[1]) } : null,
    strongShare: strong === null ? null : Math.round(100 * strong),
    weakShare: weak === null ? null : Math.round(100 * weak),
    flags,
  };
}
