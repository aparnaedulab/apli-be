import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import * as z from 'zod/v4';
import { z as zr } from 'zod';
import { askJson, aiEnabled } from '../../lib/ai.js';
import { asyncHandler } from '../../middleware/errorHandler.js';
import { studentHelp } from './help.service.js';

/**
 * The helpdesk's quick answers: a question in plain words, answered from the
 * help answers only. The closest answers are found by their words; where a
 * model is set up it writes a short reply from those answers and nothing
 * else, and says so when they do not cover it. Any failure falls back to the
 * closest answer as written. Questions are not stored.
 */

export interface Faq {
  question: string;
  answer: string;
}

/** For everyone: signing in and getting help. */
const EVERYONE: Faq[] = [
  {
    question: 'I forgot my password. How do I get back in?',
    answer:
      'There is no reset link yet. Students and college staff: ask your placement cell. Company staff: ask your company’s owner on Apli.ai. They can contact the Apli.ai team to get you back in.',
  },
  {
    question: 'How do I turn on two-factor sign-in?',
    answer:
      'Open your account menu (your name, top right, or the side menu at a placement cell) and choose Two-factor sign-in. Add the key to an authenticator app, enter the code it shows, and save the recovery codes somewhere safe.',
  },
  {
    question: 'I lost my phone with the authenticator app.',
    answer: 'Sign in with your password, then enter one of your recovery codes instead of the six-digit code. Each recovery code works once. Then turn two-factor off and on again with your new phone.',
  },
  {
    question: 'How do I change the language?',
    answer: 'Apli.ai works in English, Hindi and Marathi. Choose the language from the switcher in the header.',
  },
  {
    question: 'How do I contact the Apli.ai team?',
    answer: 'Open Get help from your account menu and send a request. The team replies there and you see it in your bell. Urgent requests get a first reply within 4 hours, others within 24.',
  },
];

const COMPANY: Faq[] = [
  {
    question: 'Why can’t students see my job?',
    answer:
      'A job reaches students only after a college (or the university, for its own departments) approves it for its students. Open Jobs to see, for each college, whether it is waiting, approved or declined.',
  },
  {
    question: 'Why is my company not verified yet?',
    answer: 'The Apli.ai team checks every company before it can post. If yours is on hold, the note on your company page says what is needed.',
  },
  {
    question: 'How do I add my colleagues?',
    answer: 'Open Team and invite them by email. The owner chooses each person’s role, which decides what they can see and do.',
  },
  {
    question: 'Can I see which students looked at my job?',
    answer: 'No. You see how many students opened a job or simulation, never who. You see a student once they apply, or share work with you.',
  },
  {
    question: 'How do I publish a work simulation?',
    answer: 'Write it in the simulation editor, then send it to Apli.ai. The team checks it and either makes it live or sends it back with a note to fix.',
  },
];

const CAMPUS: Faq[] = [
  {
    question: 'How do I add students?',
    answer: 'Open Students or Batches and add them by hand, upload the Excel template, or share a batch’s join link.',
  },
  {
    question: 'Why can’t a student apply to jobs?',
    answer: 'Their record has to be verified by the college first. Verify (freeze) their record from the batch, and make sure the job is approved for your college.',
  },
  {
    question: 'How do I approve a company’s job?',
    answer: 'Open Job requests. Approve to show it to the eligible students, or decline it with a reason.',
  },
  {
    question: 'How do I set up our college’s own sign-in page?',
    answer: 'The placement officer opens Your portal, sets the address, logo, colour and contact, and chooses Save and go live.',
  },
  {
    question: 'Where are the NAAC and NIRF reports?',
    answer: 'Open Reports. Pick the year, then download the spreadsheet.',
  },
];

const ADMIN: Faq[] = [
  {
    question: 'How do I add a college?',
    answer: 'Open Colleges and add one, or upload many at once from the Excel template.',
  },
  {
    question: 'How do I give someone a login?',
    answer: 'Open Logins and invite them by email with the role they need. Roles decide what each person can see and change.',
  },
  {
    question: 'Where do I see readiness across colleges?',
    answer: 'Open the MIS console: Readiness by college, department and batch; Compare colleges side by side; and Targets for the outcome targets.',
  },
  {
    question: 'How do I email a group of students?',
    answer: 'Open Send email, choose who it goes to, check the preview, and confirm. It sends real email, so check the list before you confirm.',
  },
];

