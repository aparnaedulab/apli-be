import { z } from 'zod';
import { env } from '../../config/env.js';
import { prisma } from '../../lib/prisma.js';
import { sendMail, type MailMessage, type MailResult } from '../../lib/mailer.js';
import { emailShell, p } from './mail.templates.js';

/**
 * Email events: things that happen on Apli.ai that send an email by
 * themselves, and who each one goes to.
 *
 * The super admin decides, per event, whether it sends and to whom (the
 * screen for that comes later; Admin -> Email). Until they change anything,
 * the defaults below apply. Settings live in PlatformSetting under
 * `email.events`.
 *
 * An event never holds up or breaks what caused it: a sign-up succeeds
 * whether or not its emails go out, and a failed send is logged.
 */

export const EMAIL_EVENTS = {
  'company.signup': {
    name: 'A company signs up',
    description: 'Sent when a company sends its request to partner with Apli.ai, before it is verified.',
    recipients: {
      company: 'The person who signed up for the company',
      superAdmins: 'Every super admin',
    },
  },
  'company.decision': {
    name: 'Apli.ai decides on a company',
    description: 'Sent when a company is verified, put on hold, rejected, suspended or reinstated, with the message written for it.',
    recipients: {
      company: 'Everyone at the company',
      superAdmins: 'Every super admin (a copy)',
    },
  },
  'company.resubmitted': {
    name: 'A company sends its sign-up again',
    description: 'Sent when a company on hold has fixed its details and asks to be reviewed again.',
    recipients: {
      company: 'The person who sent it again',
      superAdmins: 'Every super admin',
    },
  },
} as const;

export type EmailEventKey = keyof typeof EMAIL_EVENTS;
export const EMAIL_EVENT_KEYS = Object.keys(EMAIL_EVENTS) as EmailEventKey[];

const eventSchema = z.object({
  enabled: z.boolean(),
  /** The person who signed up / the party the event is about. */
  toCompany: z.boolean(),
  /** Every active super admin. */
  toSuperAdmins: z.boolean(),
  /** Anyone else, by address - an operations inbox, say. */
  extra: z.array(z.string().trim().toLowerCase().email('That is not an email address.')).max(20).default([]),
});
export type EmailEventSetting = z.infer<typeof eventSchema>;

export const emailEventsSchema = z.object(
  Object.fromEntries(EMAIL_EVENT_KEYS.map((k) => [k, eventSchema])) as Record<EmailEventKey, typeof eventSchema>,
);
export type EmailEventSettings = z.infer<typeof emailEventsSchema>;

export const DEFAULT_EMAIL_EVENTS: EmailEventSettings = {
  'company.signup': { enabled: true, toCompany: true, toSuperAdmins: true, extra: [] },
  'company.decision': { enabled: true, toCompany: true, toSuperAdmins: false, extra: [] },
  'company.resubmitted': { enabled: true, toCompany: true, toSuperAdmins: true, extra: [] },
};

const KEY = 'email.events';

export async function getEmailEvents(): Promise<EmailEventSettings> {
  const row = await prisma.platformSetting.findUnique({ where: { key: KEY } });
  if (!row) return structuredClone(DEFAULT_EMAIL_EVENTS);
  // Events added after the settings were saved start at their defaults.
  const saved = row.value as Partial<EmailEventSettings>;
  return Object.fromEntries(
    EMAIL_EVENT_KEYS.map((k) => {
      const parsed = eventSchema.safeParse(saved?.[k]);
      return [k, parsed.success ? parsed.data : structuredClone(DEFAULT_EMAIL_EVENTS[k])];
    }),
  ) as EmailEventSettings;
}

/** Saves the events sent; any event left out keeps what it had. */
export async function saveEmailEvents(input: unknown, userId: string): Promise<EmailEventSettings> {
  const value = { ...(await getEmailEvents()), ...emailEventsSchema.partial().parse(input) } as EmailEventSettings;
  await prisma.platformSetting.upsert({
    where: { key: KEY },
    create: { key: KEY, value, updatedById: userId },
    update: { value, updatedById: userId },
  });
  return value;
}

