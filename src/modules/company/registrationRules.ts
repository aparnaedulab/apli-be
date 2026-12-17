import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma.js';
import { gstinChecksumOk, isFreeMail } from './identity.js';
import { DEFAULT_FORM, checkForm, formFieldSchema } from './signupForm.js';

/**
 * Which registration numbers a company gives at sign-up, decided by the super
 * admin rather than written into the code.
 *
 * Indian businesses do not all have the same papers: a Private Limited company
 * has a CIN, an LLP an LLPIN, a partnership neither, and many small firms have
 * no GSTIN because they are under the GST limit. So the company says what kind
 * of business it is, and the rules for that kind say which numbers are
 * required, which are "one of", which are optional and which are not asked.
 *
 * The numbers themselves are a fixed list, because each comes with a format
 * check written here; the admin decides how each is used, not how it is
 * parsed. Every check can be switched off, which is the admin's call.
 */

export const ID_FIELDS = ['gstin', 'cin', 'llpin', 'pan', 'udyam', 'registrationNo', 'foreignRegNo'] as const;
export type IdField = (typeof ID_FIELDS)[number];

export type Level = 'required' | 'oneOf' | 'optional' | 'hidden';

/** What the code knows about each number: how to tidy it and what shape it has. */
export const ID_FORMATS: Record<IdField, { pattern: RegExp | null; shape: string; normalize: (v: string) => string; lookup?: { label: string; url: string } }> = {
  gstin: {
    pattern: /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/,
    shape: '15 characters: a 2-digit state code, the 10-character PAN, then 3 more',
    normalize: (v) => v.replace(/\s+/g, '').toUpperCase(),
    lookup: { label: 'Search on the GST portal', url: 'https://services.gst.gov.in/services/searchtp' },
  },
  cin: {
    pattern: /^[LU][0-9]{5}[A-Z]{2}[0-9]{4}[A-Z]{3}[0-9]{6}$/,
    shape: '21 characters, starting with L or U',
    normalize: (v) => v.replace(/\s+/g, '').toUpperCase(),
    lookup: { label: 'Search on the MCA site', url: 'https://www.mca.gov.in/content/mca/global/en/mca/master-data/MDS.html' },
  },
  llpin: {
    pattern: /^[A-Z]{3}-[0-9]{4}$/,
    shape: '3 letters, a dash, then 4 digits',
    normalize: (v) => {
      const t = v.replace(/\s+/g, '').toUpperCase();
      return /^[A-Z]{3}[0-9]{4}$/.test(t) ? `${t.slice(0, 3)}-${t.slice(3)}` : t;
    },
    lookup: { label: 'Search on the MCA site', url: 'https://www.mca.gov.in/content/mca/global/en/mca/master-data/MDS.html' },
  },
  pan: {
    pattern: /^[A-Z]{5}[0-9]{4}[A-Z]$/,
    shape: '10 characters: 5 letters, 4 digits, 1 letter',
    normalize: (v) => v.replace(/\s+/g, '').toUpperCase(),
  },
  udyam: {
    pattern: /^UDYAM-[A-Z]{2}-[0-9]{2}-[0-9]{7}$/,
    shape: 'UDYAM-, a 2-letter state code, 2 digits, then 7 digits',
    normalize: (v) => v.replace(/\s+/g, '').toUpperCase(),
    lookup: { label: 'Verify on the Udyam portal', url: 'https://udyamregistration.gov.in/Udyam_Verify.aspx' },
  },
  registrationNo: { pattern: null, shape: 'as written on your registration certificate', normalize: (v) => v.trim().replace(/\s+/g, ' ') },
  foreignRegNo: { pattern: null, shape: 'as written on your registration certificate', normalize: (v) => v.trim().replace(/\s+/g, ' ') },
};

const fieldSchema = z.object({
  label: z.string().trim().min(2).max(60),
  help: z.string().trim().max(300),
  formatCheck: z.boolean(),
  /** GSTIN only: the 15th character is a check digit. */
  checkDigit: z.boolean().optional(),
  /** No two companies may give the same number. */
  unique: z.boolean(),
  /**
   * Whether it is asked: the same for every company ('required', 'optional',
   * 'hidden'), or set per kind of business ('byType', the default).
   */
  ask: z.enum(['byType', 'required', 'optional', 'hidden']).default('byType'),
});

