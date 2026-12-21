import { z } from 'zod';
import {
  GrievanceLevel,
  GrievanceSide,
  GrievanceStatus,
  type GrievanceCategory,
  type Prisma,
} from '@prisma/client';
import { prisma } from '../../lib/prisma.js';
import { readPermissions } from '../roles/can.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { tenantHasModule } from '../tenants/tenant.context.js';
import { isUniversityUnit, UNIT_SELECT } from '../../lib/universityUnit.js';

/**
 * Grievance redressal.
 *
 * Students, companies and colleges raise a grievance about a posting, an
 * application, an evaluation or someone's conduct. It starts with the
 * college's placement cell - the people closest to it - and goes to the
 * university when the college does not resolve it in time, when the raiser is
 * not satisfied with the college's answer, or when the raiser sends it there
 * straight away. A college's own grievances start at the university.
 *
 * A company may instead raise one about a student (it goes to that student's
 * college), about the university (straight to its desk), or about Apli.ai
 * itself (to the platform team, whose answer is final).
 *
 * Every level has turnaround times: a reply within two days, a resolution
 * within seven at the college and fifteen at the university. Missing the
 * college's deadline escalates by itself. The university's decision is final.
 *
 * Who sees one: the person who raised it, the college it concerns, and - once
 * it is at the university - the university's grievance desk. Nobody it is
 * about is shown it: a complaint about someone's conduct is not theirs to read.
 */

export const MODULE = 'compliance.grievances';
const DAY = 24 * 60 * 60 * 1000;

/**
 * Turnaround, in days. Each institution sets its own (see rulesFor); these
 * are the defaults a new institution starts with.
 */
export const DEFAULT_RULES = { respondDays: 2, collegeDays: 7, universityDays: 15, autoCloseDays: 7 };
export type GrievanceRules = typeof DEFAULT_RULES;

export const rulesSchema = z
  .object({
    respondDays: z.number().int().min(1, 'At least one day.').max(30, 'No more than 30 days.'),
    collegeDays: z.number().int().min(1, 'At least one day.').max(60, 'No more than 60 days.'),
    universityDays: z.number().int().min(1, 'At least one day.').max(90, 'No more than 90 days.'),
    autoCloseDays: z.number().int().min(1, 'At least one day.').max(60, 'No more than 60 days.'),
  })
  .refine((r) => r.respondDays <= r.collegeDays, { message: 'The first reply must be due before the college has to resolve it.', path: ['respondDays'] });

export async function rulesFor(tenantId: string): Promise<GrievanceRules> {
  const t = await prisma.tenant.findUnique({
    where: { id: tenantId },
    select: { grievanceRespondDays: true, grievanceCollegeDays: true, grievanceUniversityDays: true, grievanceAutoCloseDays: true },
  });
  if (!t) return DEFAULT_RULES;
  return {
    respondDays: t.grievanceRespondDays,
    collegeDays: t.grievanceCollegeDays,
    universityDays: t.grievanceUniversityDays,
    autoCloseDays: t.grievanceAutoCloseDays,
  };
}

/** New turnaround applies to grievances raised or escalated from now on; deadlines already set stay. */
export async function setRules(tenantId: string, r: GrievanceRules) {
  await prisma.tenant.update({
    where: { id: tenantId },
    data: {
      grievanceRespondDays: r.respondDays,
      grievanceCollegeDays: r.collegeDays,
      grievanceUniversityDays: r.universityDays,
      grievanceAutoCloseDays: r.autoCloseDays,
    },
  });
  return rulesFor(tenantId);
}

export const CATEGORY_LABELS: Record<GrievanceCategory, string> = {
  POSTING: 'A job or internship posting',
  APPLICATION: 'An application or selection',
  EVALUATION: 'An evaluation or assessment',
  CONDUCT: 'Someone’s conduct',
  OTHER: 'Something else',
};

const OPEN_STATES: GrievanceStatus[] = [GrievanceStatus.OPEN, GrievanceStatus.IN_PROGRESS];

