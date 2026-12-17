import { describe, expect, it } from 'vitest';
import { gstinChecksumOk, identityChecks, isFreeMail } from '../src/modules/company/identity.js';

/**
 * The reviewer's automatic checks. What matters is that "looks right" never
 * reads as "confirmed", and that the things a copycat gets wrong are named.
 */
describe('identity checks', () => {
  it('knows a real GSTIN check digit from a wrong one', () => {
    expect(gstinChecksumOk('27AAPFU0939F1ZV')).toBe(true);
    expect(gstinChecksumOk('29AAGCB7383J1Z4')).toBe(true);
    expect(gstinChecksumOk('27AAPFU0939F1ZW')).toBe(false);
    expect(gstinChecksumOk('27aapfu0939f1zv')).toBe(true);
    expect(gstinChecksumOk('short')).toBe(false);
  });

  it('tells a free mailbox from a company domain', () => {
    expect(isFreeMail('a@gmail.com')).toBe(true);
    expect(isFreeMail('a@GMAIL.COM')).toBe(true);
    expect(isFreeMail('a@demo-ledger.example')).toBe(false);
  });

  const base = {
    website: 'https://demo-ledger.example',
    businessType: 'pvt_ltd',
    businessTypeName: 'Private Limited company',
    ids: { gstin: '27AAPFU0939F1ZV', cin: 'U72900MH2019PTC123456' },
    required: ['cin' as const],
    foundedYear: 2019,
    ownerEmail: 'hr@demo-ledger.example',
    duplicates: [] as { field: 'gstin' | 'cin'; name: string }[],
  };

  it('says "looks right" and "not yet confirmed" for clean numbers, with where to look', () => {
    const checks = identityChecks(base);
    const gst = checks.find((c) => c.key === 'gstin')!;
    expect(gst.level).toBe('ok');
    expect(gst.text).toMatch(/Maharashtra/);
    expect(gst.text).toMatch(/Not yet confirmed/);
    expect(gst.lookup?.url).toMatch(/^https:\/\/services\.gst\.gov\.in/);
    expect(checks.find((c) => c.key === 'cin')!.text).toMatch(/Not yet confirmed/);
    expect(checks.find((c) => c.key === 'email')!.level).toBe('ok');
  });

  it('names what a copy or a careless form gets wrong', () => {
    const checks = identityChecks({
      ...base,
      ids: { ...base.ids, gstin: '29AAGCB7383J1Z4' }, // Karnataka
      foundedYear: 2010,
      ownerEmail: 'someone@gmail.com',
      duplicates: [{ field: 'gstin', name: 'Demo Original Ltd' }],
    });
    const by = (k: string) => checks.find((c) => c.key === k)!;
    expect(by('email')).toMatchObject({ level: 'warn' });
    expect(by('email').text).toMatch(/personal mailbox/);
    expect(by('cin').level).toBe('warn');
    expect(by('cin').text).toMatch(/incorporated 2019, but they said founded 2010/);
    expect(by('cin').text).toMatch(/Maharashtra, GSTIN is from Karnataka/);
    expect(by('dup-gstin')).toMatchObject({ level: 'stop', text: 'Demo Original Ltd already uses this GSTIN' });
    expect(identityChecks({ ...base, ids: { ...base.ids, gstin: '27AAPFU0939F1ZW' } }).find((c) => c.key === 'gstin')!.level).toBe('stop');
  });

  it('notices a PAN that does not fit the kind of business, or a number its kind needs but lacks', () => {
    const checks = identityChecks({ ...base, ids: { gstin: '27AAPFU0939F1ZV', pan: 'AAAPD0000A' }, required: ['cin'] });
    expect(checks.find((c) => c.key === 'pan')!.text).toMatch(/issued to a person, which is unusual for a Private Limited company/);
    expect(checks.find((c) => c.key === 'missing-cin')!.level).toBe('warn');
  });
});
