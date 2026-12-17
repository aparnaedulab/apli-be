import type { CompanyStatus, Prisma } from '@prisma/client';

/**
 * The conversation about one company's sign-up, oldest first: every decision
 * Apli.ai made (with the message the company was sent) and every time the
 * company sent its details again (with what it changed and its note).
 *
 * Kept on the company as JSON because it is read whole, with the company, and
 * never queried across companies.
 */
export interface ReviewEntry {
  at: string;
  kind: 'decision' | 'resubmitted';
  byName: string;
  /** decision: the status it was moved to */
  status?: CompanyStatus;
  /** decision: what the company was told; resubmitted: their note */
  message?: string | null;
  /** resubmitted: labels of the fields they changed */
  changed?: string[];
}

export function readLog(value: Prisma.JsonValue | null | undefined): ReviewEntry[] {
  return Array.isArray(value) ? (value as unknown as ReviewEntry[]) : [];
}

/** The log with one entry added, ready to store. At most 100 are kept. */
export function withEntry(value: Prisma.JsonValue | null | undefined, entry: Omit<ReviewEntry, 'at'>): Prisma.InputJsonValue {
  const next = [...readLog(value), { at: new Date().toISOString(), ...entry }];
  return next.slice(-100) as unknown as Prisma.InputJsonValue;
}

/**
 * Which decisions make sense from where a company stands. "On hold" is for a
 * company still being reviewed; a rejection is final unless a reviewer
 * verifies it after all.
 */
export const NEXT: Record<CompanyStatus, CompanyStatus[]> = {
  PENDING: ['VERIFIED', 'ON_HOLD', 'REJECTED'],
  ON_HOLD: ['VERIFIED', 'REJECTED'],
  REJECTED: ['VERIFIED'],
  VERIFIED: ['SUSPENDED'],
  SUSPENDED: ['VERIFIED'],
};
