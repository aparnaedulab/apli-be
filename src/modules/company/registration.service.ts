import { CompanyStatus, Prisma, Role } from '@prisma/client';
import { prisma } from '../../lib/prisma.js';
import { badRequest, conflict } from '../../lib/errors.js';
import { checkIdentifiers, emailProblem, getRules, ID_FIELDS, type IdValues } from './registrationRules.js';
import { withEntry } from './reviewLog.js';
import { checkSignupForm } from './signupForm.js';
import { hashPassword } from '../auth/auth.service.js';
import { toCompanyData, type CompanyProfileInput } from './company.schemas.js';

export interface RegistrationInput {
  company: CompanyProfileInput & { businessType?: string } & IdValues;
  contact: { fullName: string; email: string; password: string };
  answers?: Record<string, unknown>;
}

/**
 * A company signing itself up.
 *
 * The record arrives PENDING, which means it can be filled in and drafted
 * against but cannot publish anything. Two independent approvals still stand
 * between this and a student: operations verifying the company, and each
 * college approving each posting.
 *
 * The person registering sets their own password, which is not a departure
 * from the rule that nobody sets anybody else's - it is their own account, and
 * they are the one typing.
 */
export async function registerCompany(input: RegistrationInput) {
  const email = input.contact.email.trim().toLowerCase();
  const name = input.company.name.trim();

  // Which numbers this kind of business must give, and which checks run, are
  // the super admin's rules (Companies -> Registration), not fixed here.
  const rules = await getRules();

  const emailIssue = emailProblem(rules, email);
  if (emailIssue) throw badRequest(emailIssue, { fields: { email: emailIssue } });

  const ids = await checkIdentifiers(rules, input.company.businessType, input.company);
  if (Object.keys(ids.invalid).length) {
    throw badRequest(Object.values(ids.invalid)[0]!, { fields: ids.invalid });
  }
  if (Object.keys(ids.taken).length) {
    throw conflict(Object.values(ids.taken)[0]!, { fields: ids.taken });
  }

  // The rest of the form as the super admin laid it out: which built-in
  // fields must be answered, and the questions they added.
  const form = checkSignupForm(rules.form, input.company as Record<string, unknown>, input.answers);
  if (Object.keys(form.errors).length) {
    throw badRequest(Object.values(form.errors)[0]!, { fields: form.errors });
  }

  const [nameTaken, emailTaken] = await Promise.all([
    prisma.company.findUnique({ where: { name }, select: { id: true, status: true } }),
    prisma.user.findUnique({ where: { email }, select: { id: true } }),
  ]);

  if (nameTaken) {
    throw conflict(
      `${name} is already registered. If this is your company, ask your colleague to invite you instead of signing up again.`,
    );
  }
  if (emailTaken) {
    throw conflict('An account with that email already exists. Sign in instead.');
  }

  const passwordHash = await hashPassword(input.contact.password);

  return prisma.$transaction(async (tx) => {
    const company = await tx.company.create({
      data: {
        ...toCompanyData(input.company),
        // Only what the rules asked this kind of business for, tidied.
        ...ids.values,
        businessType: input.company.businessType,
        // Fields taken off the form are not stored even if sent.
        ...Object.fromEntries(form.drop.map((k) => [k, null])),
        ...(form.drop.includes('industryId') ? { industryOther: null } : {}),
        ...(Object.keys(form.answers).length ? { signupAnswers: form.answers } : {}),
        name,
        status: CompanyStatus.PENDING,
        appliedAt: new Date(),
      },
    });

    const user = await tx.user.create({
      data: {
        email,
        fullName: input.contact.fullName.trim(),
        passwordHash,
        role: Role.COMPANY,
      },
    });

    // Whoever registers owns the account, and can invite the rest of their
    // team without waiting for the verification to come through.
    const owner = await tx.platformRole.findUniqueOrThrow({
      where: { key: 'company.owner' },
      select: { id: true },
    });
    await tx.companyMember.create({
      data: { userId: user.id, companyId: company.id, roleId: owner.id },
    });

    return { company, user };
  });
}

