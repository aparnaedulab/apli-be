import { InternshipStatus, type Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';

/**
 * The faculty mentor: a teacher at the student's own college, with a college
 * login, assigned to an internship by the placement cell.
 *
 * Separate from the mentor at the organisation, who evaluates once through a
 * link. The faculty mentor follows the internship while it runs - reads each
 * week's log, sets and accepts milestones, and evaluates the student every
 * few weeks - and the college cannot close the internship until they have.
 *
 * A mentor only ever sees the internships assigned to them, at their own college.
 */

const DAY = 24 * 60 * 60 * 1000;

/* -------------------------------------------------------------------------- */
/* Pure                                                                        */
/* -------------------------------------------------------------------------- */

export const EVAL_AREAS = ['punctuality', 'quality', 'initiative', 'communication', 'learning'] as const;
export type EvalArea = (typeof EVAL_AREAS)[number];
export const EVAL_LABELS: Record<EvalArea, string> = {
  punctuality: 'Regular and on time',
  quality: 'Quality of work',
  initiative: 'Initiative',
  communication: 'Communication',
  learning: 'Learning and growth',
};

/** How often the faculty mentor evaluates while the internship runs. */
export const EVALUATE_EVERY_DAYS = 28;
/** Not before the student has had two weeks to settle in. */
export const FIRST_EVALUATION_AFTER_DAYS = 14;
/** A running internship with no week logged for this long has gone quiet. */
export const QUIET_AFTER_DAYS = 14;
/** Logging less than this share of the hours expected so far is behind. */
export const BEHIND_BELOW = 0.75;

const RUNNING: InternshipStatus[] = [InternshipStatus.APPROVED, InternshipStatus.ONGOING];

export type HealthState = 'not_started' | 'on_track' | 'behind' | 'quiet' | 'ended' | 'completed' | 'closed' | 'waiting';

export interface Health {
  state: HealthState;
  label: string;
  detail: string;
}

/**
 * Where a running internship stands, from its own dates and logs: the live
 * view the student, mentor and college all see, worked out in one place.
 */
export function healthOf(
  i: { status: InternshipStatus; startDate: Date; endDate: Date; required: number | null },
  logs: { weekStart: Date; hours: number }[],
  now = Date.now(),
): Health {
  if (i.status === InternshipStatus.PROPOSED) return { state: 'waiting', label: 'Waiting for approval', detail: 'The college has not decided yet.' };
  if (i.status === InternshipStatus.COMPLETED) return { state: 'completed', label: 'Completed', detail: 'Closed by the college.' };
  if (!RUNNING.includes(i.status)) return { state: 'closed', label: 'Closed', detail: 'Withdrawn or not approved.' };
  const start = i.startDate.getTime();
  const end = i.endDate.getTime();
  if (now < start) return { state: 'not_started', label: 'Not started', detail: `Starts in ${Math.ceil((start - now) / DAY)} days.` };

  const logged = logs.reduce((n, l) => n + l.hours, 0);
  const last = logs.reduce((m, l) => Math.max(m, l.weekStart.getTime()), 0);
  // A week counts as covered until the end of that week.
  const sinceCovered = (now - Math.max(start, last ? last + 7 * DAY : start)) / DAY;

  if (now > end) {
    return {
      state: 'ended',
      label: 'Ended - to close',
      detail: i.required ? `${logged} of ${i.required} hours logged.` : `${logged} hours logged.`,
    };
  }
  if (sinceCovered > QUIET_AFTER_DAYS) {
    return {
      state: 'quiet',
      label: 'Gone quiet',
      detail: last ? `No week logged for ${Math.floor(sinceCovered)} days.` : `Nothing logged ${Math.floor(sinceCovered)} days in.`,
    };
  }
  if (i.required) {
    const expected = i.required * Math.min(1, (now - start) / Math.max(DAY, end - start));
    if (expected >= 1 && logged < BEHIND_BELOW * expected) {
      return { state: 'behind', label: 'Behind on hours', detail: `${logged} hours logged; about ${Math.round(expected)} expected by now.` };
    }
  }
  return { state: 'on_track', label: 'On track', detail: i.required ? `${logged} of ${i.required} hours logged.` : `${logged} hours logged.` };
}

/** Whether the faculty mentor owes an evaluation: every four weeks while it runs, and once after it ends. */
export function evaluationDue(
  i: { status: InternshipStatus; startDate: Date; endDate: Date; facultyMentorId: string | null },
  evaluations: { createdAt: Date }[],
  now = Date.now(),
): boolean {
  if (!i.facultyMentorId || !RUNNING.includes(i.status)) return false;
  const start = i.startDate.getTime();
  if (now < start + FIRST_EVALUATION_AFTER_DAYS * DAY && now < i.endDate.getTime()) return false;
  const last = evaluations.reduce((m, e) => Math.max(m, e.createdAt.getTime()), 0);
  // After the end, one evaluation made after the end closes it out.
  if (now > i.endDate.getTime()) return last < i.endDate.getTime();
  return !last || now - last >= EVALUATE_EVERY_DAYS * DAY;
}

/** Days worked, from the weeks that say. */
export function attendanceOf(logs: { daysPresent: number | null }[]) {
  const weeks = logs.filter((l) => l.daysPresent !== null);
  const days = weeks.reduce((n, l) => n + (l.daysPresent ?? 0), 0);
  return { days, weeks: weeks.length, perWeek: weeks.length ? Math.round((days / weeks.length) * 10) / 10 : null };
}

export function overallOf(scores: Record<EvalArea, number>): number {
  return Math.round((EVAL_AREAS.reduce((n, a) => n + scores[a], 0) / EVAL_AREAS.length) * 10);
}

/* -------------------------------------------------------------------------- */
/* What every view of an internship includes                                   */
/* -------------------------------------------------------------------------- */

export const MENTORING_INCLUDE = {
  facultyMentor: { select: { id: true, fullName: true, email: true } },
  milestones: { orderBy: { dueDate: 'asc' } },
  evaluations: { orderBy: { createdAt: 'asc' }, include: { evaluator: { select: { fullName: true } } } },
} satisfies Prisma.InternshipInclude;

type Mentoring = Prisma.InternshipGetPayload<{ include: typeof MENTORING_INCLUDE }>;

export function presentMentoring(
  i: Pick<Mentoring, 'status' | 'startDate' | 'endDate' | 'facultyMentorId' | 'facultyMentor' | 'milestones' | 'evaluations'>,
  logs: { weekStart: Date; hours: number; daysPresent: number | null }[],
  required: number | null,
) {
  const now = Date.now();
  return {
    facultyMentor: i.facultyMentor ? { id: i.facultyMentor.id, name: i.facultyMentor.fullName, email: i.facultyMentor.email } : null,
    health: healthOf({ ...i, required }, logs, now),
    evaluationDue: evaluationDue(i, i.evaluations, now),
    attendance: attendanceOf(logs),
    milestones: i.milestones.map((m) => ({
      id: m.id,
      title: m.title,
      dueDate: m.dueDate,
      submittedAt: m.submittedAt,
      submissionNote: m.submissionNote,
      acceptedAt: m.acceptedAt,
      feedback: m.feedback,
      state: m.acceptedAt ? 'accepted' : m.submittedAt ? 'submitted' : m.dueDate.getTime() < now ? 'overdue' : 'open',
    })),
    evaluations: i.evaluations.map((e) => ({
      id: e.id,
      at: e.createdAt,
      by: e.evaluator.fullName,
      overall: e.overall / 10,
      scores: e.scores as Record<EvalArea, number>,
      note: e.note,
    })),
  };
}

/* -------------------------------------------------------------------------- */
/* The college                                                                 */
/* -------------------------------------------------------------------------- */

/** The people at a college who can be made a faculty mentor: its own team. */
export async function collegeMentors(collegeId: string) {
  const members = await prisma.campusMember.findMany({
    where: { collegeId, user: { isActive: true } },
    select: {
      userId: true,
      role: { select: { key: true, name: true } },
      user: { select: { fullName: true, email: true, _count: { select: { mentoredInternships: true } } } },
    },
    orderBy: { user: { fullName: 'asc' } },
  });
  return members.map((m) => ({
    userId: m.userId,
    name: m.user.fullName,
    email: m.user.email,
    role: m.role.name,
    isMentor: m.role.key === 'campus.mentor',
    mentees: m.user._count.mentoredInternships,
  }));
}

/* --- who hears about what -------------------------------------------------- */

const STUDENT_LINK = '/student/internships';
const MENTOR_LINK = '/campus/mentees';

async function tell(userId: string | null | undefined, title: string, body: string, link: string) {
  if (!userId) return;
  await prisma.notification.create({ data: { userId, type: 'internship.mentoring', title, body, link, payload: {} } });
}

/** The people on an internship, for telling them about it. */
async function partiesOf(id: string) {
  const i = await prisma.internship.findUniqueOrThrow({
    where: { id },
    select: {
      organisation: true,
      role: true,
      facultyMentorId: true,
      facultyMentor: { select: { fullName: true } },
      candidate: { select: { userId: true, user: { select: { fullName: true } } } },
    },
  });
  return {
    student: i.candidate.userId,
    studentName: i.candidate.user.fullName,
    mentor: i.facultyMentorId,
    mentorName: i.facultyMentor?.fullName ?? null,
    what: `${i.role} at ${i.organisation}`,
  };
}

export async function assignFacultyMentor(collegeId: string, id: string, userId: string | null) {
  const i = await prisma.internship.findFirst({ where: { id, collegeId } });
  if (!i) throw notFound('That internship does not belong to your college.');
  if (userId) {
    const member = await prisma.campusMember.findFirst({ where: { userId, collegeId } });
    if (!member) throw badRequest('Choose someone on your college team.', { field: 'userId' });
  }
  if (i.facultyMentorId === userId) return;
  await prisma.internship.update({ where: { id }, data: { facultyMentorId: userId } });
  if (!userId) return;
  const p = await partiesOf(id);
  await tell(userId, `New mentee: ${p.studentName}`, `You are now the faculty mentor for ${p.studentName}'s internship, ${p.what}.`, MENTOR_LINK);
  await tell(p.student, `${p.mentorName} is your faculty mentor`, `${p.mentorName} will follow your internship, ${p.what}: your weekly logs, milestones and evaluations.`, STUDENT_LINK);
}

/**
 * One mentor for many internships at once - or none, with null. All or
 * nothing: if any internship is not this college's, none is changed.
 */
export async function assignFacultyMentorMany(collegeId: string, ids: string[], userId: string | null) {
  const unique = [...new Set(ids)];
  const found = await prisma.internship.count({ where: { id: { in: unique }, collegeId } });
  if (found !== unique.length) throw notFound('One of those internships does not belong to your college.');
  if (userId && !(await prisma.campusMember.findFirst({ where: { userId, collegeId } }))) {
    throw badRequest('Choose someone on your college team.', { field: 'userId' });
  }
  for (const id of unique) await assignFacultyMentor(collegeId, id, userId);
  return unique.length;
}

const milestoneInput = (input: { title: string; dueDate: Date }, i: { startDate: Date; endDate: Date }) => {
  const due = input.dueDate.getTime();
  if (due < i.startDate.getTime() - DAY || due > i.endDate.getTime() + 30 * DAY) {
    throw badRequest('Set the due date within the internship.', { field: 'dueDate' });
  }
  return { title: input.title, dueDate: input.dueDate };
};

/** Milestones are set by the college or the faculty mentor; `where` says which one is asking. */
export async function addMilestone(where: Prisma.InternshipWhereInput, id: string, input: { title: string; dueDate: Date }) {
  const i = await prisma.internship.findFirst({ where: { ...where, id } });
  if (!i) throw notFound('That internship is not one you look after.');
  if (i.status === InternshipStatus.COMPLETED || !RUNNING.includes(i.status)) {
    throw conflict('Milestones can be set only while the internship is approved or running.');
  }
  const m = await prisma.internshipMilestone.create({ data: { internshipId: id, ...milestoneInput(input, i) } });
  const p = await partiesOf(id);
  const due = m.dueDate.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });
  await tell(p.student, `New milestone: ${m.title}`, `Due ${due}, on your internship, ${p.what}. Hand it in from your internship page.`, STUDENT_LINK);
}

