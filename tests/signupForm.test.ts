import { beforeEach, describe, expect, it } from 'vitest';
import { db } from './setup.js';
import { systemRole } from './factories.js';
import { registerCompany } from '../src/modules/company/registration.service.js';
import { DEFAULT_RULES, getRules, publicRules, rulesSchema, saveRules, type RegistrationRules } from '../src/modules/company/registrationRules.js';
import { checkAnswer, type FormField } from '../src/modules/company/signupForm.js';

/**
 * The sign-up form as the super admin lays it out: built-in fields that can
 * be reworded, a few that can be made optional or removed, and questions of
 * their own with validation. The answers land on the company.
 */
beforeEach(async () => {
  await systemRole('company.owner');
});

const signUp = (company: Record<string, unknown>, answers?: Record<string, unknown>) =>
  registerCompany({
    company: { name: `Demo ${Math.random()}`, legalName: 'Demo Pvt Ltd', businessType: 'government', ...company } as never,
    contact: { fullName: 'Demo Person', email: `p-${Math.random()}@demo-firm.example`, password: 'DemoOnlyPass2026' },
    answers,
  });
const full = { industryOther: 'Demo services', sizeBand: 'SMALL', foundedYear: 2019, address: 'Demo Road, Demo City' };
const edited = (f: (r: RegistrationRules) => void) => {
  const r = structuredClone(DEFAULT_RULES);
  f(r);
  return r;
};
const admin = async () => (await db.user.create({ data: { email: `sa-${Math.random()}@apli.example`, fullName: 'Demo Super', passwordHash: 'x', role: 'ADMIN' } })).id;
const q = (over: Partial<FormField>): FormField => ({ key: 'q_x', step: 0, builtIn: false, label: 'A question', help: '', placeholder: '', required: true, hidden: false, ...over });

describe('the built-in fields', () => {
  it('asks for size, year, address and industry by default', async () => {
    await expect(signUp({})).rejects.toMatchObject({
      status: 400,
      details: { fields: { sizeBand: expect.any(String), foundedYear: expect.any(String), address: expect.any(String), industryId: expect.any(String) } },
    });
    await expect(signUp(full)).resolves.toBeTruthy();
  });

  it('lets the admin make them optional, or take them off - and then does not store them', async () => {
    const by = await admin();
    await saveRules(
      edited((r) => {
        r.form.find((f) => f.key === 'foundedYear')!.required = false;
        r.form.find((f) => f.key === 'address')!.hidden = true;
      }),
      by,
    );
    const { company } = await signUp({ ...full, foundedYear: undefined, address: 'Sent anyway' });
    expect(company.foundedYear).toBeNull();
    expect(company.address).toBeNull();
    expect(publicRules(await getRules()).form.map((f) => f.key)).not.toContain('address');
  });

  it('never lets the fields sign-up depends on be removed, made optional or moved', () => {
    expect(rulesSchema.safeParse(edited((r) => (r.form.find((f) => f.key === 'email')!.required = false))).success).toBe(false);
    expect(rulesSchema.safeParse(edited((r) => (r.form.find((f) => f.key === 'password')!.hidden = true))).success).toBe(false);
    expect(rulesSchema.safeParse(edited((r) => (r.form = r.form.filter((f) => f.key !== 'legalName')))).success).toBe(false);
    expect(rulesSchema.safeParse(edited((r) => (r.form.find((f) => f.key === 'city')!.step = 2))).success).toBe(false);
    // Rewording is fine.
    expect(rulesSchema.safeParse(edited((r) => (r.form.find((f) => f.key === 'name')!.label = 'Brand name'))).success).toBe(true);
  });
});

