import { z } from 'zod';
import { badRequest } from '../../lib/errors.js';
import { saveTenantAsset, sniffDocument, sniffImage, sniffVideo, storeFile, type Sniffed } from '../tenants/assets.js';

/**
 * The kinds of file a task's hand-in may be, chosen by the company per task.
 *
 * What a file is comes from its bytes, never its name: a renamed file is
 * refused. Office files are the new formats only (.xlsx, .docx, .pptx) - the
 * old binary ones and macro-enabled ones can run code when opened, and the
 * reviewer is the one opening them. Anything but a PDF, a picture or a video
 * is served as a download, never shown in the browser.
 */
export const FILE_TYPES = ['pdf', 'image', 'excel', 'word', 'powerpoint', 'video', 'zip'] as const;
export type FileType = (typeof FILE_TYPES)[number];

/** What a task allows when the company has not said: how it always worked. */
export const DEFAULT_FILE_TYPES: FileType[] = ['pdf', 'image'];

const MB = 1024 * 1024;
/** How large each kind may be. */
export const FILE_LIMITS: Record<FileType, number> = {
  pdf: 5 * MB,
  image: 4 * MB,
  excel: 10 * MB,
  word: 10 * MB,
  powerpoint: 20 * MB,
  video: 50 * MB,
  zip: 20 * MB,
};

const LABEL: Record<FileType, string> = {
  pdf: 'a PDF',
  image: 'a PNG, JPG or WebP picture',
  excel: 'an Excel sheet (.xlsx or .csv)',
  word: 'a Word document (.docx)',
  powerpoint: 'a PowerPoint deck (.pptx)',
  video: 'an MP4, WebM or MOV video',
  zip: 'a ZIP file',
};

export const fileTypesSchema = z
  .array(z.enum(FILE_TYPES))
  .optional()
  .nullable()
  .transform((l) => (l?.length ? FILE_TYPES.filter((k) => l.includes(k)) : [...DEFAULT_FILE_TYPES]));

/** A task's file types as stored; anything unreadable is the default. */
export function readFileTypes(raw: unknown): FileType[] {
  const l = Array.isArray(raw) ? FILE_TYPES.filter((k) => (raw as unknown[]).includes(k)) : [];
  return l.length ? l : [...DEFAULT_FILE_TYPES];
}

/** "a PDF, a PNG… picture or an Excel sheet" - what to say when a file is refused. */
export function describeFileTypes(types: FileType[]): string {
  const parts = types.map((t) => LABEL[t]);
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} or ${parts.at(-1)}` : parts[0]!;
}

const OFFICE: { type: FileType; marker: string; sniffed: Sniffed }[] = [
  { type: 'excel', marker: 'xl/workbook', sniffed: { ext: 'xlsx', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' } },
  { type: 'word', marker: 'word/document', sniffed: { ext: 'docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' } },
  { type: 'powerpoint', marker: 'ppt/presentation', sniffed: { ext: 'pptx', mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' } },
];

const isZip = (buf: Buffer) => buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && (buf[2] === 0x03 || buf[2] === 0x05) && (buf[3] === 0x04 || buf[3] === 0x06);
/** The old Word/Excel/PowerPoint format, which carries macros freely. */
const isOldOffice = (buf: Buffer) => buf.subarray(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]));

/**
 * Text that reads as a CSV: UTF-8, no NUL bytes, not markup, and with rows
 * that have separators in them.
 */
function isCsv(buf: Buffer): boolean {
  const head = buf.subarray(0, 64 * 1024);
  if (head.includes(0)) return false;
  const text = head.toString('utf8').replace(/^﻿/, '');
  if (text.includes('�')) return false;
  if (/^\s*</.test(text)) return false;
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  return lines.length > 0 && lines.slice(0, 5).every((l) => /[,;\t]/.test(l));
}

/** What a hand-in file is, by its bytes; null when it is none of the kinds we know. */
export function sniffWorkFile(buf: Buffer): { type: FileType; sniffed: Sniffed } | null {
  const doc = sniffDocument(buf);
  if (doc) return { type: 'pdf', sniffed: doc };
  const image = sniffImage(buf);
  if (image && ['png', 'jpg', 'webp'].includes(image.ext)) return { type: 'image', sniffed: image };
  if (image) return null; // SVG, GIF, ICO: not for hand-ins
  const video = sniffVideo(buf);
  if (video) return { type: 'video', sniffed: video };
  if (isZip(buf)) {
    // An Office file is a ZIP whose entry names say what it is. Entry names
    // are stored as plain text, so they can be found without unpacking.
    const names = buf.toString('latin1');
    if (names.includes('[Content_Types].xml')) {
      const office = OFFICE.find((o) => names.includes(o.marker));
      if (office) return { type: office.type, sniffed: office.sniffed };
    }
    return { type: 'zip', sniffed: { ext: 'zip', mime: 'application/zip' } };
  }
  if (isCsv(buf)) return { type: 'excel', sniffed: { ext: 'csv', mime: 'text/csv' } };
  return null;
}

/** Checks a hand-in file against what the task allows, and stores it. */
export async function saveWorkFile(buf: Buffer, allowed: FileType[]): Promise<string> {
  if (buf.length === 0) throw badRequest('That file is empty.');
  if (isOldOffice(buf)) {
    throw badRequest('That is an old Office format (.xls, .doc or .ppt). Save it as .xlsx, .docx or .pptx and upload it again.');
  }
  const found = sniffWorkFile(buf);
  if (!found || !allowed.includes(found.type)) {
    throw badRequest(`This task takes ${describeFileTypes(allowed)}.`);
  }
  if (buf.toString('latin1').includes('vbaProject.bin')) {
    throw badRequest('That file has macros in it, which are not allowed. Save it without macros and upload it again.');
  }
  const limit = FILE_LIMITS[found.type];
  if (buf.length > limit) throw badRequest(`Keep it under ${Math.round(limit / MB)} MB.`);

  // PDFs, pictures and videos are kept as before; the rest as work files.
  if (found.type === 'pdf') return saveTenantAsset('resume', buf);
  if (found.type === 'image') return saveTenantAsset('photo', buf);
  if (found.type === 'video') return saveTenantAsset('video', buf);
  return storeFile('work', found.sniffed, buf);
}

/** The kind of file an address we handed out is, from its extension. */
export function fileTypeOfUrl(url: string): FileType | null {
  const ext = url.split('.').pop()?.toLowerCase();
  if (ext === 'pdf') return 'pdf';
  if (ext === 'png' || ext === 'jpg' || ext === 'webp') return 'image';
  if (ext === 'xlsx' || ext === 'csv') return 'excel';
  if (ext === 'docx') return 'word';
  if (ext === 'pptx') return 'powerpoint';
  if (ext === 'mp4' || ext === 'webm' || ext === 'mov') return 'video';
  if (ext === 'zip') return 'zip';
  return null;
}