export function deadlines(level: GrievanceLevel, rules: GrievanceRules, from = new Date()) {
  return {
    respondBy: new Date(from.getTime() + rules.respondDays * DAY),
    resolveBy: new Date(from.getTime() + (level === GrievanceLevel.UNIVERSITY ? rules.universityDays : rules.collegeDays) * DAY),
  };
}

/* -------------------------------------------------------------------------- */
/* Keeping deadlines                                                           */
/* -------------------------------------------------------------------------- */

/**
 * Escalates what the college let run past its deadline, and closes what was
 * resolved and left alone. Run before any list is read, so what anybody sees
 * is already up to date - no grievance waits on a timer to escalate.
 */
export async function sweep(where: Prisma.GrievanceWhereInput = {}, now = new Date()) {
  const late = await prisma.grievance.findMany({
    where: { ...where, level: GrievanceLevel.COLLEGE, status: { in: OPEN_STATES }, resolveBy: { lt: now } },
    select: { id: true, raisedById: true, number: true, tenantId: true, collegeId: true },
  });
  const rulesOf = new Map<string, GrievanceRules>();
  const rules = async (tenantId: string) => {
    if (!rulesOf.has(tenantId)) rulesOf.set(tenantId, await rulesFor(tenantId));
    return rulesOf.get(tenantId)!;
  };
  for (const g of late) {
    const r = await rules(g.tenantId);
    await prisma.$transaction([
      prisma.grievance.update({
        where: { id: g.id },
        data: {
          level: GrievanceLevel.UNIVERSITY,
          status: GrievanceStatus.OPEN,
          escalatedAt: now,
          escalationReason: 'The college did not resolve it by its deadline.',
          ...deadlines(GrievanceLevel.UNIVERSITY, r, now),
        },
      }),
      prisma.grievanceMessage.create({
        data: {
          grievanceId: g.id,
          by: 'SYSTEM',
          kind: 'ESCALATED',
          body: 'Not resolved by the college by its deadline, so it went to the university.',
        },
      }),
    ]);
    await tell(g.raisedById, g.number, 'escalated to the university', 'The college did not resolve it in time.');
    await alertDesk({ ...g, level: GrievanceLevel.UNIVERSITY }, 'came up from a college', 'The college did not resolve it by its deadline. Turnaround times now run at the university.');
  }

  // Resolved and left at least a day: each closes on its own institution's clock.
  const resolved = await prisma.grievance.findMany({
    where: { ...where, status: GrievanceStatus.RESOLVED, resolvedAt: { lt: new Date(now.getTime() - DAY) } },
    select: { id: true, tenantId: true, resolvedAt: true },
  });
  for (const g of resolved) {
    const r = await rules(g.tenantId);
    if (g.resolvedAt!.getTime() > now.getTime() - r.autoCloseDays * DAY) continue;
    await prisma.$transaction([
      prisma.grievance.update({ where: { id: g.id }, data: { status: GrievanceStatus.CLOSED, closedAt: now } }),
      prisma.grievanceMessage.create({
        data: { grievanceId: g.id, by: 'SYSTEM', kind: 'CLOSED', body: `Closed: no reply ${r.autoCloseDays} days after it was resolved.` },
      }),
    ]);
  }
}

async function tell(userId: string, number: number, what: string, body: string) {
  await prisma.notification.create({
    data: {
      userId,
      type: 'grievance.update',
      title: `Your grievance ${ref(number)} was ${what}`,
      body,
      link: '/grievances',
    },
  });
}

export const ref = (n: number) => `G-${String(n).padStart(6, '0')}`;

/** Where each desk reads its grievances. */
const DESK_LINK: Record<GrievanceLevel, string> = {
  COLLEGE: '/campus/grievances',
  UNIVERSITY: '/admin/grievances',
  PLATFORM: '/platform/grievances',
};

/**
 * The people who answer grievances at a level: the college's staff who may
 * handle them, the university's, or the platform team.
 */
