import { ApplicationStatus as S } from '@prisma/client';
import ExcelJS from 'exceljs';
import { prisma } from '../../lib/prisma.js';
import { isUniversityUnit, UNIT_SELECT } from '../../lib/universityUnit.js';

/**
 * How a company's hiring is going, from its own applications only: how many
 * get through each stage, how long people wait for an answer, how offers are
 * received, and where the applicants come from. Counts and times, never a
 * score of anybody.
 */

const DAY = 86_400_000;
const WEEKS = 12;

/** How far an application got, whatever happened after. */
const RANK: Partial<Record<S, number>> = {
  [S.SHORTLISTED]: 1,
  [S.WAITLISTED]: 1,
  [S.IN_ROUND]: 2,
  [S.OFFERED]: 3,
  [S.ACCEPTED]: 4,
  [S.HIRED]: 5,
};
/** The first answer a student gets: anything that is not "opened". */
const ANSWERS: S[] = [S.SHORTLISTED, S.WAITLISTED, S.IN_ROUND, S.OFFERED, S.REJECTED];

export const STAGES = ['Applied', 'Shortlisted', 'Interviewed', 'Offered', 'Accepted', 'Hired'] as const;

const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  const v = s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
  return Math.round(v * 10) / 10;
};
const pct = (part: number, whole: number) => (whole ? Math.round((part / whole) * 100) : null);
const days = (from: Date, to: Date) => Math.max(0, (to.getTime() - from.getTime()) / DAY);

export interface ReportQuery {
  /** Applications made in the last this-many days; none for all time. */
  sinceDays?: number;
  jobId?: string;
}

export async function hiringReport(companyId: string, q: ReportQuery = {}) {
  const now = new Date();
  const since = q.sinceDays ? new Date(now.getTime() - q.sinceDays * DAY) : null;

  const apps = await prisma.application.findMany({
    where: {
      job: { companyId, ...(q.jobId ? { id: q.jobId } : {}) },
      ...(since ? { appliedAt: { gte: since } } : {}),
    },
    select: {
      status: true,
      appliedAt: true,
      job: { select: { id: true, title: true } },
      candidate: { select: { college: { select: { name: true, ...UNIT_SELECT } } } },
      events: { select: { toStatus: true, createdAt: true }, orderBy: { createdAt: 'asc' } },
    },
  });

  const jobs = await prisma.job.findMany({
    where: { companyId, status: { not: 'DRAFT' } },
    select: { id: true, title: true },
    orderBy: { createdAt: 'desc' },
  });

  type Row = {
    reach: number;
    status: S;
    appliedAt: Date;
    jobId: string;
    jobTitle: string;
    college: string;
    unit: boolean;
    firstAnswer: number | null;
    toOffer: number | null;
    toHire: number | null;
    offeredAt: Date | null;
  };

  const rows: Row[] = apps.map((a) => {
    const reach = Math.max(RANK[a.status] ?? 0, ...a.events.map((e) => RANK[e.toStatus] ?? 0));
    const answer = a.events.find((e) => ANSWERS.includes(e.toStatus));
    const offered = a.events.find((e) => e.toStatus === S.OFFERED);
    const accepted = a.events.find((e) => e.toStatus === S.ACCEPTED);
    return {
      reach,
      status: a.status,
      appliedAt: a.appliedAt,
      jobId: a.job.id,
      jobTitle: a.job.title,
      college: a.candidate.college?.name ?? 'College not given',
      unit: isUniversityUnit(a.candidate.college),
      firstAnswer: answer ? days(a.appliedAt, answer.createdAt) : null,
      toOffer: offered ? days(a.appliedAt, offered.createdAt) : null,
      toHire: accepted ? days(a.appliedAt, accepted.createdAt) : null,
      offeredAt: offered?.createdAt ?? null,
    };
  });

  /** Applied, then how many reached each stage after it. */
  const funnel = (rs: Row[]) => [rs.length, ...[1, 2, 3, 4, 5].map((k) => rs.filter((r) => r.reach >= k).length)];

  const offered = rows.filter((r) => r.reach >= 3);
  const accepted = offered.filter((r) => r.reach >= 4).length;
  const declined = offered.filter((r) => r.reach === 3 && r.status === S.DECLINED).length;
  const waitingOffer = offered.filter((r) => r.status === S.OFFERED).length;
  const waiting = rows.filter((r) => r.status === S.APPLIED || r.status === S.UNDER_REVIEW);
  const oldest = waiting.reduce<Date | null>((m, r) => (!m || r.appliedAt < m ? r.appliedAt : m), null);

  // The last twelve weeks, oldest first, Monday to Sunday.
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7));
  const weeks = Array.from({ length: WEEKS }, (_, i) => {
    const start = new Date(monday.getTime() - (WEEKS - 1 - i) * 7 * DAY);
    const end = new Date(start.getTime() + 7 * DAY);
    const inWeek = (d: Date | null) => !!d && d >= start && d < end;
    return {
      start: start.toISOString().slice(0, 10),
      applied: rows.filter((r) => inWeek(r.appliedAt)).length,
      offered: rows.filter((r) => inWeek(r.offeredAt)).length,
    };
  });

  const groupBy = (key: (r: Row) => string) => {
    const m = new Map<string, Row[]>();
    for (const r of rows) m.set(key(r), [...(m.get(key(r)) ?? []), r]);
    return m;
  };

  const byCollege = [...groupBy((r) => r.college)].map(([name, rs]) => {
    const [applied, shortlisted, interviewed, offeredN, acceptedN, hired] = funnel(rs);
    return { name, unit: rs[0]!.unit, applied, shortlisted, interviewed, offered: offeredN, accepted: acceptedN, hired, shortlistRate: pct(shortlisted!, applied!) };
  });
  byCollege.sort((a, b) => b.applied! - a.applied! || a.name.localeCompare(b.name));

  const byJob = [...groupBy((r) => r.jobId)].map(([id, rs]) => {
    const [applied, shortlisted, interviewed, offeredN, acceptedN, hired] = funnel(rs);
    return {
      id,
      title: rs[0]!.jobTitle,
      applied,
      shortlisted,
      interviewed,
      offered: offeredN,
      accepted: acceptedN,
      hired,
      waiting: rs.filter((r) => r.status === S.APPLIED || r.status === S.UNDER_REVIEW).length,
      daysToAnswer: median(rs.flatMap((r) => (r.firstAnswer === null ? [] : [r.firstAnswer]))),
    };
  });
  byJob.sort((a, b) => b.applied! - a.applied!);

  return {
    period: { sinceDays: q.sinceDays ?? null, jobId: q.jobId ?? null },
    jobs,
    funnel: STAGES.map((label, i) => ({ label, count: funnel(rows)[i]! })),
    offers: { made: offered.length, accepted, declined, waiting: waitingOffer, acceptance: pct(accepted, accepted + declined) },
    times: {
      toFirstAnswer: median(rows.flatMap((r) => (r.firstAnswer === null ? [] : [r.firstAnswer]))),
      toOffer: median(rows.flatMap((r) => (r.toOffer === null ? [] : [r.toOffer]))),
      toHire: median(rows.flatMap((r) => (r.toHire === null ? [] : [r.toHire]))),
    },
    waiting: { count: waiting.length, oldestDays: oldest ? Math.floor(days(oldest, now)) : null },
    weeks,
    byCollege,
    byJob,
  };
}

