import { ID_FORMATS, type IdField, type IdValues } from './registrationRules.js';
/**
 * What can be worked out about a company's registration numbers without
 * asking the government.
 *
 * None of this proves a company is real: a well-formed GSTIN can still belong
 * to somebody else. It catches typos, made-up numbers and copies of another
 * company's numbers, and it tells the reviewer exactly where to look next.
 */

const GST_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** The 15th character of a GSTIN is a check digit over the first 14. */
export function gstinChecksumOk(gstin: string): boolean {
  const g = gstin.trim().toUpperCase();
  if (!/^[0-9A-Z]{15}$/.test(g)) return false;
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const v = GST_CHARS.indexOf(g[i]!);
    const p = v * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(p / 36) + (p % 36);
  }
  return GST_CHARS[(36 - (sum % 36)) % 36] === g[14];
}

/** GST state codes (first two digits of a GSTIN). */
export const GST_STATES: Record<string, string> = {
  '01': 'Jammu and Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab', '04': 'Chandigarh', '05': 'Uttarakhand',
  '06': 'Haryana', '07': 'Delhi', '08': 'Rajasthan', '09': 'Uttar Pradesh', '10': 'Bihar', '11': 'Sikkim',
  '12': 'Arunachal Pradesh', '13': 'Nagaland', '14': 'Manipur', '15': 'Mizoram', '16': 'Tripura', '17': 'Meghalaya',
  '18': 'Assam', '19': 'West Bengal', '20': 'Jharkhand', '21': 'Odisha', '22': 'Chhattisgarh', '23': 'Madhya Pradesh',
  '24': 'Gujarat', '26': 'Dadra and Nagar Haveli and Daman and Diu', '27': 'Maharashtra', '29': 'Karnataka', '30': 'Goa',
  '31': 'Lakshadweep', '32': 'Kerala', '33': 'Tamil Nadu', '34': 'Puducherry', '35': 'Andaman and Nicobar Islands',
  '36': 'Telangana', '37': 'Andhra Pradesh', '38': 'Ladakh',
};

/** State codes inside a CIN (characters 7-8). */
export const CIN_STATES: Record<string, string> = {
  JK: 'Jammu and Kashmir', HP: 'Himachal Pradesh', PB: 'Punjab', CH: 'Chandigarh', UR: 'Uttarakhand', UT: 'Uttarakhand',
  HR: 'Haryana', DL: 'Delhi', RJ: 'Rajasthan', UP: 'Uttar Pradesh', BR: 'Bihar', SK: 'Sikkim', AR: 'Arunachal Pradesh',
  NL: 'Nagaland', MN: 'Manipur', MZ: 'Mizoram', TR: 'Tripura', ML: 'Meghalaya', AS: 'Assam', WB: 'West Bengal',
  JH: 'Jharkhand', OR: 'Odisha', CT: 'Chhattisgarh', MP: 'Madhya Pradesh', GJ: 'Gujarat', DN: 'Dadra and Nagar Haveli and Daman and Diu',
  DD: 'Dadra and Nagar Haveli and Daman and Diu', MH: 'Maharashtra', KA: 'Karnataka', GA: 'Goa', LD: 'Lakshadweep',
  KL: 'Kerala', TN: 'Tamil Nadu', PY: 'Puducherry', AN: 'Andaman and Nicobar Islands', TG: 'Telangana', AP: 'Andhra Pradesh',
  LA: 'Ladakh',
};

/** Free mailbox providers: an address there says nothing about which company someone works for. */
const FREE_MAIL = new Set([
  'gmail.com', 'googlemail.com', 'yahoo.com', 'yahoo.in', 'yahoo.co.in', 'ymail.com', 'rocketmail.com', 'outlook.com',
  'outlook.in', 'hotmail.com', 'hotmail.co.in', 'live.com', 'live.in', 'msn.com', 'rediffmail.com', 'rediff.com',
  'icloud.com', 'me.com', 'mac.com', 'aol.com', 'proton.me', 'protonmail.com', 'pm.me', 'zoho.com', 'zohomail.com',
  'zohomail.in', 'gmx.com', 'gmx.net', 'mail.com', 'yandex.com', 'yandex.ru', 'tutanota.com', 'fastmail.com', 'hey.com',
  'inbox.com', 'mailinator.com', 'sify.com', 'indiatimes.com',
]);

export function isFreeMail(email: string): boolean {
  const domain = email.trim().toLowerCase().split('@')[1] ?? '';
  return FREE_MAIL.has(domain);
}

/** One line on the reviewer's checklist. `ok` means "nothing odd", never "verified". */
export interface IdentityCheck {
  key: string;
  label: string;
  level: 'ok' | 'warn' | 'stop';
  text: string;
  /** A public page where a person can confirm it. */
  lookup?: { label: string; url: string };
}

const host = (website: string | null) => {
  if (!website) return null;
  try {
    return new URL(website).hostname.replace(/^www\./, '').toLowerCase();
  } catch {
    return null;
  }
};

/**
 * The 4th letter of a PAN says what kind of holder it is. A partnership firm
 * whose PAN says "person", or a company whose PAN says "trust", is worth a look.
 */
const PAN_HOLDER: Record<string, string> = {
  C: 'a company', F: 'a firm or LLP', P: 'a person', T: 'a trust', A: 'an association of persons',
  B: 'a body of individuals', G: 'a government body', L: 'a local authority', J: 'an artificial juridical person', H: 'a Hindu undivided family',
};
const PAN_EXPECTED: Record<string, string[]> = {
  pvt_ltd: ['C'], public_ltd: ['C'], opc: ['C'], section8: ['C'], llp: ['F'], partnership: ['F'],
  proprietorship: ['P'], trust_society: ['T', 'A', 'B'], government: ['G', 'L', 'J', 'A'],
};

