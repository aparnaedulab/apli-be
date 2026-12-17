import { prisma } from '../../lib/prisma.js';
import { questionReport, type QuestionGo } from '../analysis/analysis.js';
import { proctorSummary, questionsOf, type ProctorSummary } from '../analysis/trace.js';
import type { Prisma } from '@prisma/client';
import { isRight, kindOf, percent, readGiven, sectionName, solutionOf } from './baseline.score.js';
import { orderQuestions, requireTest, type Author } from './baseline.service.js';

/**
 * How a test is going, for the people who run it: who finished, gave up or
 * ran out of time; where the time goes; how each question does across every
 * go; and each college of the institution side by side.
 *
 * No student is named here - that is the results list's job, for those who
 * can publish. Times come only from goes whose screen noted them.
 */
export async function testReport(who: Author, id: string) {
  const test = await requireTest(who, id);
  const questions = await prisma.baselineQuestion.findMany({ where: { testId: id }, orderBy: orderQuestions });
  const attempts = await prisma.baselineAttempt.findMany({
    where: { testId: id },
    orderBy: { createdAt: 'desc' },
    take: 5000,
    include: { candidate: { select: { college: { select: { name: true } } } } },
  });
  const done = attempts.filter((a) => a.status === 'COMPLETED');
  const traces = await prisma.testTrace.findMany({
    where: { kind: test.kind, testId: id },
    select: { attemptId: true, questions: true, totalMs: true, awayCount: true, endedBy: true, proctor: true, overtimeSec: true },
  });
  const traceOf = new Map(traces.map((t) => [t.attemptId, t]));

  // A go left open well past its clock was given up.
  const graceMs = (test.minutes + 10) * 60_000;
  const open = attempts.filter((a) => a.status === 'STARTED');
  const abandoned = open.filter((a) => a.startedAt && Date.now() - a.startedAt.getTime() > graceMs).length;

  const percents = done.map((a) => percent(a.score ?? 0, a.total ?? 0) ?? 0).sort((a, b) => a - b);
  const tracedDone = done.map((a) => traceOf.get(a.id)).filter((t): t is NonNullable<typeof t> => Boolean(t));
  const avg = (xs: number[]) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null);

  const summary = {
    finished: done.length,
    students: new Set(done.map((a) => a.candidateId)).size,
    inProgress: open.length - abandoned,
    abandoned,
    averagePercent: avg(percents),
    medianPercent: percents.length ? percents[Math.floor((percents.length - 1) / 2)]! : null,
    timed: tracedDone.length,
    averageMs: avg(tracedDone.map((t) => t.totalMs)),
    timedOutShare: tracedDone.length ? Math.round((100 * tracedDone.filter((t) => t.endedBy === 'TIMEOUT').length) / tracedDone.length) : null,
    leftPageShare: tracedDone.length ? Math.round((100 * tracedDone.filter((t) => t.awayCount > 0).length) / tracedDone.length) : null,
    // Proctoring, as counts only: which student is not shown here.
    proctoring: proctoringTotals(tracedDone),
  };

  const perQuestion = questions.map((q, i) => {
    const kind = kindOf(q);
    const options = Array.isArray(q.options) ? (q.options as string[]) : [];
    const goes: QuestionGo[] = done.map((a) => {
      const given = readGiven(q, ((a.answers ?? {}) as Record<string, unknown>)[q.id]);
      const t = traceOf.get(a.id);
      const tq = t ? questionsOf(t).find((x) => x.id === q.id) : undefined;
      return {
        answered: given !== undefined,
        right: isRight(q, given),
        chosen: kind === 'one' && typeof given === 'number' ? [given] : kind === 'many' && Array.isArray(given) ? given : [],
        ms: tq ? tq.ms : null,
        changes: tq ? tq.changes : null,
        goShare: (a.score ?? 0) / (a.total || 1),
      };
    });
    const rightOptions = kind === 'one' ? [q.answerIndex] : kind === 'many' ? (solutionOf(q) as number[]) : [];
    return {
      id: q.id,
      n: i + 1,
      section: sectionName(q.section),
      kind,
      stem: q.stem,
      ...questionReport(goes, kind === 'one' || kind === 'many' ? options : [], rightOptions),
    };
  });

  const colleges = new Map<string, { goes: number; students: Set<string>; percents: number[] }>();
  for (const a of done) {
    const name = a.candidate.college?.name ?? 'Signed up on their own';
    const c = colleges.get(name) ?? { goes: 0, students: new Set<string>(), percents: [] };
    c.goes += 1;
    c.students.add(a.candidateId);
    c.percents.push(percent(a.score ?? 0, a.total ?? 0) ?? 0);
    colleges.set(name, c);
  }

  return {
    summary,
    questions: perQuestion,
    byCollege: [...colleges]
      .map(([college, c]) => ({ college, goes: c.goes, students: c.students.size, averagePercent: avg(c.percents) }))
      .sort((a, b) => b.goes - a.goes),
  };
}

/** How proctored goes of a test went, as counts: no student is named. */
function proctoringTotals(traces: { proctor: Prisma.JsonValue; awayCount: number; overtimeSec: number }[]) {
  const read = traces.map((t) => proctorSummary(t)).filter((p): p is ProctorSummary => p !== null);
  if (read.length === 0) return null;
  return {
    goes: read.length,
    forReview: read.filter((p) => p.review).length,
    leftTheTest: read.filter((p) => p.tabSwitches + p.windowLeaves + p.fullscreenExits > 0).length,
    pasted: read.filter((p) => p.pastes > 0).length,
    late: read.filter((p) => p.overtimeSec > 0).length,
    notFullScreen: read.filter((p) => !p.fullscreen).length,
  };
}