export function faqsFor(role: string | undefined, institution: Faq[]): Faq[] {
  const own = role === 'COMPANY' ? COMPANY : role === 'CAMPUS' ? CAMPUS : role === 'ADMIN' ? ADMIN : institution;
  return [...own, ...EVERYONE];
}

const STOP = new Set(
  'a an the i my me we our you your is are was be to of in on for and or it do does did how what why when where who can cant can’t not no with at by from this that there have has get my am will would should could please'.split(' '),
);
const stem = (w: string) => w.replace(/(ing|ed|es|s)$/, '');
export const wordsOf = (t: string) =>
  t
    .toLowerCase()
    .replace(/[’']/g, '')
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 1 && !STOP.has(w))
    .map(stem);

/** The closest answers by shared words, the question's words counting double. */
export function closest(question: string, faqs: Faq[], n = 3): Faq[] {
  const asked = new Set(wordsOf(question));
  if (asked.size === 0) return [];
  return faqs
    .map((f, i) => {
      const q = new Set(wordsOf(f.question));
      const a = new Set(wordsOf(f.answer));
      let score = 0;
      for (const w of asked) score += (q.has(w) ? 2 : 0) + (a.has(w) ? 1 : 0);
      return { f, i, score };
    })
    .filter((x) => x.score >= 2)
    .sort((x, y) => y.score - x.score || x.i - y.i)
    .slice(0, n)
    .map((x) => x.f);
}

const ReplyShape = z.object({
  answer: z.string().min(1).max(700),
  covered: z.boolean(),
});
export type Writer = (question: string, faqs: Faq[]) => Promise<unknown>;

export const aiWriter: Writer = (question, faqs) =>
  askJson(
    `You answer questions on the help desk of Apli.ai, a placement portal for a university in India. Answer ONLY from the help answers given. Do not add steps, features, dates or promises they do not contain. Reply in 1 to 4 short, plain sentences, addressing the person as "you". If the answers do not cover the question, set covered to false and say briefly that you do not know.`,
    `Help answers:\n${faqs.map((f, i) => `${i + 1}. Q: ${f.question}\n   A: ${f.answer}`).join('\n')}\n\nQuestion: ${question}`,
    ReplyShape,
  );

export interface Reply {
  answer: string | null;
  source: 'ai' | 'faq' | 'none';
  related: Faq[];
}

export async function answer(question: string, faqs: Faq[], writer: Writer | null): Promise<Reply> {
  const related = closest(question, faqs);
  if (related.length === 0) return { answer: null, source: 'none', related: [] };
  const plain: Reply = { answer: related[0]!.answer, source: 'faq', related };
  if (!writer) return plain;
  try {
    const parsed = ReplyShape.safeParse(await writer(question, related));
    if (!parsed.success) return plain;
    if (!parsed.data.covered) return plain;
    return { answer: parsed.data.answer.trim(), source: 'ai', related };
  } catch {
    return plain;
  }
}

export const helpAskRouter = Router();

const limiter = rateLimit({
  windowMs: 60_000,
  limit: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: { code: 'TOO_MANY_REQUESTS', message: 'Too many questions at once. Try again in a minute.' } },
});

/** Swappable so tests never reach a model: undefined means the configured one, null means none. */
export const askConfig: { writer?: Writer | null } = {};

helpAskRouter.post(
  '/',
  limiter,
  asyncHandler(async (req, res) => {
    const { question } = zr.object({ question: zr.string().trim().min(3, 'Ask a little more.').max(300) }).parse(req.body);
    const faqs = faqsFor(req.session.role, await studentHelp(req.session.tenantId));
    const writer = askConfig.writer !== undefined ? askConfig.writer : aiEnabled() ? aiWriter : null;
    res.json(await answer(question, faqs, writer));
  }),
);