async function deskOf(level: GrievanceLevel, collegeId: string | null, tenantId: string): Promise<string[]> {
  const role = { select: { permissions: true, isActive: true } };
  const user = { select: { isActive: true } };
  const members =
    level === GrievanceLevel.COLLEGE
      ? collegeId
        ? await prisma.campusMember.findMany({ where: { collegeId }, select: { userId: true, role, user } })
        : []
      : await prisma.adminMember.findMany({ where: { tenantId: level === GrievanceLevel.PLATFORM ? null : tenantId }, select: { userId: true, role, user } });
  return members
    .filter((m) => m.user.isActive && (level === GrievanceLevel.PLATFORM || readPermissions(m.role).includes('grievance:handle')))
    .map((m) => m.userId);
}

/**
 * Rings the bell at the desk a grievance is with. Never for the person who
 * raised it or the one acting - and never with what it says: the subject is
 * for the desk's own page, where who may read it is checked.
 */
async function alertDesk(
  g: { level: GrievanceLevel; collegeId: string | null; tenantId: string; number: number; raisedById: string },
  title: string,
  body: string,
  except: string | null = null,
) {
  const ids = (await deskOf(g.level, g.collegeId, g.tenantId)).filter((id) => id !== g.raisedById && id !== except);
  if (ids.length === 0) return;
  await prisma.notification.createMany({
    data: ids.map((userId) => ({ userId, type: 'grievance.desk', title: `${ref(g.number)}: ${title}`, body, link: DESK_LINK[g.level] })),
  });
}

/* -------------------------------------------------------------------------- */
/* Shapes                                                                      */
/* -------------------------------------------------------------------------- */

const INCLUDE = {
  raisedBy: { select: { id: true, fullName: true, email: true } },
  college: { select: { id: true, name: true, code: true } },
  messages: { orderBy: { createdAt: 'asc' }, include: { author: { select: { fullName: true } } } },
} satisfies Prisma.GrievanceInclude;

type Loaded = Prisma.GrievanceGetPayload<{ include: typeof INCLUDE }>;
type Viewer = 'raiser' | 'college' | 'university' | 'platform';

export const ABOUT = ['COLLEGE', 'STUDENT', 'UNIVERSITY', 'PLATFORM'] as const;
export type About = (typeof ABOUT)[number];

function present(g: Loaded, viewer: Viewer, now = Date.now()) {
  const open = OPEN_STATES.includes(g.status);
  return {
    id: g.id,
    ref: ref(g.number),
    side: g.side,
    category: g.category,
    categoryLabel: CATEGORY_LABELS[g.category],
    subject: g.subject,
    description: g.description,
    reference: g.reference,
    level: g.level,
    status: g.status,
    about: g.about as About,
    college: g.college ? { id: g.college.id, name: g.college.name, code: g.college.code } : null,
    // The raiser knows who they are; the handlers need to.
    raisedBy: viewer === 'raiser' ? null : { name: g.raisedBy.fullName, email: g.raisedBy.email },
    respondBy: g.respondBy,
    resolveBy: g.resolveBy,
    acknowledgedAt: g.acknowledgedAt,
    escalatedAt: g.escalatedAt,
    escalationReason: g.escalationReason,
    resolvedAt: g.resolvedAt,
    resolution: g.resolution,
    closedAt: g.closedAt,
    createdAt: g.createdAt,
    late: {
      reply: open && !g.acknowledgedAt && g.respondBy.getTime() < now,
      resolve: open && g.resolveBy.getTime() < now,
    },
    /** What the person looking may do now. */
    can: actionsFor(g, viewer, now),
    messages: g.messages.map((m) => ({
      id: m.id,
      by: m.by,
      kind: m.kind,
      body: m.body,
      at: m.createdAt,
      // Handlers see which colleague wrote; the raiser sees the office.
      author: viewer === 'raiser' && m.by !== 'RAISER' ? null : m.author?.fullName ?? null,
    })),
  };
}

export type GrievanceView = ReturnType<typeof present>;

