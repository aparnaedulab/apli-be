import { createHash, randomInt } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import PDFDocument from 'pdfkit';
import { InternshipStatus, Prisma } from '@prisma/client';
import { env } from '../../config/env.js';
import { prisma } from '../../lib/prisma.js';
import { qrMatrix } from '../../lib/qr.js';
import { conflict, notFound } from '../../lib/errors.js';
import { ASSET_ROUTE, uploadDir } from '../tenants/assets.js';

/**
 * Internship completion letters, issued by the college once it has completed
 * an internship.
 *
 * Each letter carries a check code and a QR code for the public check page,
 * which shows what the letter should say. What it said when issued is kept
 * as a SHA-256, so the page can also say when the record has changed since.
 *
 * This is verified online, not digitally signed: a signature that holds under
 * the IT Act needs the college's own signing certificate (a DSC), which can
 * be added to the PDF later without changing the check.
 */

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O or 1/I
const CODE = /^LTR-[A-Z2-9]{4}-[A-Z2-9]{4}$/;
const part = () => Array.from({ length: 4 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
export const checkLink = (code: string) => `${env.CLIENT_ORIGIN}/certificates/${code}`;

const FOR_LETTER = {
  candidate: { select: { prn: true, course: true, specialisation: true, user: { select: { fullName: true } } } },
} satisfies Prisma.InternshipInclude;
type ForLetter = Prisma.InternshipGetPayload<{ include: typeof FOR_LETTER }>;

/** What the letter states, in a fixed order: hashed at issue, and compared on every check. */
export function facts(i: ForLetter, college: { name: string }) {
  return {
    student: i.candidate.user.fullName,
    prn: i.candidate.prn ?? null,
    course: [i.candidate.course, i.candidate.specialisation].filter(Boolean).join(', ') || null,
    college: college.name,
    organisation: i.organisation,
    role: i.role,
    from: i.startDate.toISOString().slice(0, 10),
    to: i.endDate.toISOString().slice(0, 10),
    hoursPerWeek: i.hoursPerWeek,
    credits: i.credits === null ? null : Number(i.credits),
  };
}
const hashOf = (f: ReturnType<typeof facts>) => createHash('sha256').update(JSON.stringify(f)).digest('hex');

async function load(where: Prisma.InternshipWhereInput) {
  const i = await prisma.internship.findFirst({ where, include: FOR_LETTER });
  if (!i) throw notFound('Internship not found.');
  const college = i.collegeId ? await prisma.college.findUnique({ where: { id: i.collegeId }, select: { name: true, city: true, address: true, logoUrl: true, supportEmail: true, supportPhone: true } }) : null;
  if (!college) throw conflict('This internship is not with a college, so the college cannot issue a letter for it.');
  return { i, college };
}

/** Issues the letter once; asking again returns the same one. */
export async function issueLetter(collegeId: string, id: string, userId: string) {
  const { i, college } = await load({ id, collegeId });
  if (i.status !== InternshipStatus.COMPLETED) throw conflict('Complete the internship before issuing its letter.');
  if (i.letterCode) return { code: i.letterCode, issuedAt: i.letterIssuedAt! };
  for (let tries = 0; ; tries++) {
    const code = `LTR-${part()}-${part()}`;
    try {
      const issuedAt = new Date();
      await prisma.internship.update({
        where: { id },
        data: { letterCode: code, letterIssuedAt: issuedAt, letterIssuedById: userId, letterHash: hashOf(facts(i, college)) },
      });
      const student = await prisma.candidate.findUnique({ where: { id: i.candidateId }, select: { userId: true } });
      if (student) {
        await prisma.notification.create({
          data: { userId: student.userId, type: 'internship', title: 'Your internship completion letter is ready', body: `${college.name} issued your letter for ${i.role} at ${i.organisation}. Download it from Internships.`, link: '/student/internships' },
        });
      }
      return { code, issuedAt };
    } catch (e) {
      if (tries < 3 && e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') continue;
      throw e;
    }
  }
}

/** For the public check page. */
export async function checkLetter(code: string) {
  const clean = code.trim().toUpperCase();
  if (!CODE.test(clean)) return null;
  const i = await prisma.internship.findUnique({ where: { letterCode: clean }, include: FOR_LETTER });
  if (!i?.letterIssuedAt || !i.collegeId || i.status !== InternshipStatus.COMPLETED) return null;
  const college = await prisma.college.findUnique({ where: { id: i.collegeId }, select: { name: true } });
  if (!college) return null;
  const f = facts(i, college);
  return {
    kind: 'internship-letter' as const,
    code: clean,
    student: f.student,
    college: f.college,
    organisation: f.organisation,
    role: f.role,
    from: f.from,
    to: f.to,
    credits: f.credits,
    issuedAt: i.letterIssuedAt,
    /** False when the record was changed after the letter was issued: the letter then says something else. */
    unchanged: hashOf(f) === i.letterHash,
  };
}

/* -------------------------------------------------------------------------- */
/* The PDF                                                                     */
/* -------------------------------------------------------------------------- */

const longDate = (d: Date | string) => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' });

async function logoBuffer(url: string | null): Promise<Buffer | null> {
  if (!url?.startsWith(`${ASSET_ROUTE}/`) || !/\.(png|jpe?g)$/i.test(url)) return null;
  try {
    return await fs.readFile(path.join(uploadDir(), path.basename(url)));
  } catch {
    return null;
  }
}

function drawQr(doc: InstanceType<typeof PDFDocument>, text: string, x: number, y: number, size: number) {
  const m = qrMatrix(text);
  const cell = size / (m.length + 8);
  doc.save().rect(x, y, size, size).fill('#ffffff').fillColor('#0d1b3e');
  m.forEach((row, r) => row.forEach((on, c) => on && doc.rect(x + (c + 4) * cell, y + (r + 4) * cell, cell, cell)));
  doc.fill().restore();
}

type Who = { collegeId: string } | { candidateId: string };

export async function letterPdf(id: string, who: Who): Promise<{ file: Buffer; name: string }> {
  const { i, college } = await load({ id, ...who });
  if (!i.letterCode || !i.letterIssuedAt) throw notFound('No letter has been issued for this internship yet.');
  const issuer = i.letterIssuedById ? await prisma.user.findUnique({ where: { id: i.letterIssuedById }, select: { fullName: true } }) : null;
  const f = facts(i, college);
  const logo = await logoBuffer(college.logoUrl);

  const doc = new PDFDocument({ size: 'A4', margin: 64, info: { Title: `Internship completion letter - ${f.student}`, Author: college.name, Subject: `Check: ${checkLink(i.letterCode)}` } });
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))));

  const ink = '#0d1b3e';
  const muted = '#5b6478';
  const left = 64;
  const width = doc.page.width - 128;

  // Letterhead.
  let y = 56;
  if (logo) {
    try {
      doc.image(logo, left, y, { fit: [56, 56] });
    } catch {
      /* a logo pdfkit cannot read is left out */
    }
  }
  const headX = logo ? left + 70 : left;
  doc.fillColor(ink).font('Helvetica-Bold').fontSize(16).text(college.name, headX, y + 4, { width: width - (headX - left) });
  doc.font('Helvetica').fontSize(9.5).fillColor(muted).text([college.address || college.city, [college.supportEmail, college.supportPhone].filter(Boolean).join('  ·  ')].filter(Boolean).join('\n'), headX, doc.y + 2, { width: width - (headX - left) });
  y = Math.max(doc.y, 56 + 56) + 14;
  doc.moveTo(left, y).lineTo(left + width, y).lineWidth(1).strokeColor('#d5dbe8').stroke();

  // Reference and date.
  y += 18;
  doc.fontSize(10).fillColor(muted).text(`Ref. ${i.letterCode}`, left, y);
  doc.text(longDate(i.letterIssuedAt), left, y, { width, align: 'right' });

  doc.moveDown(2.2).font('Helvetica-Bold').fontSize(14).fillColor(ink).text('Internship completion letter', left, doc.y, { width });
  doc.moveDown(0.4).font('Helvetica').fontSize(11).fillColor(muted).text('To whom it may concern', { width });

  const who2 = [f.prn ? `PRN ${f.prn}` : null, f.course].filter(Boolean).join(', ');
  const hours = f.hoursPerWeek ? `, about ${f.hoursPerWeek} hours a week` : '';
  doc.moveDown(1.2).fontSize(11.5).fillColor(ink).text(
    `This is to certify that ${f.student}${who2 ? ` (${who2})` : ''}, a student of ${f.college}, completed an internship as ${f.role} at ${f.organisation} from ${longDate(f.from)} to ${longDate(f.to)}${hours}.`,
    { width, lineGap: 4 },
  );
  const lines: string[] = [];
  if (f.credits !== null) lines.push(`The college has awarded ${f.credits} credit${f.credits === 1 ? '' : 's'} for this internship${i.abcSubmittedAt ? ', recorded in the student\u2019s Academic Bank of Credits account' : ''}.`);
  if (i.evaluatedAt && i.evaluationScore) lines.push(`The student\u2019s mentor at ${f.organisation} rated the work ${i.evaluationScore} out of 5.`);
  lines.push('The internship was proposed, logged and reviewed through the college\u2019s placement cell on Apli.ai.');
  doc.moveDown(0.8).text(lines.join(' '), { width, lineGap: 4 });
  doc.moveDown(0.8).text('We wish them well in their career.', { width, lineGap: 4 });

  // Signature block.
  doc.moveDown(2.4).font('Helvetica-Bold').text(issuer?.fullName ?? 'Placement cell', { width });
  doc.font('Helvetica').fillColor(muted).text(`Placement cell, ${college.name}`, { width });

  // The check, at the foot of the page.
  const footY = doc.page.height - 64 - 92;
  doc.moveTo(left, footY - 12).lineTo(left + width, footY - 12).lineWidth(0.6).strokeColor('#d5dbe8').stroke();
  drawQr(doc, checkLink(i.letterCode), left + width - 92, footY, 92);
  doc.fontSize(9.5).fillColor(ink).font('Helvetica-Bold').text('Check this letter', left, footY + 6, { width: width - 110 });
  doc.font('Helvetica').fillColor(muted).text(
    `Scan the code, or open ${checkLink(i.letterCode)}. The page shows what this letter should say, as the college issued it. The letter was issued electronically and carries no handwritten signature: it is genuine when it matches that page.`,
    left, doc.y + 2, { width: width - 110, lineGap: 2 },
  );

  doc.end();
  const file = await done;
  return { file, name: `internship-letter-${f.student.replace(/[^A-Za-z0-9]+/g, '-').toLowerCase()}.pdf` };
}
