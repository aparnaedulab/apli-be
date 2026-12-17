import { prisma } from '../../lib/prisma.js';
import { questionsOf } from '../analysis/trace.js';
import { isRight, kindOf, percent, readGiven, sectionName, type SectionTally } from './baseline.score.js';
import { orderQuestions, requireLiveMock } from './baseline.service.js';

/**
 * How a student is doing at mock tests, every go taken together: the score
 * over time, each section's strength and which way it is moving, each test,
 * and their answering habits. Theirs alone - nobody else is shown this page.
 */
export async function myProgress(candidateId: string) {
  const goes = await prisma.baselineAttempt.findMany({
    where: { candidateId, status: 'COMPLETED', test: { kind: 'MOCK' } },
    orderBy: { finishedAt: 'asc' },
    include: { test: { select: { id: true, title: true, stream: true } } },
  });
  const traces = await prisma.testTrace.findMany({
    where: { kind: 'MOCK', candidateId, attemptId: { in: goes.map((g) => g.id) } },
  });
  const traceOf = new Map(traces.map((t) => [t.attemptId, t]));
  const pct = (g: { score: number | null; total: number | null }) => percent(g.score ?? 0, g.total ?? 0) ?? 0;
  const avg = (xs: number[]) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null);

  // The starting test, when taken, is where they began.
  const starting = await prisma.baselineAttempt.findFirst({
    where: { candidateId, status: 'COMPLETED', test: { kind: 'STARTING' } },
    orderBy: { number: 'asc' },
  });

  const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
  // First goes against the latest, never overlapping: up to three of each.
  const window = Math.min(3, Math.floor(goes.length / 2));
  const firstFew = goes.slice(0, window).map(pct);
  const lastFew = goes.slice(goes.length - window).map(pct);

  // Sections, by name, across every test: earlier half against later half.
  const sectionGoes = new Map<string, { correct: number; total: number; at: number }[]>();
  for (const [i, g] of goes.entries()) {
    for (const [key, t] of Object.entries((g.sections ?? {}) as SectionTally)) {
      const name = sectionName(key);
      const list = sectionGoes.get(name) ?? [];
      list.push({ correct: t.correct, total: t.total, at: i });
      sectionGoes.set(name, list);
    }
  }
  const sectionTime = new Map<string, { ms: number; n: number }>();
  for (const t of traces) {
    for (const q of questionsOf(t)) {
      if (!q.answered) continue;
      const s = sectionTime.get(q.section) ?? { ms: 0, n: 0 };
      s.ms += q.ms;
      s.n += 1;
      sectionTime.set(q.section, s);
    }
  }
  const share = (list: { correct: number; total: number }[]) => {
    const c = list.reduce((n, x) => n + x.correct, 0);
    const t = list.reduce((n, x) => n + x.total, 0);
    return percent(c, t);
  };
  const sections = [...sectionGoes]
    .map(([section, list]) => {
      const half = Math.floor(list.length / 2);
      const time = sectionTime.get(section);
      return {
        section,
        goes: list.length,
        questions: list.reduce((n, x) => n + x.total, 0),
        percent: share(list),
        // Which way it is moving - only once there are two goes to compare.
        earlier: list.length >= 2 ? share(list.slice(0, half)) : null,
        recent: list.length >= 2 ? share(list.slice(half)) : null,
        msPerQuestion: time && time.n ? Math.round(time.ms / time.n) : null,
      };
    })
    .sort((a, b) => (a.percent ?? 0) - (b.percent ?? 0));

  const tests = new Map<string, { id: string; title: string; stream: string; percents: number[]; lastAt: Date | null }>();
  for (const g of goes) {
    const t = tests.get(g.test.id) ?? { id: g.test.id, title: g.test.title, stream: g.test.stream, percents: [], lastAt: null };
    t.percents.push(pct(g));
    t.lastAt = g.finishedAt;
    tests.set(g.test.id, t);
  }

  // Habits come only from goes whose screen noted them.
  let answered = 0;
  let quickWrong = 0;
  let wrongToRight = 0;
  let rightToWrong = 0;
  let blanks = 0;
  let msSum = 0;
  for (const t of traces) {
    const qs = questionsOf(t).filter((q) => q.right !== null);
    const done = qs.filter((q) => q.answered);
    const sorted = done.map((q) => q.ms).sort((a, b) => a - b);
    const mid = sorted.length ? sorted[Math.floor((sorted.length - 1) / 2)]! : 0;
    answered += done.length;
    quickWrong += done.filter((q) => !q.right && q.ms <= mid).length;
    wrongToRight += done.filter((q) => q.changes > 0 && q.firstRight === false && q.right).length;
    rightToWrong += done.filter((q) => q.changes > 0 && q.firstRight === true && !q.right).length;
    blanks += qs.length - done.length;
    msSum += done.reduce((n, q) => n + q.ms, 0);
  }

  return {
    others: await otherTests(candidateId),
    summary: {
      goes: goes.length,
      tests: tests.size,
      thisWeek: goes.filter((g) => g.finishedAt && g.finishedAt.getTime() >= weekAgo).length,
      averagePercent: avg(goes.map(pct)),
      bestPercent: goes.length ? Math.max(...goes.map(pct)) : null,
      // The first `trendWindow` goes against the latest as many.
      trendWindow: window,
      firstPercent: window ? avg(firstFew) : null,
      latestPercent: window ? avg(lastFew) : null,
      practisedMs: traces.reduce((n, t) => n + t.totalMs, 0),
      startingPercent: starting ? percent(starting.score ?? 0, starting.total ?? 0) : null,
    },
    timeline: goes.map((g) => ({
      testId: g.test.id,
      title: g.test.title,
      number: g.number,
      percent: pct(g),
      totalMs: traceOf.get(g.id)?.totalMs ?? null,
      finishedAt: g.finishedAt,
    })),
    sections,
    tests: [...tests.values()]
      .map((t) => ({
        id: t.id,
        title: t.title,
        stream: t.stream,
        goes: t.percents.length,
        first: t.percents[0]!,
        best: Math.max(...t.percents),
        last: t.percents[t.percents.length - 1]!,
        lastAt: t.lastAt,
      }))
      .sort((a, b) => (b.lastAt?.getTime() ?? 0) - (a.lastAt?.getTime() ?? 0)),
    habits: {
      traced: traces.length,
      msPerQuestion: answered ? Math.round(msSum / answered) : null,
      quickWrongShare: answered ? Math.round((100 * quickWrong) / answered) : null,
      wrongToRight,
      rightToWrong,
      blanksPerGo: traces.length ? Math.round((10 * blanks) / traces.length) / 10 : null,
      timeouts: traces.filter((t) => t.endedBy === 'TIMEOUT').length,
      awayGoes: traces.filter((t) => t.awayCount > 0).length,
    },
  };
}