function actionsFor(g: Pick<Loaded, 'status' | 'level' | 'acknowledgedAt' | 'respondBy'>, viewer: Viewer, now = Date.now()) {
  const open = OPEN_STATES.includes(g.status);
  const unanswered = open && !g.acknowledgedAt && g.respondBy.getTime() < now;
  const handling =
    (viewer === 'college' && g.level === 'COLLEGE') ||
    (viewer === 'university' && g.level === 'UNIVERSITY') ||
    (viewer === 'platform' && g.level === 'PLATFORM');
  return {
    reply: g.status !== 'CLOSED' && (viewer === 'raiser' || handling),
    acknowledge: handling && g.status === 'OPEN',
    resolve: handling && open,
    /** The college handing it up; or the raiser, unhappy with the college's answer or left without a reply past the deadline. */
    escalate:
      g.level === 'COLLEGE' &&
      ((viewer === 'college' && open) || (viewer === 'raiser' && (g.status === 'RESOLVED' || unanswered))),
    accept: viewer === 'raiser' && g.status === 'RESOLVED',
    withdraw: viewer === 'raiser' && g.status !== 'CLOSED',
  };
}

/* -------------------------------------------------------------------------- */
/* Raising one                                                                 */
/* -------------------------------------------------------------------------- */

export interface RaiseInput {
  category: GrievanceCategory;
  subject: string;
  description: string;
  reference?: string;
  /** Skip the college and go straight to the university. */
  direct?: boolean;
  /** A company says which college it concerns. */
  collegeId?: string;
  /** Who it is about. A student, the university and Apli.ai are a company's choices; the default is a college. */
  about?: About;
  /** The student it is about, when `about` is STUDENT. */
  candidateId?: string;
}

export type Raiser =
  | { side: 'STUDENT'; userId: string; candidateId: string }
  | { side: 'COMPANY'; userId: string; companyId: string }
  | { side: 'COLLEGE'; userId: string; collegeId: string };

/** Where a grievance goes: the college that handles it, if any, its institution, and the level it starts at. */
async function placeFor(raiser: Raiser, input: RaiseInput) {
  const about: About = raiser.side === 'COMPANY' ? input.about ?? 'COLLEGE' : input.about === 'PLATFORM' ? 'PLATFORM' : 'COLLEGE';
  let reference = input.reference || null;
  let collegeId: string | null = null;

  if (raiser.side === 'STUDENT') {
    const c = await prisma.candidate.findUniqueOrThrow({ where: { id: raiser.candidateId }, select: { collegeId: true } });
    collegeId = c.collegeId;
    if (!collegeId) throw conflict('Your account is not linked to a college, so there is nobody to send a grievance to.');
  } else if (raiser.side === 'COLLEGE') {
    collegeId = raiser.collegeId;
  } else if (about === 'COLLEGE') {
    collegeId = input.collegeId ?? null;
    if (!collegeId) throw badRequest('Choose the college this is about.', { field: 'collegeId' });
  } else if (about === 'STUDENT') {
    // Only a student the company already deals with, and their own college handles it.
    const s = (await studentsFor(raiser.companyId)).find((x) => x.id === input.candidateId);
    if (!s) throw badRequest('Choose one of the students who applied to you or showed you their work.', { field: 'candidateId' });
    reference = `About ${s.name}${reference ? ` · ${reference}` : ''}`;
    if (!s.collegeId) {
      // No college to handle it: the university they are enrolled with, else Apli.ai.
      if (s.tenantId) return { about, collegeId: null, tenantId: s.tenantId, reference, level: GrievanceLevel.UNIVERSITY };
      return { about, collegeId: null, tenantId: await companyTenant(raiser.companyId), reference, level: GrievanceLevel.PLATFORM };
    }
    collegeId = s.collegeId;
  }

  // Apli.ai's own grievances and a company's about the university have no college to handle them.
  const own = about === 'PLATFORM' || (raiser.side === 'COMPANY' && about === 'UNIVERSITY');
  if (own) {
    const tenantId = raiser.side === 'COMPANY' ? await companyTenant(raiser.companyId) : (await prisma.college.findUniqueOrThrow({ where: { id: collegeId! }, select: { tenantId: true } })).tenantId;
    if (about === 'UNIVERSITY' && !(await tenantHasModule(tenantId, MODULE))) throw forbidden('This university has not switched grievance redressal on.');
    return { about, collegeId: null, tenantId, reference, level: about === 'PLATFORM' ? GrievanceLevel.PLATFORM : GrievanceLevel.UNIVERSITY };
  }

  const college = await prisma.college.findUnique({ where: { id: collegeId! }, select: { id: true, tenantId: true } });
  if (!college) throw badRequest('That college is not on Apli.', { field: 'collegeId' });
  if (!(await tenantHasModule(college.tenantId, MODULE))) {
    throw forbidden('This institution has not switched grievance redressal on.');
  }
  // A college's own grievance has nobody above it but the university.
  const up = raiser.side === 'COLLEGE' || Boolean(input.direct);
  return { about, collegeId: college.id, tenantId: college.tenantId, reference, level: up ? GrievanceLevel.UNIVERSITY : GrievanceLevel.COLLEGE };
}

