import { beforeEach, describe, expect, it } from 'vitest';
import { db } from './setup.js';
import { systemRole } from './factories.js';
import { registerCompany } from '../src/modules/company/registration.service.js';
import { DEFAULT_RULES, getRules, publicRules, resetRules, rulesSchema, saveRules, type RegistrationRules } from '../src/modules/company/registrationRules.js';
import { requestChange } from '../src/modules/company/registrationChange.js';

/**
 * Which numbers a company gives at sign-up is the super admin's decision.
 * These hold the recommended defaults to what Indian businesses actually have,
 * and hold the switches to doing what they say.
 */
beforeEach(async () => {
  await systemRole('company.owner');
});

const signUp = (company: Record<string, unknown>, email?: string) =>
  registerCompany({
    company: { name: `Demo ${Math.random()}`, industryOther: 'Demo services', sizeBand: 'SMALL', foundedYear: 2019, address: 'Demo Road, Demo City', ...company } as never,
    contact: { fullName: 'Demo Person', email: email ?? `p-${Math.random()}@demo-firm.example`, password: 'DemoOnlyPass2026' },
  });

const admin = async () => (await db.user.create({ data: { email: `sa-${Math.random()}@apli.example`, fullName: 'Demo Super', passwordHash: 'x', role: 'ADMIN' } })).id;
const edited = (f: (r: RegistrationRules) => void) => {
  const r = structuredClone(DEFAULT_RULES);
  f(r);
  return r;
};

describe('the recommended rules', () => {
  it('lets an LLP in with its LLPIN alone, and keeps it in the usual shape', async () => {
    const { company } = await signUp({ businessType: 'llp', llpin: 'aab 1234' });
    expect(company).toMatchObject({ businessType: 'llp', llpin: 'AAB-1234', cin: null, gstin: null });
  });

  it('asks a partnership for its PAN or its GSTIN - either will do', async () => {
    await expect(signUp({ businessType: 'partnership' })).rejects.toMatchObject({
      status: 400,
      details: { fields: { pan: expect.stringMatching(/at least one of/), gstin: expect.stringMatching(/at least one of/) } },
    });
    await expect(signUp({ businessType: 'partnership', pan: 'AAAFD0000A' })).resolves.toBeTruthy();
  });

  it('does not store a number that kind of business is not asked for', async () => {
    // A proprietor's PAN is their personal PAN: not something we collect.
    const { company } = await signUp({ businessType: 'proprietorship', udyam: 'UDYAM-MH-26-0000001', pan: 'AAAPD0000A' });
    expect(company.pan).toBeNull();
    expect(company.udyam).toBe('UDYAM-MH-26-0000001');
  });

  it('refuses a business type nobody offered', async () => {
    await expect(signUp({ businessType: 'pirate_ship', cin: 'U72900MH2019PTC000001' })).rejects.toMatchObject({ status: 400 });
  });

  it('catches the same business signing up again with another state GSTIN', async () => {
    await signUp({ businessType: 'llp', llpin: 'AAB-0001', gstin: '27AAPFU0939F1ZV' });
    // Same PAN (AAPFU0939F), Karnataka instead of Maharashtra; the check digit is right.
    const karnataka = '29AAPFU0939F1ZR';
    const { gstinChecksumOk } = await import('../src/modules/company/identity.js');
    expect(gstinChecksumOk(karnataka)).toBe(true);
    await expect(signUp({ businessType: 'llp', llpin: 'AAB-0002', gstin: karnataka })).rejects.toMatchObject({
      status: 409,
      details: { fields: { gstin: expect.stringMatching(/same PAN/) } },
    });
  });
});

describe('what the super admin changes', () => {
  it('takes effect on the next sign-up, and can be put back', async () => {
    const by = await admin();

    // Personal mailboxes: refused, then allowed once switched off.
    await expect(signUp({ businessType: 'llp', llpin: 'AAB-0101' }, 'someone@gmail.com')).rejects.toMatchObject({ status: 400 });
    await saveRules(edited((r) => (r.blockFreeMail = false)), by);
    await expect(signUp({ businessType: 'llp', llpin: 'AAB-0101' }, 'someone@gmail.com')).resolves.toBeTruthy();

    // A GSTIN made compulsory for LLPs.
    await saveRules(edited((r) => (r.businessTypes.find((t) => t.key === 'llp')!.fields.gstin = 'required')), by);
    await expect(signUp({ businessType: 'llp', llpin: 'AAB-0102' })).rejects.toMatchObject({ details: { fields: { gstin: 'Enter your GSTIN.' } } });

    // A business type closed to sign-up.
    await saveRules(edited((r) => (r.businessTypes.find((t) => t.key === 'llp')!.active = false)), by);
    await expect(signUp({ businessType: 'llp', llpin: 'AAB-0103' })).rejects.toMatchObject({ details: { fields: { businessType: expect.any(String) } } });
    expect(publicRules(await getRules()).businessTypes.map((t) => t.key)).not.toContain('llp');

    // The format check and the uniqueness check, each switched off.
    await saveRules(edited((r) => {
      r.fields.cin.formatCheck = false;
      r.fields.cin.unique = false;
    }), by);
    await expect(signUp({ businessType: 'pvt_ltd', cin: 'OLD-REG-42' })).resolves.toBeTruthy();
    await expect(signUp({ businessType: 'pvt_ltd', cin: 'OLD-REG-42' })).resolves.toBeTruthy();

    // A business type of their own.
    await saveRules(edited((r) => r.businessTypes.push({ key: 'cooperative', name: 'Co-operative society', help: '', active: true, fields: { ...r.businessTypes[0]!.fields, cin: 'hidden', registrationNo: 'required' } })), by);
    await expect(signUp({ businessType: 'cooperative' })).rejects.toMatchObject({ details: { fields: { registrationNo: expect.any(String) } } });
    await expect(signUp({ businessType: 'cooperative', registrationNo: 'COOP/0001' })).resolves.toBeTruthy();

    expect(await resetRules()).toEqual(DEFAULT_RULES);
    expect(await getRules()).toEqual(DEFAULT_RULES);
  });

  it('refuses rules that would break sign-up', () => {
    expect(rulesSchema.safeParse(edited((r) => r.businessTypes.forEach((t) => (t.active = false)))).success).toBe(false);
    expect(rulesSchema.safeParse(edited((r) => r.businessTypes.push({ ...r.businessTypes[0]! }))).success).toBe(false);
    expect(rulesSchema.safeParse(edited((r) => (r.businessTypes[0]!.key = 'Has Spaces'))).success).toBe(false);
  });
});

describe('asking to change the details later', () => {
  it('holds a new kind of business to its own rules', async () => {
    const { company, user } = await signUp({ businessType: 'llp', llpin: 'AAB-0201' });
    // Becoming a Private Limited company needs a CIN.
    await expect(requestChange(company.id, user.id, { businessType: 'pvt_ltd', reason: 'We converted to a company.' })).rejects.toMatchObject({
      details: { fields: { cin: 'Enter your CIN (Corporate Identity Number).' } },
    });
    const change = await requestChange(company.id, user.id, { businessType: 'pvt_ltd', cin: 'u72900mh2026ptc000201', reason: 'We converted to a company.' });
    expect(change).toMatchObject({ businessType: 'pvt_ltd', cin: 'U72900MH2026PTC000201' });
  });
});
