import { z } from 'zod';

/**
 * The company sign-up form, as the super admin lays it out.
 *
 * Three steps, fields in order. Some fields are built in: the form cannot work
 * without them (the company's name, who is signing up, their password) or the
 * review depends on them (the registered name, the kind of business and its
 * registration numbers). Those can be reworded but never removed or made
 * optional. A few built-in fields - industry, size, year founded, address,
 * website, city - can be made optional or taken off the form. Everything else
 * is a question the admin added, with its own type and validation; the
 * answers are kept on the company and shown to the reviewer.
 */

export const STEPS = ['Your company', 'Registration', 'You'] as const;

export const FIELD_TYPES = ['text', 'longText', 'number', 'select', 'yesNo', 'url', 'date'] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

export const PRESETS = ['none', 'letters', 'digits', 'alphanumeric', 'pincode'] as const;
export type Preset = (typeof PRESETS)[number];

const PRESET_RULE: Record<Exclude<Preset, 'none'>, { re: RegExp; says: string }> = {
  letters: { re: /^[\p{L} .'-]+$/u, says: 'Use letters only.' },
  digits: { re: /^[0-9]+$/, says: 'Use digits only.' },
  alphanumeric: { re: /^[A-Za-z0-9 ]+$/, says: 'Use letters and digits only.' },
  pincode: { re: /^[1-9][0-9]{5}$/, says: 'Enter a six-digit PIN code.' },
};

/**
 * The built-in fields. `core` ones are always on the form and always
 * required; the rest may be made optional or hidden.
 */
export const BUILT_IN: Record<string, { step: 0 | 1 | 2; type: FieldType | 'registrationNumbers' | 'password' | 'email' | 'terms'; core: boolean; label: string; help: string; placeholder: string; required: boolean }> = {
  name: { step: 0, type: 'text', core: true, label: 'Company name', help: 'As students will see it.', placeholder: '', required: true },
  industryId: { step: 0, type: 'select', core: false, label: 'Industry', help: '', placeholder: '', required: true },
  sizeBand: { step: 0, type: 'select', core: false, label: 'Company size', help: '', placeholder: '', required: true },
  website: { step: 0, type: 'url', core: false, label: 'Website', help: '', placeholder: 'https://', required: false },
  city: { step: 0, type: 'text', core: false, label: 'City', help: 'Where most of your hiring happens.', placeholder: '', required: false },
  legalName: { step: 1, type: 'text', core: true, label: 'Registered name', help: '', placeholder: '', required: true },
  businessType: { step: 1, type: 'select', core: true, label: 'Kind of business', help: 'Decides which registration numbers we ask for.', placeholder: '', required: true },
  foundedYear: { step: 1, type: 'number', core: false, label: 'Year founded', help: '', placeholder: 'YYYY', required: true },
  registrationNumbers: { step: 1, type: 'registrationNumbers', core: true, label: 'Registration numbers', help: 'Which ones depends on the kind of business chosen above.', placeholder: '', required: true },
  address: { step: 1, type: 'longText', core: false, label: 'Head office address', help: '', placeholder: '', required: true },
  fullName: { step: 2, type: 'text', core: true, label: 'Your full name', help: '', placeholder: '', required: true },
  email: { step: 2, type: 'email', core: true, label: 'Work email', help: 'Use your company address, not a personal one.', placeholder: '', required: true },
  password: { step: 2, type: 'password', core: true, label: 'Password', help: 'At least 10 characters.', placeholder: '', required: true },
  terms: { step: 2, type: 'terms', core: true, label: 'I agree to the terms of use and the privacy notice, and I am allowed to act for this company.', help: '', placeholder: '', required: true },
};
export const BUILT_IN_KEYS = Object.keys(BUILT_IN);

export const formFieldSchema = z.object({
  key: z.string().trim().min(1).max(44),
  step: z.number().int().min(0).max(2),
  builtIn: z.boolean(),
  label: z.string().trim().min(2, 'Every field needs a label.').max(200),
  help: z.string().trim().max(300).default(''),
  placeholder: z.string().trim().max(80).default(''),
  required: z.boolean(),
  /** Built-in, not core: taken off the form. */
  hidden: z.boolean().default(false),
  /** Custom fields only. */
  type: z.enum(FIELD_TYPES).optional(),
  options: z.array(z.string().trim().min(1).max(80)).max(50).optional(),
  minLength: z.number().int().min(0).max(5000).optional(),
  maxLength: z.number().int().min(1).max(5000).optional(),
  min: z.number().optional(),
  max: z.number().optional(),
  wholeNumber: z.boolean().optional(),
  preset: z.enum(PRESETS).optional(),
  notFuture: z.boolean().optional(),
});
export type FormField = z.infer<typeof formFieldSchema>;

export const DEFAULT_FORM: FormField[] = BUILT_IN_KEYS.map((key) => {
  const b = BUILT_IN[key]!;
  return { key, step: b.step, builtIn: true, label: b.label, help: b.help, placeholder: b.placeholder, required: b.required, hidden: false };
});

/** Checks a whole form the admin is saving. */
export function checkForm(form: FormField[], ctx: z.RefinementCtx, path: (string | number)[]) {
  const seen = new Set<string>();
  form.forEach((f, i) => {
    const at = [...path, i];
    if (seen.has(f.key)) ctx.addIssue({ code: 'custom', path: [...at, 'key'], message: `Two fields use the key ${f.key}.` });
    seen.add(f.key);
    if (f.builtIn) {
      const b = BUILT_IN[f.key];
      if (!b) return ctx.addIssue({ code: 'custom', path: [...at, 'key'], message: `${f.key} is not a built-in field.` });
      if (f.step !== b.step) ctx.addIssue({ code: 'custom', path: [...at, 'step'], message: `${f.label} stays on step ${b.step + 1}.` });
      if (b.core && (!f.required || f.hidden)) ctx.addIssue({ code: 'custom', path: at, message: `${f.label} is needed for sign-up to work; it stays required.` });
      return;
    }
    if (!/^q_[a-z0-9_]{1,40}$/.test(f.key)) ctx.addIssue({ code: 'custom', path: [...at, 'key'], message: 'A question key starts with q_ and uses lowercase letters, digits and _.' });
    if (!f.type) ctx.addIssue({ code: 'custom', path: [...at, 'type'], message: `Choose what kind of answer "${f.label}" takes.` });
    if (f.type === 'select') {
      const opts = (f.options ?? []).filter(Boolean);
      if (opts.length < 2) ctx.addIssue({ code: 'custom', path: [...at, 'options'], message: `"${f.label}" needs at least two choices.` });
      if (new Set(opts.map((o) => o.toLowerCase())).size !== opts.length) ctx.addIssue({ code: 'custom', path: [...at, 'options'], message: `"${f.label}" lists the same choice twice.` });
    }
    if (f.minLength !== undefined && f.maxLength !== undefined && f.minLength > f.maxLength)
      ctx.addIssue({ code: 'custom', path: at, message: `"${f.label}": the shortest answer is longer than the longest.` });
    if (f.min !== undefined && f.max !== undefined && f.min > f.max)
      ctx.addIssue({ code: 'custom', path: at, message: `"${f.label}": the smallest number is bigger than the largest.` });
  });
  for (const key of BUILT_IN_KEYS) {
    if (!seen.has(key)) ctx.addIssue({ code: 'custom', path, message: `The built-in field "${BUILT_IN[key]!.label}" is missing.` });
  }
  if (form.filter((f) => !f.builtIn).length > 30) ctx.addIssue({ code: 'custom', path, message: 'Thirty added questions is the most a form takes.' });
}

/** Is a built-in field on the form, and must it be answered? */
export function builtInState(form: FormField[], key: string) {
  const f = form.find((x) => x.key === key);
  return { shown: Boolean(f && !f.hidden), required: Boolean(f && !f.hidden && f.required) };
}

const blank = (v: unknown) => v === undefined || v === null || (typeof v === 'string' && v.trim() === '');

/** One answer to an added question: the tidied value, or what is wrong with it. */
export function checkAnswer(f: FormField, raw: unknown): { value?: string | number | boolean; error?: string } {
  if (blank(raw) || (f.type === 'yesNo' && raw === undefined)) return f.required ? { error: `Answer "${f.label}".` } : {};
  switch (f.type) {
    case 'number': {
      const n = typeof raw === 'number' ? raw : Number(String(raw).trim());
      if (!Number.isFinite(n)) return { error: `"${f.label}" takes a number.` };
      if (f.wholeNumber && !Number.isInteger(n)) return { error: `"${f.label}" takes a whole number.` };
      if (f.min !== undefined && n < f.min) return { error: `"${f.label}" is at least ${f.min}.` };
      if (f.max !== undefined && n > f.max) return { error: `"${f.label}" is at most ${f.max}.` };
      return { value: n };
    }
    case 'yesNo': {
      if (raw === true || raw === 'yes' || raw === 'true') return { value: true };
      if (raw === false || raw === 'no' || raw === 'false') return { value: false };
      return { error: `Answer "${f.label}" with yes or no.` };
    }
    case 'select': {
      const v = String(raw).trim();
      if (!(f.options ?? []).includes(v)) return { error: `Choose one of the options for "${f.label}".` };
      return { value: v };
    }
    case 'url': {
      let v = String(raw).trim();
      if (!/^https?:\/\//i.test(v)) v = `https://${v}`;
      try {
        const u = new URL(v);
        if (!u.hostname.includes('.')) throw new Error('no dot');
      } catch {
        return { error: `"${f.label}" takes a web address.` };
      }
      return { value: v.slice(0, 500) };
    }
    case 'date': {
      const v = String(raw).trim();
      const d = new Date(`${v}T00:00:00Z`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(d.getTime())) return { error: `"${f.label}" takes a date.` };
      if (f.notFuture && d.getTime() > Date.now()) return { error: `"${f.label}" cannot be in the future.` };
      return { value: v };
    }
    default: {
      const v = String(raw).trim();
      const max = f.maxLength ?? (f.type === 'longText' ? 2000 : 200);
      if (f.minLength !== undefined && v.length < f.minLength) return { error: `"${f.label}" needs at least ${f.minLength} characters.` };
      if (v.length > max) return { error: `Keep "${f.label}" to ${max} characters.` };
      const preset = f.preset && f.preset !== 'none' ? PRESET_RULE[f.preset] : null;
      if (preset && !preset.re.test(v)) return { error: `"${f.label}": ${preset.says}` };
      return { value: v };
    }
  }
}

/**
 * Everything the form asks beyond the registration numbers: the optional
 * built-in fields as the admin set them, and the added questions.
 */
export function checkSignupForm(
  form: FormField[],
  company: Record<string, unknown>,
  answers: Record<string, unknown> | undefined,
): { errors: Record<string, string>; answers: Record<string, string | number | boolean>; drop: string[] } {
  const errors: Record<string, string> = {};
  const out: Record<string, string | number | boolean> = {};
  const drop: string[] = [];

  const has: Record<string, boolean> = {
    industryId: !blank(company.industryId) || !blank(company.industryOther),
    sizeBand: !blank(company.sizeBand),
    foundedYear: !blank(company.foundedYear),
    address: !blank(company.address),
    website: !blank(company.website),
    city: !blank(company.city),
  };
  for (const key of Object.keys(has)) {
    const st = builtInState(form, key);
    const f = form.find((x) => x.key === key);
    if (!st.shown) drop.push(key);
    else if (st.required && !has[key]) errors[key] = `Enter ${f?.label.toLowerCase() ?? key}.`;
  }

  for (const f of form.filter((x) => !x.builtIn && !x.hidden)) {
    const r = checkAnswer(f, answers?.[f.key]);
    if (r.error) errors[f.key] = r.error;
    else if (r.value !== undefined) out[f.key] = r.value;
  }
  return { errors, answers: out, drop };
}

/** The answers as the reviewer reads them, labelled by the form as it is now. */
export function answerList(form: FormField[], answers: unknown): { key: string; label: string; value: string }[] {
  if (!answers || typeof answers !== 'object') return [];
  return Object.entries(answers as Record<string, unknown>).map(([key, v]) => ({
    key,
    label: form.find((f) => f.key === key)?.label ?? key.replace(/^q_/, '').replace(/_/g, ' '),
    value: v === true ? 'Yes' : v === false ? 'No' : String(v),
  }));
}