const levelSchema = z.enum(['required', 'oneOf', 'optional', 'hidden']);

const typeSchema = z.object({
  key: z
    .string()
    .trim()
    .regex(/^[a-z][a-z0-9_]{1,39}$/, 'A key is lowercase letters, digits and _.'),
  name: z.string().trim().min(2, 'Give the business type a name.').max(80),
  help: z.string().trim().max(300),
  active: z.boolean(),
  fields: z.record(z.enum(ID_FIELDS), levelSchema),
});

export const rulesSchema = z
  .object({
    blockFreeMail: z.boolean(),
    /** The PAN sits inside every GSTIN: one business, many states, one PAN. */
    matchPanAcrossGstins: z.boolean(),
    fields: z.object(Object.fromEntries(ID_FIELDS.map((f) => [f, fieldSchema])) as Record<IdField, typeof fieldSchema>),
    businessTypes: z.array(typeSchema).min(1, 'Keep at least one business type.').max(40),
    /** The sign-up form: its fields, step by step, in order. */
    form: z.array(formFieldSchema).max(60).default(DEFAULT_FORM),
  })
  .superRefine((r, ctx) => {
    checkForm(r.form, ctx, ['form']);
    const keys = new Set<string>();
    r.businessTypes.forEach((t, i) => {
      if (keys.has(t.key)) ctx.addIssue({ code: 'custom', path: ['businessTypes', i, 'key'], message: `Two business types use the key ${t.key}.` });
      keys.add(t.key);
    });
    if (!r.businessTypes.some((t) => t.active)) {
      ctx.addIssue({ code: 'custom', path: ['businessTypes'], message: 'At least one business type has to be open for sign-up.' });
    }
  });

export type RegistrationRules = z.infer<typeof rulesSchema>;
export type BusinessTypeRule = RegistrationRules['businessTypes'][number];

const all = (level: Level) => Object.fromEntries(ID_FIELDS.map((f) => [f, level])) as Record<IdField, Level>;
const asks = (over: Partial<Record<IdField, Level>>) => ({ ...all('hidden'), ...over });

/** The starting point, and what "Reset to recommended" goes back to. */
export const DEFAULT_RULES: RegistrationRules = {
  blockFreeMail: true,
  matchPanAcrossGstins: true,
  fields: {
    gstin: { label: 'GSTIN', help: 'On your GST registration certificate.', formatCheck: true, checkDigit: true, unique: true, ask: 'byType' },
    cin: { label: 'CIN (Corporate Identity Number)', help: 'On your Certificate of Incorporation, or search your company on the MCA website.', formatCheck: true, unique: true, ask: 'byType' },
    llpin: { label: 'LLPIN', help: 'On your LLP Certificate of Incorporation.', formatCheck: true, unique: true, ask: 'byType' },
    pan: { label: 'Business PAN', help: "The PAN issued to the business itself - not a person's PAN.", formatCheck: true, unique: true, ask: 'byType' },
    udyam: { label: 'Udyam registration number', help: 'On your Udyam (MSME) registration certificate.', formatCheck: true, unique: true, ask: 'byType' },
    registrationNo: { label: 'Registration number', help: 'From your trust deed, or your society or NGO registration certificate.', formatCheck: false, unique: true, ask: 'byType' },
    foreignRegNo: { label: 'Registration number in your home country', help: 'The number your company is registered under where it was formed.', formatCheck: false, unique: true, ask: 'byType' },
  },
  form: DEFAULT_FORM,
  businessTypes: [
    { key: 'pvt_ltd', name: 'Private Limited company', help: 'Ends in "Private Limited" or "Pvt Ltd".', active: true, fields: asks({ cin: 'required', gstin: 'optional' }) },
    { key: 'public_ltd', name: 'Public Limited company', help: 'Ends in "Limited", listed or unlisted.', active: true, fields: asks({ cin: 'required', gstin: 'optional' }) },
    { key: 'opc', name: 'One Person Company', help: 'Ends in "(OPC) Private Limited".', active: true, fields: asks({ cin: 'required', gstin: 'optional' }) },
    { key: 'section8', name: 'Section 8 company (not for profit)', help: 'A company registered for charitable purposes.', active: true, fields: asks({ cin: 'required', gstin: 'optional' }) },
    { key: 'llp', name: 'Limited Liability Partnership (LLP)', help: 'Ends in "LLP".', active: true, fields: asks({ llpin: 'required', gstin: 'optional' }) },
    { key: 'partnership', name: 'Partnership firm', help: 'Two or more partners, under a partnership deed.', active: true, fields: asks({ pan: 'oneOf', gstin: 'oneOf', udyam: 'optional' }) },
    { key: 'proprietorship', name: 'Sole proprietorship', help: 'Owned and run by one person.', active: true, fields: asks({ gstin: 'oneOf', udyam: 'oneOf' }) },
    { key: 'trust_society', name: 'Trust, society or NGO', help: 'Registered under a trust deed or the Societies Act.', active: true, fields: asks({ registrationNo: 'required', pan: 'required', gstin: 'optional' }) },
    { key: 'government', name: 'Government body or PSU', help: 'The Apli.ai team checks these by hand.', active: true, fields: asks({ gstin: 'optional' }) },
    { key: 'foreign', name: 'Company registered outside India', help: 'Formed in another country.', active: true, fields: asks({ foreignRegNo: 'required', cin: 'optional', gstin: 'optional' }) },
  ],
};