export async function removeMilestone(where: Prisma.InternshipWhereInput, id: string, milestoneId: string) {
  const m = await prisma.internshipMilestone.findFirst({ where: { id: milestoneId, internship: { ...where, id } } });
  if (!m) throw notFound('That milestone is not on this internship.');
  if (m.acceptedAt) throw conflict('An accepted milestone stays on the record.');
  await prisma.internshipMilestone.delete({ where: { id: milestoneId } });
}

/* -------------------------------------------------------------------------- */
/* The faculty mentor                                                          */
/* -------------------------------------------------------------------------- */

export const mentorScope = (userId: string, collegeId: string): Prisma.InternshipWhereInput => ({
  facultyMentorId: userId,
  collegeId,
});

export async function reviewMilestone(
  userId: string,
  collegeId: string,
  id: string,
  milestoneId: string,
  input: { accept: boolean; feedback?: string },
) {
  const m = await prisma.internshipMilestone.findFirst({
    where: { id: milestoneId, internship: { ...mentorScope(userId, collegeId), id } },
  });
  if (!m) throw notFound('That milestone is not on an internship you mentor.');
  if (!m.submittedAt) throw conflict('The student has not handed this in yet.');
  if (m.acceptedAt) throw conflict('This milestone is already accepted.');
  if (!input.accept && !input.feedback) throw badRequest('Say what to change, so the student can fix it.', { field: 'feedback' });
  await prisma.internshipMilestone.update({
    where: { id: milestoneId },
    data: input.accept
      ? { acceptedAt: new Date(), feedback: input.feedback || null }
      : // Sent back: open again, with the reason.
        { submittedAt: null, feedback: input.feedback },
  });
  const p = await partiesOf(id);
  await tell(
    p.student,
    input.accept ? `Milestone accepted: ${m.title}` : `Milestone sent back: ${m.title}`,
    input.accept ? `${p.mentorName} accepted it.` : `${p.mentorName} asked for changes: ${input.feedback}`,
    STUDENT_LINK,
  );
}