export async function raise(raiser: Raiser, input: RaiseInput) {
  const place = await placeFor(raiser, input);
  const now = new Date();
  const up = place.level !== GrievanceLevel.COLLEGE;
  const why =
    place.about === 'PLATFORM'
      ? 'About Apli.ai: sent to the platform team.'
      : place.collegeId === null
        ? 'About the university: sent to its grievance desk.'
        : raiser.side === 'COLLEGE'
          ? 'Raised by the college.'
          : 'Sent straight to the university by the person who raised it.';

  const g = await prisma.grievance.create({
    data: {
      raisedById: raiser.userId,
      side: raiser.side as GrievanceSide,
      collegeId: place.collegeId,
      tenantId: place.tenantId,
      companyId: raiser.side === 'COMPANY' ? raiser.companyId : null,
      about: place.about,
      category: input.category,
      subject: input.subject,
      description: input.description,
      reference: place.reference,
      level: place.level,
      escalatedAt: up ? now : null,
      escalationReason: up ? why : null,
      ...deadlines(place.level, place.about === 'PLATFORM' ? DEFAULT_RULES : await rulesFor(place.tenantId), now),
      messages: { create: { authorId: raiser.userId, by: 'RAISER', kind: 'RAISED', body: null } },
    },
  });
  await alertDesk(g, 'a new grievance', `${up ? why : 'Raised with your college.'} A first reply is due within the turnaround time.`);
  return g.id;
}

/* -------------------------------------------------------------------------- */
/* Reading                                                                     */
/* -------------------------------------------------------------------------- */

export interface Filter {
  /** 'open' = OPEN or IN_PROGRESS; 'late' = open and past a deadline. */
  state?: 'open' | 'late' | 'resolved' | 'closed' | 'all';
  /** For the college: grievances still with it, or the ones that went up. */
  level?: GrievanceLevel;
}

function filterWhere(f: Filter, now: Date): Prisma.GrievanceWhereInput {
  const where: Prisma.GrievanceWhereInput = {};
  if (f.level) where.level = f.level;
  if (f.state === 'open') where.status = { in: OPEN_STATES };
  if (f.state === 'resolved') where.status = GrievanceStatus.RESOLVED;
  if (f.state === 'closed') where.status = GrievanceStatus.CLOSED;
  if (f.state === 'late') {
    where.status = { in: OPEN_STATES };
    where.OR = [{ resolveBy: { lt: now } }, { acknowledgedAt: null, respondBy: { lt: now } }];
  }
  return where;
}

async function list(scope: Prisma.GrievanceWhereInput, viewer: Viewer, f: Filter = {}) {
  await sweep(scope);
  const now = new Date();
  const rows = await prisma.grievance.findMany({
    where: { ...scope, ...filterWhere(f, now) },
    include: INCLUDE,
    orderBy: [{ createdAt: 'desc' }],
    take: 500,
  });
  return rows.map((g) => present(g, viewer, now.getTime()));
}