/**
 * One mock test, every go a student has had at it: the score go by go, each
 * section's first, best and latest, the questions they keep missing, their
 * habits on this test, and - once enough students have taken it - how others
 * do, as an average only. Theirs alone.
 */
export async function myTestProgress(candidateId: string, testId: string) {
  await requireLiveMock(candidateId, testId);
  const goes = await prisma.baselineAttempt.findMany({
    where: { candidateId, testId, status: 'COMPLETED' },
    orderBy: { number: 'asc' },
  });
  const questions = await prisma.baselineQuestion.findMany({ where: { testId }, orderBy: orderQuestions });
  const traces = await prisma.testTrace.findMany({ where: { kind: 'MOCK', candidateId, attemptId: { in: goes.map((g) => g.id) } } });
  const traceOf = new Map(traces.map((t) => [t.attemptId, t]));
  const pct = (g: { score: number | null; total: number | null }) => percent(g.score ?? 0, g.total ?? 0) ?? 0;

  // Sections: their share right on each go, in order.
  const names: string[] = [];
  for (const q of questions) if (!names.includes(sectionName(q.section))) names.push(sectionName(q.section));
  const sections = names.map((name) => {
    const series = goes.map((g) => {
      const tally = Object.entries((g.sections ?? {}) as SectionTally).find(([k]) => sectionName(k) === name)?.[1];
      return tally ? (percent(tally.correct, tally.total) ?? 0) : null;
    });
    const got = series.filter((x): x is number => x !== null);
    let ms = 0;
    let n = 0;
    for (const t of traces) for (const q of questionsOf(t)) if (q.section === name && q.answered) (ms += q.ms), n++;
    return {
      section: name,
      first: got[0] ?? null,
      best: got.length ? Math.max(...got) : null,
      latest: got[got.length - 1] ?? null,
      msPerQuestion: n ? Math.round(ms / n) : null,
    };
  });

  // Each question across their goes: how often right, and whether they keep missing it.
  const perQuestion = questions.map((q, i) => {
    const marks = goes.map((g) => {
      const given = readGiven(q, ((g.answers ?? {}) as Record<string, unknown>)[q.id]);
      return { answered: given !== undefined, right: isRight(q, given) };
    });
    const times = traces.map((t) => questionsOf(t).find((x) => x.id === q.id)).filter((x) => x && x.answered).map((x) => x!.ms);
    const right = marks.filter((m) => m.right).length;
    const last = marks[marks.length - 1];
    const lastTwo = marks.slice(-2);
    return {
      id: q.id,
      n: i + 1,
      section: sectionName(q.section),
      kind: kindOf(q),
      stem: q.stem,
      right,
      goes: marks.length,
      latestRight: last ? last.right : null,
      // Wrong on each of the last two goes: worth going back to.
      keepsMissing: lastTwo.length === 2 && lastTwo.every((m) => !m.right),
      // Got it right only lately.
      nowRight: marks.length >= 2 && Boolean(last?.right) && !marks[0]!.right,
      averageMs: times.length ? Math.round(times.reduce((a, b) => a + b, 0) / times.length) : null,
    };
  });

  // Others, as an average of each student's best - shown only once enough have taken it.
  const everyone = await prisma.baselineAttempt.findMany({
    where: { testId, status: 'COMPLETED', candidateId: { not: candidateId } },
    select: { candidateId: true, score: true, total: true },
  });
  const bestOf = new Map<string, number>();
  for (const a of everyone) bestOf.set(a.candidateId, Math.max(bestOf.get(a.candidateId) ?? 0, pct(a)));
  const others = [...bestOf.values()];
  const mine = goes.length ? Math.max(...goes.map(pct)) : null;

  return {
    goes: goes.map((g) => {
      const t = traceOf.get(g.id);
      return {
        number: g.number,
        percent: pct(g),
        score: g.score ?? 0,
        total: g.total ?? 0,
        totalMs: t?.totalMs ?? null,
        endedBy: t?.endedBy ?? null,
        finishedAt: g.finishedAt,
      };
    }),
    sections,
    questions: perQuestion,
    others:
      others.length >= 5
        ? {
            students: others.length,
            averageBest: Math.round(others.reduce((a, b) => a + b, 0) / others.length),
            // Share of other students whose best is below this student's best.
            beaten: mine === null ? null : Math.round((100 * others.filter((o) => o < mine).length) / others.length),
          }
        : null,
  };
}