export async function resetEmailEvents(): Promise<EmailEventSettings> {
  await prisma.platformSetting.deleteMany({ where: { key: KEY } });
  return structuredClone(DEFAULT_EMAIL_EVENTS);
}

// ---------------------------------------------------------------------------
// The messages
// ---------------------------------------------------------------------------

const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The company, opened in the review queue. */
export const reviewLink = (companyId: string, status = 'PENDING') =>
  `${env.CLIENT_ORIGIN}/platform/companies?status=${status}&id=${encodeURIComponent(companyId)}`;

export interface CompanySignup {
  companyId: string;
  companyName: string;
  personName: string;
  personEmail: string;
  city?: string | null;
  businessTypeName?: string | null;
}

export function companySignupToCompany(e: CompanySignup): Omit<MailMessage, 'to'> {
  const first = e.personName.trim().split(/\s+/)[0] || 'there';
  const subject = `We have your request, ${e.companyName}`;
  const text = [
    `Hello ${first},`,
    '',
    `Thank you for asking to partner with Apli.ai on behalf of ${e.companyName}.`,
    'Our team checks every company before it can reach students. We will look at your details and write to you at this address when your company is verified.',
    'There is nothing you need to do in the meantime.',
    '',
    'The Apli.ai team',
  ].join('\n');
  const html = emailShell({
    preview: `${e.companyName} is waiting to be verified.`,
    heading: 'We have your request',
    body: [
      p(`Hello ${esc(first)},`),
      p(`Thank you for asking to partner with Apli.ai on behalf of <strong>${esc(e.companyName)}</strong>.`),
      p('Our team checks every company before it can reach students. We will look at your details and write to you at this address when your company is verified.'),
      p('There is nothing you need to do in the meantime.'),
    ].join(''),
  });
  return { subject, text, html };
}

export function companySignupToAdmin(e: CompanySignup): Omit<MailMessage, 'to'> {
  const link = reviewLink(e.companyId);
  const facts = [
    ['Company', e.companyName],
    ['Kind of business', e.businessTypeName ?? ''],
    ['City', e.city ?? ''],
    ['Signed up by', `${e.personName} (${e.personEmail})`],
  ].filter(([, v]) => v);
  const subject = `New company to verify: ${e.companyName}`;
  const text = [
    'A company has asked to partner with Apli.ai and is waiting to be verified.',
    '',
    ...facts.map(([k, v]) => `${k}: ${v}`),
    '',
    `Review it: ${link}`,
  ].join('\n');
  const html = emailShell({
    preview: `${e.companyName} is waiting to be verified.`,
    heading: 'New company to verify',
    body: [
      p('A company has asked to partner with Apli.ai and is waiting to be verified.'),
      p(facts.map(([k, v]) => `<strong>${esc(k!)}:</strong> ${esc(v!)}`).join('<br />')),
      p(`<a href="${esc(link)}">Review it in Companies</a>`),
    ].join(''),
  });
  return { subject, text, html };
}

// ---------------------------------------------------------------------------
// Sending
// ---------------------------------------------------------------------------

export interface EventResult {
  to: string;
  as: 'company' | 'superAdmin' | 'extra';
  result: MailResult;
}

type Send = (m: MailMessage) => Promise<MailResult>;

/**
 * Sends one event to whoever its settings name. `forCompany` is a list
 * because some events go to everyone at the company. Addresses are sent to
 * once each, in order, and a failure is logged rather than thrown.
 *
 * `send` is the mailer; tests pass a stand-in. Without one, nothing is sent
 * while the test suite runs - these events fire in hundreds of tests, and this
 * server's mail settings point at a real relay.
 */