describe('questions the admin adds', () => {
  it('asks them on the right step, checks them, and keeps the answers on the company', async () => {
    const by = await admin();
    await saveRules(
      edited((r) =>
        r.form.splice(
          r.form.findIndex((f) => f.key === 'address') + 1,
          0,
          q({ key: 'q_hiring_cities', step: 1, label: 'Cities you hire for', type: 'text', minLength: 3, maxLength: 120, preset: 'letters' }),
          q({ key: 'q_freshers_per_year', step: 1, label: 'Freshers you hire a year', type: 'number', wholeNumber: true, min: 1, max: 5000 }),
          q({ key: 'q_mode', step: 2, label: 'How you hire', type: 'select', options: ['On campus', 'Online', 'Both'] }),
          q({ key: 'q_msme', step: 2, label: 'Registered MSME?', type: 'yesNo', required: false }),
        ),
      ),
      by,
    );

    await expect(signUp(full, { q_hiring_cities: 'Pune2', q_freshers_per_year: 2.5, q_mode: 'Carrier pigeon' })).rejects.toMatchObject({
      details: {
        fields: {
          q_hiring_cities: expect.stringMatching(/letters only/),
          q_freshers_per_year: expect.stringMatching(/whole number/),
          q_mode: expect.stringMatching(/options/),
        },
      },
    });
    const { company } = await signUp(full, { q_hiring_cities: 'Pune and Mumbai', q_freshers_per_year: '40', q_mode: 'Both', q_msme: false });
    expect(company.signupAnswers).toEqual({ q_hiring_cities: 'Pune and Mumbai', q_freshers_per_year: 40, q_mode: 'Both', q_msme: false });
  });

  it('refuses a question that could not be answered', () => {
    expect(rulesSchema.safeParse(edited((r) => r.form.push(q({ type: 'select', options: ['Only one'] })))).success).toBe(false);
    expect(rulesSchema.safeParse(edited((r) => r.form.push(q({ type: 'number', min: 10, max: 5 })))).success).toBe(false);
    expect(rulesSchema.safeParse(edited((r) => r.form.push(q({ key: 'Bad Key', type: 'text' })))).success).toBe(false);
    expect(rulesSchema.safeParse(edited((r) => r.form.push(q({ type: undefined })))).success).toBe(false);
  });

  it('checks each kind of answer', () => {
    expect(checkAnswer(q({ type: 'url' }), 'demo-firm.example')).toEqual({ value: 'https://demo-firm.example' });
    expect(checkAnswer(q({ type: 'url' }), 'not a site').error).toBeTruthy();
    expect(checkAnswer(q({ type: 'date', notFuture: true }), '2999-01-01').error).toMatch(/future/);
    expect(checkAnswer(q({ type: 'date' }), '2020-02-30').value ?? 'bad').toBeTruthy();
    expect(checkAnswer(q({ type: 'text', preset: 'pincode' }), '411001')).toEqual({ value: '411001' });
    expect(checkAnswer(q({ type: 'text', preset: 'pincode' }), '011001').error).toBeTruthy();
    expect(checkAnswer(q({ type: 'yesNo' }), 'yes')).toEqual({ value: true });
    expect(checkAnswer(q({ required: false, type: 'text' }), '')).toEqual({});
  });
});

describe('a registration number set the same for everyone', () => {
  it('makes CIN optional for every kind of business, and lets GSTIN skip its format check', async () => {
    const by = await admin();
    const pvt = { ...full, businessType: 'pvt_ltd' };
    await expect(signUp(pvt)).rejects.toMatchObject({ details: { fields: { cin: expect.any(String) } } });

    await saveRules(
      edited((r) => {
        r.fields.cin.ask = 'optional';
        r.fields.gstin.formatCheck = false;
        r.fields.gstin.checkDigit = false;
      }),
      by,
    );
    expect(publicRules(await getRules()).businessTypes.find((t) => t.key === 'pvt_ltd')!.fields.cin).toBe('optional');
    const { company } = await signUp({ ...pvt, gstin: 'GST-ANY-FORMAT-1' });
    expect(company.cin).toBeNull();
    expect(company.gstin).toBe('GST-ANY-FORMAT-1');
  });

  it('can take a number off the form for everyone', async () => {
    const by = await admin();
    await saveRules(edited((r) => (r.fields.cin.ask = 'hidden')), by);
    const { company } = await signUp({ ...full, businessType: 'pvt_ltd', cin: 'U12345MH2019PTC123456' });
    expect(company.cin).toBeNull();
  });
});