const KEY = 'company.registration';

/** The rules in force: what the admin saved, or the recommended ones. */
export async function getRules(): Promise<RegistrationRules> {
  const row = await prisma.platformSetting.findUnique({ where: { key: KEY } });
  if (!row) return DEFAULT_RULES;
  const parsed = rulesSchema.safeParse(row.value);
  // A stored value that no longer parses (an older shape) falls back rather
  // than locking every company out of sign-up.
  return parsed.success ? parsed.data : DEFAULT_RULES;
}

export async function saveRules(input: unknown, userId: string): Promise<RegistrationRules> {
  const rules = rulesSchema.parse(input);
  const value = rules as unknown as Prisma.InputJsonValue;
  await prisma.platformSetting.upsert({
    where: { key: KEY },
    create: { key: KEY, value, updatedById: userId },
    update: { value, updatedById: userId },
  });
  return rules;
}

export async function resetRules(): Promise<RegistrationRules> {
  await prisma.platformSetting.deleteMany({ where: { key: KEY } });
  return DEFAULT_RULES;
}

/** What the sign-up form needs to draw itself and check as the person types. */
export function publicRules(rules: RegistrationRules) {
  return {
    blockFreeMail: rules.blockFreeMail,
    form: rules.form.filter((f) => !f.hidden),
    fields: Object.fromEntries(
      ID_FIELDS.map((f) => [
        f,
        {
          ...rules.fields[f],
          shape: ID_FORMATS[f].shape,
          pattern: rules.fields[f].formatCheck && ID_FORMATS[f].pattern ? ID_FORMATS[f].pattern!.source : null,
        },
      ]),
    ),
    businessTypes: rules.businessTypes
      .filter((t) => t.active)
      .map(({ key, name, help, fields }) => ({ key, name, help, fields: effectiveFields(rules, fields) })),
  };
}

export type IdValues = Partial<Record<IdField, string | null | undefined>>;

/**
 * How a kind of business is asked for each number once the per-number
 * setting is applied: a number set to Required, Optional or Off for everyone
 * overrides what the kind of business says.
 */
export function effectiveFields(rules: RegistrationRules, fields: Partial<Record<IdField, Level>>): Record<IdField, Level> {
  return Object.fromEntries(
    ID_FIELDS.map((f) => {
      const ask = rules.fields[f].ask ?? 'byType';
      return [f, ask === 'byType' ? (fields[f] ?? 'hidden') : ask];
    }),
  ) as Record<IdField, Level>;
}

/**
 * Checks one company's numbers against the rules for its kind of business.
 *
 * Returns the tidied values to store (hidden ones dropped), plus problems per
 * field: `invalid` ones are the person's to fix, `taken` ones mean another
 * company already gave that number.
 */