async function dispatch(
  key: EmailEventKey,
  label: string,
  forCompany: { to: string[]; msg: Omit<MailMessage, 'to'> },
  forAdmin: Omit<MailMessage, 'to'>,
  send: Send,
): Promise<EventResult[]> {
  if (send === sendMail && process.env.VITEST) return [];
  const setting = (await getEmailEvents())[key];
  if (!setting.enabled) return [];

  const out: { to: string; as: EventResult['as']; msg: Omit<MailMessage, 'to'> }[] = [];
  const seen = new Set<string>();
  const push = (to: string, as: EventResult['as'], msg: Omit<MailMessage, 'to'>) => {
    const k = to.toLowerCase();
    if (seen.has(k)) return;
    seen.add(k);
    out.push({ to, as, msg });
  };

  if (setting.toCompany) for (const to of forCompany.to) push(to, 'company', forCompany.msg);
  if (setting.toSuperAdmins) {
    const admins = await prisma.user.findMany({ where: { role: 'ADMIN', isActive: true }, select: { email: true } });
    for (const a of admins) push(a.email, 'superAdmin', forAdmin);
  }
  for (const x of setting.extra) push(x, 'extra', forAdmin);

  const results: EventResult[] = [];
  for (const m of out) {
    try {
      results.push({ to: m.to, as: m.as, result: await send({ to: m.to, ...m.msg }) });
    } catch (err) {
      results.push({ to: m.to, as: m.as, result: { sent: false, reason: err instanceof Error ? err.message : 'Failed.' } });
    }
  }
  const failed = results.filter((r) => !r.result.sent);
  if (failed.length) console.error(`[email-event] ${key} ${label}: ${failed.length} of ${results.length} not sent`);
  return results;
}

/** The company has signed up. */
export function companySignedUp(e: CompanySignup, send: Send = sendMail): Promise<EventResult[]> {
  return dispatch('company.signup', e.companyName, { to: [e.personEmail], msg: companySignupToCompany(e) }, companySignupToAdmin(e), send);
}

// ---------------------------------------------------------------------------
// A decision, and a company sending its sign-up again
// ---------------------------------------------------------------------------

export type DecisionStatus = 'VERIFIED' | 'ON_HOLD' | 'REJECTED' | 'SUSPENDED';

export interface CompanyDecision {
  companyId: string;
  companyName: string;
  status: DecisionStatus;
  /** Verified again after a suspension, rather than for the first time. */
  reinstated?: boolean;
  /** What the reviewer wrote for the company. Required for hold and reject. */
  message?: string | null;
  /** Everyone at the company. */
  to: string[];
}

const DECISION_COPY: Record<DecisionStatus, { subject: (n: string) => string; heading: string; lines: string[] }> = {
  VERIFIED: {
    subject: (n) => `${n} is verified on Apli.ai`,
    heading: 'You are verified',
    lines: [
      'Your company is verified. You can sign in, post roles and write work simulations.',
      'Each college still approves every role before its students see it.',
    ],
  },
  ON_HOLD: {
    subject: (n) => `We need something from you, ${n}`,
    heading: 'Your sign-up is on hold',
    lines: [
      'We could not verify your company yet. The message from our team is below.',
      'Sign in to see your details, change what is needed and send them again. We review it as soon as it arrives.',
    ],
  },
  REJECTED: {
    subject: (n) => `Your request for ${n} was not accepted`,
    heading: 'Your request was not accepted',
    lines: ['We are not able to accept your company on Apli.ai. The reason from our team is below.', 'If you think this is a mistake, reply to this email.'],
  },
  SUSPENDED: {
    subject: (n) => `${n} is suspended on Apli.ai`,
    heading: 'Your company is suspended',
    lines: [
      'Your company can no longer post roles or reach students. Roles and applications already in progress stay on record.',
      'If you think this is a mistake, reply to this email.',
    ],
  },
};

export function companyDecisionToCompany(e: CompanyDecision): Omit<MailMessage, 'to'> {
  const copy = DECISION_COPY[e.status];
  const lines = e.reinstated
    ? ['Your company is active again. You can sign in, post roles and reach students as before.']
    : copy.lines;
  const subject = e.reinstated ? `${e.companyName} is active again on Apli.ai` : copy.subject(e.companyName);
  const heading = e.reinstated ? 'You are active again' : copy.heading;
  const login = `${env.CLIENT_ORIGIN}/login`;
  const message = e.message?.trim();
  const text = [
    'Hello,',
    '',
    ...lines,
    ...(message ? ['', 'Message from Apli.ai:', message] : []),
    '',
    `Sign in: ${login}`,
    '',
    'The Apli.ai team',
  ].join('\n');
  const html = emailShell({
    preview: subject,
    heading,
    body: [
      p('Hello,'),
      ...lines.map((l) => p(esc(l))),
      ...(message ? [p(`<strong>Message from Apli.ai</strong><br />${esc(message).replace(/\n/g, '<br />')}`)] : []),
      p(`<a href="${esc(login)}">Sign in to Apli.ai</a>`),
    ].join(''),
  });
  return { subject, text, html };
}