export async function addEvaluation(
  userId: string,
  collegeId: string,
  id: string,
  input: { scores: Record<EvalArea, number>; note: string },
) {
  const i = await prisma.internship.findFirst({ where: { ...mentorScope(userId, collegeId), id } });
  if (!i) throw notFound('That internship is not one you mentor.');
  if (!RUNNING.includes(i.status)) throw conflict('Evaluations are for an approved, running internship.');
  if (i.startDate.getTime() > Date.now()) throw conflict('The internship has not started yet.');
  await prisma.internshipEvaluation.create({
    data: { internshipId: id, evaluatorId: userId, scores: input.scores, overall: overallOf(input.scores), note: input.note },
  });
  const p = await partiesOf(id);
  await tell(p.student, 'New evaluation from your faculty mentor', `${p.mentorName} has evaluated your internship, ${p.what}. Read it on your internship page.`, STUDENT_LINK);
}

export async function mentorReviewLog(userId: string, collegeId: string, id: string, logId: string, note?: string) {
  const log = await prisma.internshipLog.findFirst({ where: { id: logId, internship: { ...mentorScope(userId, collegeId), id } } });
  if (!log) throw notFound('That week is not on an internship you mentor.');
  await prisma.internshipLog.update({ where: { id: logId }, data: { reviewedAt: new Date(), reviewerNote: note || null } });
}