async function counts(scope: Prisma.GrievanceWhereInput) {
  const now = new Date();
  const [open, late, resolved, closed] = await Promise.all([
    prisma.grievance.count({ where: { ...scope, status: { in: OPEN_STATES } } }),
    prisma.grievance.count({ where: { ...scope, ...filterWhere({ state: 'late' }, now) } }),
    prisma.grievance.count({ where: { ...scope, status: GrievanceStatus.RESOLVED } }),
    prisma.grievance.count({ where: { ...scope, status: GrievanceStatus.CLOSED } }),
  ]);
  // How long resolutions took, over what has been resolved.
  const done = await prisma.grievance.findMany({
    where: { ...scope, resolvedAt: { not: null } },
    select: { createdAt: true, resolvedAt: true },
    take: 1000,
    orderBy: { resolvedAt: 'desc' },
  });
  const days = done.map((d) => (d.resolvedAt!.getTime() - d.createdAt.getTime()) / DAY);
  const averageDaysToResolve = days.length ? Math.round((days.reduce((a, b) => a + b, 0) / days.length) * 10) / 10 : null;
  return { open, late, resolved, closed, averageDaysToResolve };
}

export const mineScope = (userId: string): Prisma.GrievanceWhereInput => ({ raisedById: userId });
export const collegeScope = (collegeId: string): Prisma.GrievanceWhereInput => ({ collegeId });
export const universityScope = (tenantId: string): Prisma.GrievanceWhereInput => ({ tenantId, level: GrievanceLevel.UNIVERSITY });
export const platformScope: Prisma.GrievanceWhereInput = { level: GrievanceLevel.PLATFORM };

export const listMine = (userId: string, f?: Filter) => list(mineScope(userId), 'raiser', f);
export async function listForCollege(collegeId: string, f?: Filter) {
  const scope = collegeScope(collegeId);
  const [grievances, summary] = await Promise.all([list(scope, 'college', f), counts({ ...scope, level: GrievanceLevel.COLLEGE })]);
  return { grievances, summary };
}
export async function listForUniversity(tenantId: string, f?: Filter) {
  const scope = universityScope(tenantId);
  const [grievances, summary] = await Promise.all([list(scope, 'university', f), counts(scope)]);
  return { grievances, summary };
}

export async function listForPlatform(f?: Filter) {
  const [grievances, summary] = await Promise.all([list(platformScope, 'platform', f), counts(platformScope)]);
  return { grievances, summary };
}

async function load(scope: Prisma.GrievanceWhereInput, id: string) {
  await sweep({ ...scope, id });
  const g = await prisma.grievance.findFirst({ where: { ...scope, id }, include: INCLUDE });
  if (!g) throw notFound('That grievance is not one you can see.');
  return g;
}

export async function getOne(scope: Prisma.GrievanceWhereInput, viewer: Viewer, id: string) {
  return present(await load(scope, id), viewer);
}

/* -------------------------------------------------------------------------- */
/* Acting on one                                                               */
/* -------------------------------------------------------------------------- */

type Action = 'reply' | 'acknowledge' | 'resolve' | 'escalate' | 'accept' | 'withdraw';

const BY: Record<Viewer, string> = { raiser: 'RAISER', college: 'COLLEGE', university: 'UNIVERSITY', platform: 'PLATFORM' };

