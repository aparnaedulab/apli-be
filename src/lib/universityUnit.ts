/**
 * The university's own departments and sub-centres.
 *
 * Students on the university's campus study under no affiliated college. They
 * still need a placement cell, job postings, drives and grievances, so the
 * university adds each campus unit - "SPPU – University Departments", say - as
 * a college of this type in Setup. Everything that works for a college then
 * works for it; these helpers only let screens show it as the university's
 * own rather than as one more affiliated college.
 */
export const UNIVERSITY_UNIT_TYPE = 'University department';

/** Select this beside a college to tell its kind. */
export const UNIT_SELECT = { collegeType: { select: { name: true } } } as const;

export const isUniversityUnit = (college: { collegeType?: { name: string } | null } | null | undefined): boolean =>
  college?.collegeType?.name.trim().toLowerCase() === UNIVERSITY_UNIT_TYPE.toLowerCase();
