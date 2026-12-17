import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { ID_FIELDS, checkIdentifiers, getRules, type IdField } from './registrationRules.js';

/**
 * Changing what Apli.ai verified.
 *
 * The name students see, the registered name, the GSTIN and the CIN are what
 * the Apli.ai team checked before letting a company reach students. A company
 * that could edit them freely could be approved as one business and then turn
 * into another, so it asks instead, says why, and the team decides. Until
 * then nothing changes; one request at a time.
 */

export interface RegistrationChange {
  name?: string;
  legalName?: string;
  businessType?: string;
  gstin?: string;
  cin?: string;
  llpin?: string;
  pan?: string;
  udyam?: string;
  registrationNo?: string;
  foreignRegNo?: string;
  reason: string;
  requestedAt: string;
  requestedById: string;
  requestedBy: string;
}

const optional = <T extends z.ZodTypeAny>(t: T) => t.optional().or(z.literal('').transform(() => undefined));

const idText = optional(z.string().trim().max(80));

/** Shapes and checks for the numbers come from the registration rules, below. */
export const changeSchema = z.object({
  name: optional(z.string().trim().min(2, 'Enter the company name.').max(200)),
  legalName: optional(z.string().trim().min(2, 'Enter the registered name.').max(200)),
  businessType: optional(z.string().trim().max(40)),
  gstin: idText,
  cin: idText,
  llpin: idText,
  pan: idText,
  udyam: idText,
  registrationNo: idText,
  foreignRegNo: idText,
  reason: z.string().trim().min(10, 'Say why it is changing - a sentence is enough.').max(1000),
});

export function changeOf(value: unknown): RegistrationChange | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  return typeof v.reason === 'string' && typeof v.requestedAt === 'string' ? (v as unknown as RegistrationChange) : null;
}

const ID_SELECT = Object.fromEntries(ID_FIELDS.map((f) => [f, true])) as Record<IdField, true>;

/**
 * The company as it would be after the change, checked against the rules for
 * its (possibly new) kind of business: shapes, check digits, and nobody else
 * holding the same number. The name is checked here too.
 */
async function validate(
  companyId: string,
  after: Record<string, string | null>,
  changed: Partial<RegistrationChange>,
): Promise<Partial<Record<IdField, string | null>>> {
  if (changed.name) {
    const other = await prisma.company.findFirst({ where: { name: changed.name, id: { not: companyId } }, select: { id: true } });
    if (other) throw conflict('Another company is already registered with that name.', { fields: { name: 'Another company is already registered with that name.' } });
  }
  if (!changed.businessType && !ID_FIELDS.some((f) => changed[f])) return {};
  const rules = await getRules();
  // A company from before business types may change a number without
  // choosing one; it is still checked for shape and duplicates.
  const ids = await checkIdentifiers(rules, after.businessType ?? null, after, { excludeCompanyId: companyId, allowInactiveType: true, anyType: true });
  // Everything has to fit the rules for the kind of business it will be,
  // including numbers a new kind of business needs that were never asked for.
  const invalid = ids.invalid;
  if (Object.keys(invalid).length) throw badRequest(Object.values(invalid)[0]!, { fields: invalid });
  const taken = Object.fromEntries(Object.entries(ids.taken).filter(([k]) => (changed as Record<string, unknown>)[k] !== undefined || k === 'gstin' || k === 'pan'));
  if (Object.keys(taken).length) throw conflict(Object.values(taken)[0]!, { fields: taken });
  return ids.values;
}

/** The company asks. Only what actually differs is kept. */
export async function requestChange(companyId: string, userId: string, input: z.infer<typeof changeSchema>) {
  const [company, user] = await Promise.all([
    prisma.company.findUnique({
      where: { id: companyId },
      select: { name: true, legalName: true, businessType: true, registrationChange: true, ...ID_SELECT },
    }),
    prisma.user.findUnique({ where: { id: userId }, select: { fullName: true } }),
  ]);
  if (!company) throw notFound('No such company.');
  if (changeOf(company.registrationChange)) {
    throw conflict('A change is already waiting for Apli.ai. Withdraw it first to ask for a different one.');
  }

  const now = company as unknown as Record<string, string | null>;
  const wanted: Partial<RegistrationChange> = {};
  for (const k of ['name', 'legalName', 'businessType', ...ID_FIELDS] as const) {
    const v = input[k];
    if (v && v !== now[k]) (wanted as Record<string, string>)[k] = v;
  }
  if (Object.keys(wanted).length === 0) throw badRequest('Nothing here is different from what is registered.');

  const after = { ...now, ...wanted } as Record<string, string | null>;
  const tidy = await validate(companyId, after, wanted);
  // Store numbers the way they will be kept (LLPIN with its dash, capitals).
  for (const f of ID_FIELDS) if (wanted[f] && tidy[f]) wanted[f] = tidy[f]!;
  for (const f of ID_FIELDS) if (wanted[f] && wanted[f] === now[f]) delete wanted[f];
  if (Object.keys(wanted).length === 0) throw badRequest('Nothing here is different from what is registered.');

  const change: RegistrationChange = {
    ...wanted,
    reason: input.reason,
    requestedAt: new Date().toISOString(),
    requestedById: userId,
    requestedBy: user?.fullName ?? 'Someone at the company',
  };
  await prisma.company.update({ where: { id: companyId }, data: { registrationChange: change as unknown as Prisma.InputJsonValue } });
  return change;
}

export async function withdrawChange(companyId: string) {
  const company = await prisma.company.findUnique({ where: { id: companyId }, select: { registrationChange: true } });
  if (!changeOf(company?.registrationChange)) throw notFound('There is no change waiting.');
  await prisma.company.update({ where: { id: companyId }, data: { registrationChange: Prisma.DbNull } });
}

/** Apli.ai decides. Approved, the new details replace the old; either way everyone at the company is told. */
export async function decideChange(companyId: string, approve: boolean, note: string | undefined) {
  const company = await prisma.company.findUnique({
    where: { id: companyId },
    select: { name: true, legalName: true, businessType: true, registrationChange: true, ...ID_SELECT },
  });
  if (!company) throw notFound('No such company.');
  const change = changeOf(company.registrationChange);
  if (!change) throw conflict('There is no change waiting.');
  if (!approve && !note?.trim()) throw badRequest('Say why, so the company knows what to send instead.', { field: 'note' });

  // Still true now? Somebody else may have registered the number since.
  if (approve) await validate(companyId, { ...(company as unknown as Record<string, string | null>), ...(change as unknown as Record<string, string>) }, change);

  const updated = await prisma.company.update({
    where: { id: companyId },
    data: {
      registrationChange: Prisma.DbNull,
      ...(approve
        ? {
            ...(change.name ? { name: change.name } : {}),
            ...(change.legalName ? { legalName: change.legalName } : {}),
            ...(change.businessType ? { businessType: change.businessType } : {}),
            ...Object.fromEntries(ID_FIELDS.filter((f) => change[f]).map((f) => [f, change[f]])),
          }
        : {}),
    },
    select: { name: true },
  });

  const members = await prisma.companyMember.findMany({ where: { companyId }, select: { userId: true } });
  if (members.length) {
    await prisma.notification.createMany({
      data: members.map((m) => ({
        userId: m.userId,
        type: approve ? 'company.change.approved' : 'company.change.declined',
        title: approve ? 'Your registration details were updated' : 'Your change to the registration details was not accepted',
        body: approve
          ? `Apli.ai checked and accepted the change${note?.trim() ? `: ${note.trim()}` : '.'}`
          : note!.trim(),
        link: '/company/profile',
      })),
    });
  }
  return { name: updated.name };
}