function companyDecisionToAdmin(e: CompanyDecision): Omit<MailMessage, 'to'> {
  const what = e.reinstated ? 'reinstated' : { VERIFIED: 'verified', ON_HOLD: 'put on hold', REJECTED: 'rejected', SUSPENDED: 'suspended' }[e.status];
  const subject = `${e.companyName} was ${what}`;
  const link = reviewLink(e.companyId, e.status);
  const text = [`${e.companyName} was ${what}.`, ...(e.message ? ['', `Message sent: ${e.message}`] : []), '', `Open it: ${link}`].join('\n');
  const html = emailShell({
    preview: subject,
    heading: subject,
    body: [p(`${esc(e.companyName)} was ${what}.`), ...(e.message ? [p(`<strong>Message sent:</strong> ${esc(e.message)}`)] : []), p(`<a href="${esc(link)}">Open it in Companies</a>`)].join(''),
  });
  return { subject, text, html };
}

/** Apli.ai has decided on a company: tell its people, with the message. */
export function companyDecided(e: CompanyDecision, send: Send = sendMail): Promise<EventResult[]> {
  return dispatch('company.decision', e.companyName, { to: e.to, msg: companyDecisionToCompany(e) }, companyDecisionToAdmin(e), send);
}

export interface CompanyResubmission {
  companyId: string;
  companyName: string;
  personName: string;
  personEmail: string;
  /** What the company wrote back, if anything. */
  note?: string | null;
  /** Labels of the fields they changed. */
  changed: string[];
}

export function companyResubmittedToAdmin(e: CompanyResubmission): Omit<MailMessage, 'to'> {
  const link = reviewLink(e.companyId);
  const subject = `${e.companyName} sent its details again`;
  const changed = e.changed.length ? e.changed.join(', ') : 'nothing changed';
  const text = [
    `${e.companyName} was on hold and has sent its sign-up again.`,
    '',
    `Sent by: ${e.personName} (${e.personEmail})`,
    `Changed: ${changed}`,
    ...(e.note ? [`Their note: ${e.note}`] : []),
    '',
    `Review it: ${link}`,
  ].join('\n');
  const html = emailShell({
    preview: subject,
    heading: 'A company sent its details again',
    body: [
      p(`<strong>${esc(e.companyName)}</strong> was on hold and has sent its sign-up again.`),
      p(`<strong>Sent by:</strong> ${esc(e.personName)} (${esc(e.personEmail)})<br /><strong>Changed:</strong> ${esc(changed)}${e.note ? `<br /><strong>Their note:</strong> ${esc(e.note)}` : ''}`),
      p(`<a href="${esc(link)}">Review it in Companies</a>`),
    ].join(''),
  });
  return { subject, text, html };
}

function companyResubmittedToCompany(e: CompanyResubmission): Omit<MailMessage, 'to'> {
  const subject = `We have your updated details, ${e.companyName}`;
  const text = ['Hello,', '', 'Thank you. We have your updated details and will review them again soon. We will write to you here when it is done.', '', 'The Apli.ai team'].join('\n');
  const html = emailShell({
    preview: subject,
    heading: 'We have your updated details',
    body: [p('Hello,'), p('Thank you. We have your updated details and will review them again soon. We will write to you here when it is done.')].join(''),
  });
  return { subject, text, html };
}

/** A company on hold has fixed its details and sent them again. */
export function companyResubmitted(e: CompanyResubmission, send: Send = sendMail): Promise<EventResult[]> {
  return dispatch('company.resubmitted', e.companyName, { to: [e.personEmail], msg: companyResubmittedToCompany(e) }, companyResubmittedToAdmin(e), send);
}