// ---------------------------------------------------------------------------
// Sending the sign-up again, after Apli.ai put it on hold
// ---------------------------------------------------------------------------

/** What the company may change while on hold: the sign-up form, nothing else. */
const EDITABLE = ['name', 'legalName', 'industryId', 'industryOther', 'sizeBand', 'foundedYear', 'businessType', 'website', 'city', 'address'] as const;

export interface ResubmitInput {
  company: RegistrationInput['company'];
  answers?: Record<string, unknown>;
  /** A line back to Apli.ai, shown beside the changes. */
  note?: string;
}

/**
 * The company fixed what Apli.ai asked for and sends it again. The same
 * checks as signing up run - the rules may have changed since - except that
 * the company's own numbers and name are not "taken" by itself. It goes back
 * to the review queue, and the change list says what to look at first.
 */
export async function resubmitSignup(companyId: string, userId: string, input: ResubmitInput) {
  const current = await prisma.company.findUnique({ where: { id: companyId } });
  if (!current) throw conflict('Your company could not be found.');
  if (current.status !== CompanyStatus.ON_HOLD) {
    throw conflict('Your sign-up is not on hold, so there is nothing to send again.');
  }

  const rules = await getRules();
  const name = input.company.name.trim();

  const ids = await checkIdentifiers(rules, input.company.businessType, input.company, { excludeCompanyId: companyId });
  if (Object.keys(ids.invalid).length) throw badRequest(Object.values(ids.invalid)[0]!, { fields: ids.invalid });
  if (Object.keys(ids.taken).length) throw conflict(Object.values(ids.taken)[0]!, { fields: ids.taken });

  const form = checkSignupForm(rules.form, input.company as Record<string, unknown>, input.answers);
  if (Object.keys(form.errors).length) throw badRequest(Object.values(form.errors)[0]!, { fields: form.errors });

  const sameName = await prisma.company.findFirst({ where: { name, id: { not: companyId } }, select: { id: true } });
  if (sameName) throw conflict(`${name} is already registered by another company.`, { fields: { name: 'Another company already uses this name.' } });

  const data = {
    ...toCompanyData(input.company),
    ...ids.values,
    businessType: input.company.businessType,
    ...Object.fromEntries(form.drop.map((k) => [k, null])),
    ...(form.drop.includes('industryId') ? { industryOther: null } : {}),
    signupAnswers: Object.keys(form.answers).length ? (form.answers as Prisma.InputJsonValue) : Prisma.JsonNull,
    name,
  } as Record<string, unknown>;

  // What changed, in the words of the form, so the reviewer looks there first.
  const labelOf = (k: string) =>
    rules.form.find((f) => f.key === k)?.label ?? (rules.fields as Record<string, { label: string }>)[k]?.label ?? k;
  const before = current as unknown as Record<string, unknown>;
  const norm = (v: unknown) => (v === undefined || v === '' ? null : v instanceof Date ? v.toISOString() : JSON.stringify(v));
  const changed = new Set<string>();
  for (const k of [...EDITABLE, ...ID_FIELDS]) {
    if (k in data && norm(data[k]) !== norm(before[k])) changed.add(labelOf(k === 'industryOther' ? 'industryId' : k));
  }
  const oldAnswers = (current.signupAnswers ?? {}) as Record<string, unknown>;
  for (const [k, v] of Object.entries(form.answers)) if (norm(v) !== norm(oldAnswers[k])) changed.add(labelOf(k));

  const person = await prisma.user.findUnique({ where: { id: userId }, select: { fullName: true, email: true } });
  const note = input.note?.trim() || null;

  const company = await prisma.company.update({
    where: { id: companyId },
    data: {
      ...(data as Prisma.CompanyUpdateInput),
      status: CompanyStatus.PENDING,
      rejectionReason: null,
      reviewLog: withEntry(current.reviewLog, {
        kind: 'resubmitted',
        byName: person?.fullName ?? 'The company',
        message: note,
        changed: [...changed],
      }),
    },
  });

  return { company, person, note, changed: [...changed] };
}