export async function checkIdentifiers(
  rules: RegistrationRules,
  businessType: string | null | undefined,
  input: IdValues,
  opts: { excludeCompanyId?: string; allowInactiveType?: boolean; anyType?: boolean } = {},
): Promise<{ values: Record<IdField, string | null>; invalid: Record<string, string>; taken: Record<string, string> }> {
  const invalid: Record<string, string> = {};
  const taken: Record<string, string> = {};
  const values = Object.fromEntries(ID_FIELDS.map((f) => [f, null])) as Record<IdField, string | null>;

  // A company from before business types existed: every number is optional,
  // but whatever it gives is still checked for shape and for duplicates.
  const legacy = opts.anyType && !businessType;
  const found = legacy
    ? { key: '', name: '', help: '', active: true, fields: Object.fromEntries(ID_FIELDS.map((f) => [f, 'optional'])) as Record<IdField, Level> }
    : rules.businessTypes.find((t) => t.key === businessType);
  const type = found && !legacy ? { ...found, fields: effectiveFields(rules, found.fields) } : found;
  if (!type || (!type.active && !opts.allowInactiveType)) {
    invalid.businessType = 'Choose what kind of business you are.';
    return { values, invalid, taken };
  }

  for (const f of ID_FIELDS) {
    const level = type.fields[f] ?? 'hidden';
    const raw = input[f]?.trim();
    if (level === 'hidden' || !raw) continue;
    const v = ID_FORMATS[f].normalize(raw);
    const cfg = rules.fields[f];
    const fmt = ID_FORMATS[f].pattern;
    if (v.length > 80) invalid[f] = 'That is too long.';
    else if (cfg.formatCheck && fmt && !fmt.test(v)) invalid[f] = `That does not look like a ${cfg.label}. It has ${ID_FORMATS[f].shape}.`;
    else if (f === 'gstin' && cfg.checkDigit && !gstinChecksumOk(v)) invalid[f] = 'That GSTIN is not valid - one of the characters is wrong. Check it against your GST certificate.';
    else values[f] = v;
  }

  for (const f of ID_FIELDS) {
    if (type.fields[f] === 'required' && !values[f] && !invalid[f]) invalid[f] = `Enter your ${rules.fields[f].label}.`;
  }
  const oneOf = ID_FIELDS.filter((f) => type.fields[f] === 'oneOf');
  if (oneOf.length && !oneOf.some((f) => values[f]) && !oneOf.some((f) => invalid[f])) {
    const names = oneOf.map((f) => rules.fields[f].label);
    const msg = `Enter at least one of: ${names.join(', ')}.`;
    for (const f of oneOf) invalid[f] = msg;
  }
  if (Object.keys(invalid).length) return { values, invalid, taken };

  // One business, one account. Which company holds the number is not said.
  const not = opts.excludeCompanyId ? { id: { not: opts.excludeCompanyId } } : {};
  const already = (label: string) =>
    `This ${label} is already registered on Apli.ai. If your company is already here, ask a colleague to invite you; if you think this is a mistake, contact the Apli.ai team.`;
  for (const f of ID_FIELDS) {
    if (!values[f] || !rules.fields[f].unique) continue;
    const other = await prisma.company.findFirst({ where: { [f]: values[f], ...not }, select: { id: true } });
    if (other) taken[f] = already(rules.fields[f].label);
  }
  if (rules.matchPanAcrossGstins && !taken.gstin && !taken.pan) {
    const pan = values.pan ?? (values.gstin ? values.gstin.slice(2, 12) : null);
    if (pan) {
      const others = await prisma.company.findMany({
        where: { OR: [{ pan }, { gstin: { contains: pan } }], ...not },
        select: { pan: true, gstin: true },
      });
      if (others.some((o) => o.pan === pan || o.gstin?.slice(2, 12) === pan)) {
        const at = values.gstin ? 'gstin' : 'pan';
        taken[at] = `A business with the same PAN is already registered on Apli.ai (perhaps under another state's GSTIN). If that is your company, ask a colleague to invite you.`;
      }
    }
  }
  return { values, invalid, taken };
}

export function emailProblem(rules: RegistrationRules, email: string): string | null {
  return rules.blockFreeMail && isFreeMail(email) ? 'Use your company email address, not Gmail, Yahoo, Outlook or similar.' : null;
}