export type HiringReport = Awaited<ReturnType<typeof hiringReport>>;

/** The same report as a workbook: a summary, then by job and by college. */
export async function reportWorkbook(r: HiringReport, companyName: string) {
  const wb = new ExcelJS.Workbook();
  const bold = (sheet: ExcelJS.Worksheet) => (sheet.getRow(1).font = { bold: true });
  const fmt = (v: number | null, unit = '') => (v === null ? '' : `${v}${unit}`);

  const sum = wb.addWorksheet('Summary');
  sum.columns = [
    { header: 'Hiring report', key: 'k', width: 34 },
    { header: companyName, key: 'v', width: 22 },
  ];
  bold(sum);
  const period = r.period.sinceDays ? `Applications in the last ${r.period.sinceDays} days` : 'All applications';
  const job = r.period.jobId ? (r.jobs.find((j) => j.id === r.period.jobId)?.title ?? 'One job') : 'Every job';
  sum.addRows([
    { k: 'Covers', v: `${period}, ${job.toLowerCase() === 'every job' ? 'every job' : job}` },
    { k: 'Made on', v: new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) },
    {},
    ...r.funnel.map((f) => ({ k: f.label, v: f.count })),
    {},
    { k: 'Offers made', v: r.offers.made },
    { k: 'Offers accepted', v: r.offers.accepted },
    { k: 'Offers declined', v: r.offers.declined },
    { k: 'Offers waiting for an answer', v: r.offers.waiting },
    { k: 'Offer acceptance', v: fmt(r.offers.acceptance, '%') },
    {},
    { k: 'Typical days to a first answer', v: fmt(r.times.toFirstAnswer) },
    { k: 'Typical days to an offer', v: fmt(r.times.toOffer) },
    { k: 'Typical days to an accepted offer', v: fmt(r.times.toHire) },
    { k: 'Waiting for an answer now', v: r.waiting.count },
  ]);

  const jobs = wb.addWorksheet('By job', { views: [{ state: 'frozen', ySplit: 1 }] });
  jobs.columns = [
    { header: 'Job', key: 'title', width: 34 },
    ...['Applied', 'Shortlisted', 'Interviewed', 'Offered', 'Accepted', 'Hired', 'Waiting'].map((h) => ({ header: h, key: h.toLowerCase(), width: 12 })),
    { header: 'Typical days to answer', key: 'days', width: 22 },
  ];
  bold(jobs);
  for (const j of r.byJob) jobs.addRow({ ...j, days: j.daysToAnswer ?? '' });

  const cols = wb.addWorksheet('By college', { views: [{ state: 'frozen', ySplit: 1 }] });
  cols.columns = [
    { header: 'College or department', key: 'name', width: 40 },
    { header: 'Kind', key: 'kind', width: 22 },
    ...['Applied', 'Shortlisted', 'Interviewed', 'Offered', 'Accepted', 'Hired'].map((h) => ({ header: h, key: h.toLowerCase(), width: 12 })),
    { header: 'Shortlisted %', key: 'rate', width: 14 },
  ];
  bold(cols);
  for (const c of r.byCollege) cols.addRow({ ...c, kind: c.unit ? 'University department' : 'Affiliated college', rate: c.shortlistRate ?? '' });

  const weeks = wb.addWorksheet('By week');
  weeks.columns = [
    { header: 'Week starting', key: 'start', width: 16 },
    { header: 'Applied', key: 'applied', width: 12 },
    { header: 'Offers made', key: 'offered', width: 12 },
  ];
  bold(weeks);
  weeks.addRows(r.weeks);

  return Buffer.from(await wb.xlsx.writeBuffer());
}