/** One door for every action, so whether it is allowed is decided once - by actionsFor - for the screen and the server alike. */
export async function act(
  scope: Prisma.GrievanceWhereInput,
  viewer: Viewer,
  userId: string,
  id: string,
  action: Action,
  text?: string,
) {
  const g = await load(scope, id);
  if (!actionsFor(g, viewer)[action]) throw conflict(refusal(action, g));
  const now = new Date();
  const by = BY[viewer];
  const note = text?.trim() || null;
  const msg = (kind: string, body: string | null = note) => ({ grievanceId: id, authorId: userId, by, kind, body });

  let data: Prisma.GrievanceUpdateInput = {};
  let kind = action.toUpperCase();
  let told: [string, string] | null = null;

  switch (action) {
    case 'reply':
      if (!note) throw badRequest('Write a message.', { field: 'text' });
      kind = 'MESSAGE';
      // A handler's first reply is the acknowledgement.
      if (viewer !== 'raiser' && g.status === 'OPEN') data = { status: GrievanceStatus.IN_PROGRESS, acknowledgedAt: now };
      if (viewer !== 'raiser') told = ['answered', note];
      break;
    case 'acknowledge':
      data = { status: GrievanceStatus.IN_PROGRESS, acknowledgedAt: now };
      kind = 'ACKNOWLEDGED';
      told = ['acknowledged', 'It is being looked into.'];
      break;
    case 'resolve':
      if (!note || note.length < 20) throw badRequest('Say how it was resolved, in at least 20 characters.', { field: 'text' });
      if (viewer === 'university' || viewer === 'platform') {
        // The university's decision is final, and so is Apli.ai's about itself.
        data = { status: GrievanceStatus.CLOSED, resolvedAt: now, closedAt: now, resolution: note, acknowledgedAt: g.acknowledgedAt ?? now };
        told = [viewer === 'platform' ? 'answered by Apli.ai' : 'decided by the university', note];
      } else {
        data = { status: GrievanceStatus.RESOLVED, resolvedAt: now, resolution: note, acknowledgedAt: g.acknowledgedAt ?? now };
        told = ['resolved by your college', note];
      }
      kind = 'RESOLVED';
      break;
    case 'escalate':
      if (!note || note.length < 10) throw badRequest('Say why it should go to the university.', { field: 'text' });
      data = {
        level: GrievanceLevel.UNIVERSITY,
        status: GrievanceStatus.OPEN,
        escalatedAt: now,
        escalationReason: viewer === 'raiser' ? `Asked for by the person who raised it: ${note}` : `Sent up by the college: ${note}`,
        resolvedAt: null,
        acknowledgedAt: null,
        ...deadlines(GrievanceLevel.UNIVERSITY, await rulesFor(g.tenantId), now),
      };
      kind = 'ESCALATED';
      if (viewer !== 'raiser') told = ['sent to the university by your college', note];
      break;
    case 'accept':
      data = { status: GrievanceStatus.CLOSED, closedAt: now };
      kind = 'CLOSED';
      break;
    case 'withdraw':
      data = { status: GrievanceStatus.CLOSED, closedAt: now };
      kind = 'WITHDRAWN';
      break;
  }

  await prisma.$transaction([
    prisma.grievance.update({ where: { id }, data }),
    prisma.grievanceMessage.create({ data: msg(kind) }),
  ]);
  if (told) await tell(g.raisedById, g.number, told[0], told[1]);
  if (action === 'escalate') {
    await alertDesk({ ...g, level: GrievanceLevel.UNIVERSITY }, 'came up from a college', viewer === 'raiser' ? 'The person who raised it asked for the university to decide.' : 'The college sent it up.', userId);
  }
  if (action === 'reply' && viewer === 'raiser') await alertDesk(g, 'a new message from the person who raised it', 'Read and answer it on your grievance desk.', userId);
  return getOne(scope, viewer, id);
}

function refusal(action: Action, g: Pick<Loaded, 'status' | 'level'>): string {
  if (g.status === 'CLOSED') return 'This grievance is closed.';
  if (action === 'escalate' && g.level === 'UNIVERSITY') return 'This grievance is already with the university.';
  if (action === 'escalate' && g.level === 'PLATFORM') return 'Apli.ai answers grievances about itself; there is no one above.';
  if (action === 'escalate') {
    return 'You can take it to the university once the college has answered, or if it has not replied by the date a reply was due.';
  }
  if (action === 'accept') return 'There is no resolution to accept yet.';
  if (action === 'resolve' && g.status === 'RESOLVED') return 'This grievance is already resolved.';
  return 'That cannot be done to this grievance now.';
}