export function identityChecks(c: {
  website: string | null;
  businessType: string | null;
  businessTypeName: string | null;
  /** The numbers the company gave, by field. */
  ids: IdValues;
  /** Which numbers its kind of business had to give. */
  required: IdField[];
  foundedYear: number | null;
  ownerEmail: string | null;
  duplicates: { field: IdField | 'pan-in-gstin'; name: string }[];
}): IdentityCheck[] {
  const out: IdentityCheck[] = [];
  const site = host(c.website);
  const domain = c.ownerEmail?.split('@')[1]?.toLowerCase() ?? null;

  out.push({
    key: 'type',
    label: 'Kind of business',
    level: c.businessType ? 'ok' : 'warn',
    text: c.businessTypeName ?? (c.businessType ? c.businessType : 'Not asked - signed up before business types existed'),
  });

  out.push({ key: 'website', label: 'Website', level: site ? 'ok' : 'warn', text: site ?? 'No website given' });

  if (!domain) out.push({ key: 'email', label: 'Sign-up email', level: 'warn', text: 'No one has signed up yet' });
  else if (isFreeMail(c.ownerEmail!)) out.push({ key: 'email', label: 'Sign-up email', level: 'warn', text: `A personal mailbox (${domain}), not a company address` });
  else if (site && (domain === site || domain.endsWith(`.${site}`) || site.endsWith(`.${domain}`)))
    out.push({ key: 'email', label: 'Sign-up email', level: 'ok', text: `${domain} - same as the website` });
  else out.push({ key: 'email', label: 'Sign-up email', level: 'warn', text: `${domain} - not the website's domain${site ? ` (${site})` : ''}` });

  const gst = c.ids.gstin?.toUpperCase() ?? null;
  const gstState = gst ? GST_STATES[gst.slice(0, 2)] : undefined;
  if (gst) {
    if (!gstinChecksumOk(gst))
      out.push({ key: 'gstin', label: 'GSTIN', level: 'stop', text: `${gst} - the check digit is wrong, so this number cannot exist` });
    else
      out.push({
        key: 'gstin',
        label: 'GSTIN',
        level: 'ok',
        text: `${gst} - format and check digit look right${gstState ? `; registered in ${gstState}` : ''}. Not yet confirmed with the GST portal.`,
        lookup: ID_FORMATS.gstin.lookup,
      });
  }

  const cin = c.ids.cin?.toUpperCase() ?? null;
  if (cin) {
    const cinState = CIN_STATES[cin.slice(6, 8)];
    const year = Number(cin.slice(8, 12));
    const notes: string[] = [];
    if (c.foundedYear && year && Math.abs(year - c.foundedYear) > 1) notes.push(`incorporated ${year}, but they said founded ${c.foundedYear}`);
    if (gstState && cinState && gstState !== cinState) notes.push(`registered in ${cinState}, GSTIN is from ${gstState}`);
    out.push({
      key: 'cin',
      label: 'CIN',
      level: notes.length ? 'warn' : 'ok',
      text: notes.length ? `${cin} - ${notes.join('; ')}` : `${cin} - format looks right${year ? `; incorporated ${year}` : ''}. Not yet confirmed with the MCA.`,
      lookup: ID_FORMATS.cin.lookup,
    });
  }

  const pan = c.ids.pan?.toUpperCase() ?? null;
  if (pan) {
    const holder = PAN_HOLDER[pan[3] ?? ''];
    const expected = c.businessType ? PAN_EXPECTED[c.businessType] : undefined;
    const odd = expected && !expected.includes(pan[3] ?? '');
    const inGst = gst && gst.slice(2, 12) !== pan;
    out.push({
      key: 'pan',
      label: 'PAN',
      level: odd || inGst ? 'warn' : 'ok',
      text: [
        `${pan}${holder ? ` - issued to ${holder}` : ''}`,
        odd ? `which is unusual for a ${c.businessTypeName ?? c.businessType}` : '',
        inGst ? 'and it is not the PAN inside their GSTIN' : '',
      ]
        .filter(Boolean)
        .join(', '),
    });
  }

  for (const f of ['llpin', 'udyam', 'registrationNo', 'foreignRegNo'] as const) {
    const v = c.ids[f];
    if (!v) continue;
    out.push({
      key: f,
      label: { llpin: 'LLPIN', udyam: 'Udyam number', registrationNo: 'Registration number', foreignRegNo: 'Foreign registration' }[f],
      level: 'ok',
      text: `${v} - ${ID_FORMATS[f].pattern ? 'format looks right. ' : ''}Not yet confirmed.`,
      lookup: ID_FORMATS[f].lookup,
    });
  }

  for (const f of c.required) {
    if (!c.ids[f]) out.push({ key: `missing-${f}`, label: `${f.toUpperCase()} missing`, level: 'warn', text: 'Their kind of business is asked for this, but it is not on record' });
  }

  for (const d of c.duplicates) {
    const what = d.field === 'pan-in-gstin' ? 'PAN (inside the GSTIN)' : ({ gstin: 'GSTIN', cin: 'CIN', llpin: 'LLPIN', pan: 'PAN', udyam: 'Udyam number', registrationNo: 'registration number', foreignRegNo: 'foreign registration' } as const)[d.field];
    out.push({ key: `dup-${d.field}`, label: `Same ${what} as another company`, level: 'stop', text: `${d.name} already uses this ${what}` });
  }
  // Problems first: they are what the reviewer must not scroll past.
  const rank = { stop: 0, warn: 1, ok: 2 } as const;
  return out.sort((a, b) => rank[a.level] - rank[b.level]);
}