/**
 * Every other kind of test, summed up for the overall page: Learn checks and
 * the quick checks inside simulations - each try counted, each with its score.
 */
export async function otherTests(candidateId: string) {
  const learn = await prisma.testTrace.findMany({ where: { kind: 'LEARN', candidateId }, select: { score: true, total: true, testId: true } });
  const learnLatest = await prisma.learnProgress.findMany({
    where: { candidateId, total: { gt: 0 } },
    select: { score: true, total: true, bestScore: true, tries: true },
  });
  const sim = await prisma.workSimulationCheckAttempt.findMany({
    where: { run: { candidateId } },
    select: { score: true, total: true, taskId: true, pageId: true },
  });
  const share = (xs: { score: number | null; total: number | null }[]) => {
    const t = xs.reduce((n, x) => n + (x.total ?? 0), 0);
    return t ? percent(xs.reduce((n, x) => n + (x.score ?? 0), 0), t) : null;
  };
  return {
    learn: {
      checks: learnLatest.length,
      tries: learnLatest.reduce((n, p) => n + p.tries, 0),
      latestPercent: share(learnLatest),
      bestPercent: share(learnLatest.map((p) => ({ score: p.bestScore, total: p.total }))),
      timedTries: learn.length,
    },
    simulations: {
      checks: new Set(sim.map((s) => `${s.taskId}:${s.pageId}`)).size,
      tries: sim.length,
      percent: share(sim),
    },
  };
}
