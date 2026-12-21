import { READINESS_PURPOSE, grantedAmong } from '../consent/consent.service.js';
import { prisma } from '../../lib/prisma.js';
import { practisedDaysMany } from '../candidates/streak.js';
import { loadEvidenceMany, measureAreas, overall } from '../practice/measured.js';
import { NEARLY_AT } from './mis.service.js';

/**
 * Engagement against performance, for a college: how much its students
 * practise beside how ready they are, so the placement cell can see who is
 * working hard without getting there (help with how), and who is quiet and
 * behind (a nudge).
 *
 * Engagement is days practised in the last 30, from the same records as a
 * student's private streak; performance is measured readiness. A student's
 * own days are never shown: only which group they fall in, and that only for
 * students who chose to share their readiness. Everyone else is a count.
 */

export const WINDOW_DAYS = 30;
/** Practised on at least this many of the last 30 days: about once a week. */
export const ACTIVE_DAYS = 4;

export type EngagementGroup = 'ACTIVE_ON_TRACK' | 'ACTIVE_STRUGGLING' | 'ACTIVE_NEW' | 'QUIET_ON_TRACK' | 'QUIET_BEHIND';
export const GROUPS: EngagementGroup[] = ['ACTIVE_STRUGGLING', 'QUIET_BEHIND', 'ACTIVE_NEW', 'QUIET_ON_TRACK', 'ACTIVE_ON_TRACK'];

/** Pure: which group a student is in. */
export function groupOf(days: number, readiness: number | null): EngagementGroup {
  const active = days >= ACTIVE_DAYS;
  if (active) return readiness === null ? 'ACTIVE_NEW' : readiness >= NEARLY_AT ? 'ACTIVE_ON_TRACK' : 'ACTIVE_STRUGGLING';
  return readiness !== null && readiness >= NEARLY_AT ? 'QUIET_ON_TRACK' : 'QUIET_BEHIND';
}

const avg = (xs: number[]) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null);
const emptyCounts = () => Object.fromEntries(GROUPS.map((g) => [g, 0])) as Record<EngagementGroup, number>;

interface Row {
  candidateId: string;
  days: number;
  readiness: number | null;
  group: EngagementGroup;
}

function summary(rows: Row[]) {
  const counts = emptyCounts();
  for (const r of rows) counts[r.group]++;
  const active = rows.filter((r) => r.days >= ACTIVE_DAYS);
  const quiet = rows.filter((r) => r.days < ACTIVE_DAYS);
  const ready = (rs: Row[]) => avg(rs.map((r) => r.readiness).filter((x): x is number => x !== null));
  return {
    students: rows.length,
    active: active.length,
    activePct: rows.length ? Math.round((active.length / rows.length) * 100) : null,
    medianDays: (() => {
      const s = rows.map((r) => r.days).sort((a, b) => a - b);
      return s.length ? s[Math.floor(s.length / 2)]! : null;
    })(),
    readinessActive: ready(active),
    readinessQuiet: ready(quiet),
    counts,
  };
}

export async function engagementReport(collegeId: string, now = new Date()) {
  const batches = await prisma.batch.findMany({
    where: { collegeId },
    select: { id: true, name: true, graduationYear: true, memberships: { select: { candidateId: true } } },
    orderBy: [{ graduationYear: 'asc' }, { name: 'asc' }],
  });
  const ids = [...new Set(batches.flatMap((b) => b.memberships.map((m) => m.candidateId)))];
  const since = new Date(now.getTime() - WINDOW_DAYS * 86_400_000);
  const [days, evidence, sharing, people] = await Promise.all([
    practisedDaysMany(ids, since),
    loadEvidenceMany(ids),
    grantedAmong(ids, READINESS_PURPOSE),
    prisma.candidate.findMany({ where: { id: { in: ids } }, select: { id: true, user: { select: { fullName: true } } } }),
  ]);
  const rows = new Map<string, Row>();
  for (const id of ids) {
    const e = evidence.get(id);
    const readiness = e ? overall(measureAreas(e)) : null;
    const d = days.get(id)?.size ?? 0;
    rows.set(id, { candidateId: id, days: d, readiness, group: groupOf(d, readiness) });
  }
  const name = new Map(people.map((p) => [p.id, p.user.fullName]));
  const of = (cids: string[]) => [...new Set(cids)].map((id) => rows.get(id)!);

  // Named only where the student shares readiness, and only for the groups worth acting on.
  const named: Partial<Record<EngagementGroup, { candidateId: string; name: string; readiness: number | null }[]>> = {};
  for (const g of ['ACTIVE_STRUGGLING', 'QUIET_BEHIND'] as const) {
    named[g] = [...rows.values()]
      .filter((r) => r.group === g && sharing.has(r.candidateId))
      .sort((a, b) => (a.readiness ?? -1) - (b.readiness ?? -1))
      .map((r) => ({ candidateId: r.candidateId, name: name.get(r.candidateId) ?? 'Student', readiness: r.readiness }));
  }

  return {
    windowDays: WINDOW_DAYS,
    activeDays: ACTIVE_DAYS,
    onTrackAt: NEARLY_AT,
    total: summary(of(ids)),
    batches: batches.map((b) => ({ id: b.id, name: b.name, graduationYear: b.graduationYear, ...summary(of(b.memberships.map((m) => m.candidateId))) })),
    named,
    sharing: sharing.size,
  };
}