/* -------------------------------------------------------------------------- */
/* The student                                                                 */
/* -------------------------------------------------------------------------- */

export async function submitMilestone(candidateId: string, id: string, milestoneId: string, note: string) {
  const m = await prisma.internshipMilestone.findFirst({
    where: { id: milestoneId, internship: { id, candidateId } },
    include: { internship: { select: { status: true } } },
  });
  if (!m) throw notFound('That milestone is not on your internship.');
  if (!RUNNING.includes(m.internship.status)) throw conflict('This internship is not running.');
  if (m.acceptedAt) throw conflict('Your mentor has already accepted this.');
  await prisma.internshipMilestone.update({ where: { id: milestoneId }, data: { submittedAt: new Date(), submissionNote: note } });
  const p = await partiesOf(id);
  await tell(p.mentor, `${p.studentName} handed in: ${m.title}`, `On ${p.what}. Accept it or send it back with what to change.`, MENTOR_LINK);
}

/** A weekly log came in: the faculty mentor hears, if there is one. */
export async function tellMentorOfLog(id: string, weekOf: Date) {
  const p = await partiesOf(id);
  const week = weekOf.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });
  await tell(p.mentor, `${p.studentName} logged a week`, `Week of ${week}, on ${p.what}.`, MENTOR_LINK);
}