/** The colleges a company has dealt with: where its jobs went, and where its applicants and simulation students study. */
async function collegesOf(companyId: string): Promise<Set<string>> {
  const [postings, applied, worked] = await Promise.all([
    prisma.jobPosting.findMany({ where: { job: { companyId } }, select: { placement: { select: { collegeId: true } } } }),
    prisma.application.findMany({ where: { job: { companyId } }, select: { candidate: { select: { collegeId: true } } } }),
    prisma.workSimulationRun.findMany({ where: { simulation: { companyId }, submittedAt: { not: null } }, select: { candidate: { select: { collegeId: true } } } }),
  ]);
  return new Set(
    [...postings.map((p) => p.placement.collegeId), ...applied.map((a) => a.candidate.collegeId), ...worked.map((w) => w.candidate.collegeId)].filter(
      (x): x is string => Boolean(x),
    ),
  );
}

/** The university a company's grievance about the university or Apli.ai belongs to. */
async function companyTenant(companyId: string): Promise<string> {
  const ids = [...(await collegesOf(companyId))];
  const from = ids.length ? { id: { in: ids } } : {};
  const tenants = await prisma.college.findMany({ where: from, distinct: ['tenantId'], select: { tenantId: true }, take: 2 });
  if (tenants.length === 1) return tenants[0]!.tenantId;
  throw badRequest('Choose the college this concerns, so it reaches the right university.');
}

/**
 * Every college a company can choose, the ones it has dealt with first.
 * The whole list: the university's colleges are public, and a company may
 * have a grievance with one it has not posted to yet.
 */
export async function collegesFor(companyId: string) {
  const [yours, all] = await Promise.all([
    collegesOf(companyId),
    prisma.college.findMany({ select: { id: true, name: true, code: true, city: true, ...UNIT_SELECT }, orderBy: { name: 'asc' } }),
  ]);
  return all
    .map(({ collegeType: _, ...c }) => ({ ...c, yours: yours.has(c.id), universityUnit: isUniversityUnit({ collegeType: _ }) }))
    .sort((a, b) => Number(b.universityUnit) - Number(a.universityUnit) || Number(b.yours) - Number(a.yours));
}

/** Students a company may raise a grievance about: those who applied to it or handed it their work. Nobody else. */
export async function studentsFor(companyId: string) {
  const [applied, worked, shared] = await Promise.all([
    prisma.application.findMany({ where: { job: { companyId } }, select: { candidateId: true } }),
    prisma.workSimulationRun.findMany({ where: { simulation: { companyId }, submittedAt: { not: null } }, select: { candidateId: true } }),
    prisma.workSimulationShare.findMany({ where: { companyId }, select: { run: { select: { candidateId: true } } } }),
  ]);
  const ids = [...new Set([...applied.map((a) => a.candidateId), ...worked.map((w) => w.candidateId), ...shared.map((s) => s.run.candidateId)])];
  const rows = await prisma.candidate.findMany({
    where: { id: { in: ids } },
    select: {
      id: true,
      collegeId: true,
      otherCollege: true,
      user: { select: { fullName: true } },
      college: { select: { name: true, ...UNIT_SELECT } },
      // A student with no college may still be enrolled with a university, through one of its university-wide batches.
      batchMemberships: { select: { batch: { select: { tenantId: true } } }, take: 1 },
    },
  });
  return rows
    .map((r) => ({
      id: r.id,
      name: r.user.fullName,
      collegeId: r.collegeId,
      tenantId: r.batchMemberships[0]?.batch.tenantId ?? null,
      college: r.college?.name ?? (r.otherCollege ? `${r.otherCollege} (not on Apli.ai)` : ''),
      universityUnit: isUniversityUnit(r.college),
      /** Where a grievance about them goes when they have no college here. */
      goesTo: r.collegeId ? ('COLLEGE' as const) : r.batchMemberships[0] ? ('UNIVERSITY' as const) : ('PLATFORM' as const),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
