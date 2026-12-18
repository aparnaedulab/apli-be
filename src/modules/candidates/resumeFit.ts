import type { LoadedProfile } from './candidate.service.js';
import type { ResumeBuild } from './resume.js';

/**
 * How well one version of a resume fits one role, and how readable it is to
 * hiring software (an applicant tracking system, "ATS").
 *
 * Read against exactly what the version prints - its headline, summary,
 * chosen skills, and the wording it gives each entry - so a change in the
 * builder shows here straight away. Rules, not AI: the same resume and role
 * always give the same answer, and it never invents a skill the student does
 * not have. Missing words are things to add only if they are true.
 */

/** Words too common to tell one role from another. */
const STOP = new Set(
  `a an and are as at be by for from has have in into is it its of on or our the their this to was we will with you your
  who what when where which while can able must should would may also all any each more most other some such than then
  them they these those very just only over under about after before between both during own same few how why not no nor
  job role roles team work working company candidate candidates applicant applicants position opportunity looking
  experience year years good strong excellent great knowledge skills skill ability understanding including etc using use
  new well across within help join day days time part full fresher freshers graduate graduates required preferred plus
  responsibilities requirements qualification qualifications eligible eligibility apply interested please per
  prepare matters ensure support manage assist provide make get like need needs want wants based related etc. along`.split(/\s+/),
);

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9+#.\s-]/g, ' ');
const tokens = (s: string) =>
  norm(s)
    .split(/\s+/)
    .map((w) => w.replace(/^[.-]+|[.-]+$/g, ''))
    .filter((w) => w.length > 2 && !STOP.has(w) && !/^\d+$/.test(w));

/** The words a role's text leans on: most repeated first, at most `n`. */
export function keywordsOf(text: string, n = 12): string[] {
  const count = new Map<string, number>();
  for (const w of tokens(text)) count.set(w, (count.get(w) ?? 0) + 1);
  return [...count.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, n)
    .map(([w]) => w);
}

/** Whether a phrase appears in a text, as whole words. */
export function mentions(text: string, phrase: string): boolean {
  const p = norm(phrase).trim().replace(/\s+/g, ' ');
  if (!p) return false;
  const escaped = p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^a-z0-9])${escaped}($|[^a-z0-9])`).test(norm(text).replace(/\s+/g, ' '));
}

export interface PrintedResume {
  headline: string;
  summary: string;
  skills: string[];
  /** Each experience and project as printed: its id, title and wording. */
  entries: { id: string; kind: 'experience' | 'project'; title: string; text: string }[];
  education: string;
  hasEmail: boolean;
  hasPhone: boolean;
  layout: NonNullable<ResumeBuild['layout']>;
  sections: string[];
}

/** What a version of the resume prints, as text. Mirrors renderResume's choices. */
export function printed(profile: LoadedProfile, build: ResumeBuild): PrintedResume {
  const hidden = new Set(build.hide ?? []);
  const sections = build.sections?.length ? build.sections : ['summary', 'education', 'experience', 'projects', 'skills'];
  const edits = build.edits ?? {};
  const own = new Map(profile.skills.map((s) => [s.skill.name.toLowerCase(), s.skill.name]));
  const skills = sections.includes('skills')
    ? (build.skills?.length
        ? build.skills.map((n) => own.get(n.toLowerCase())).filter((n): n is string => Boolean(n))
        : profile.skills.map((s) => s.skill.name)
      ).filter((n) => !hidden.has(n))
    : [];
  const wording = (id: string, description: string | null) => {
    const lines = (edits[id]?.lines ?? []).map((l) => l.trim()).filter(Boolean);
    return lines.length ? lines.join(' ') : (description ?? '');
  };
  const entries: PrintedResume['entries'] = [
    ...(sections.includes('experience') ? profile.experiences.filter((x) => !hidden.has(x.id)) : []).map((x) => ({
      id: x.id,
      kind: 'experience' as const,
      title: `${edits[x.id]?.title || x.title}, ${x.organisation}`,
      text: wording(x.id, x.description),
    })),
    ...(sections.includes('projects') ? profile.projects.filter((p) => !hidden.has(p.id)) : []).map((p) => ({
      id: p.id,
      kind: 'project' as const,
      title: edits[p.id]?.title || p.title,
      text: wording(p.id, p.description),
    })),
  ];
  return {
    headline: (build.headline || profile.headline || '').trim(),
    summary: sections.includes('summary') ? (build.summary ?? '').trim() : '',
    skills,
    entries,
    education: sections.includes('education')
      ? profile.educations.filter((e) => !hidden.has(e.id)).map((e) => `${e.degree} ${e.institution}`).join(' ')
      : '',
    hasEmail: Boolean(profile.user.email),
    hasPhone: Boolean(profile.phone),
    layout: build.layout ?? 'classic',
    sections,
  };
}

export interface RoleText {
  title: string;
  company: string;
  description: string;
  /** The skills the role lists, and whether each is required. */
  skills: { name: string; required: boolean }[];
}

export interface Check {
  ok: boolean;
  label: string;
  fix: string | null;
}

/** Pure: how a printed resume reads against one role. */
export function fitFor(r: PrintedResume, role: RoleText, profileSkills: string[]) {
  const all = [r.headline, r.summary, r.skills.join(' '), ...r.entries.map((e) => `${e.title} ${e.text}`), r.education].join(' \n ');

  const skills = role.skills.map((s) => ({
    name: s.name,
    required: s.required,
    onResume: mentions(all, s.name),
    // On their profile but left off this version: the easiest win there is.
    onProfile: profileSkills.some((p) => p.toLowerCase() === s.name.toLowerCase()),
  }));

  const skillWords = new Set(role.skills.flatMap((s) => tokens(s.name)));
  const keywords = keywordsOf(`${role.title} ${role.title} ${role.description}`)
    .filter((k) => !skillWords.has(k))
    .map((word) => ({ word, onResume: mentions(all, word) }));

  // Each entry, by how many of the role's words it carries: the ones to put forward.
  const wanted = [...role.skills.map((s) => s.name), ...keywords.map((k) => k.word)];
  const entries = r.entries
    .map((e) => ({ id: e.id, kind: e.kind, title: e.title, matches: wanted.filter((w) => mentions(`${e.title} ${e.text}`, w)) }))
    .sort((a, b) => b.matches.length - a.matches.length);

  const measured = [...skills.map((s) => (s.required ? [s.onResume, s.onResume] : [s.onResume])).flat(), ...keywords.map((k) => k.onResume)];
  const score = measured.length ? Math.round((100 * measured.filter(Boolean).length) / measured.length) : null;

  const checks: Check[] = [
    {
      ok: r.layout !== 'sidebar',
      label: 'One column',
      fix: r.layout === 'sidebar' ? 'Hiring software can read two columns out of order. Use Classic or Compact for online applications.' : null,
    },
    {
      ok: r.hasEmail && r.hasPhone,
      label: 'Email and phone at the top',
      fix: r.hasPhone ? null : 'Add your phone number to your profile, so it prints at the top.',
    },
    {
      ok: Boolean(r.headline),
      label: 'A headline naming the role',
      fix: r.headline ? null : `Put "${role.title}" (or close to it) as this version's role.`,
    },
    {
      ok: r.sections.includes('skills') && r.skills.length > 0,
      label: 'A skills section',
      fix: r.sections.includes('skills') && r.skills.length ? null : 'Hiring software looks for a section called Skills. Keep it in.',
    },
    {
      ok: r.sections.includes('education'),
      label: 'Education included',
      fix: r.sections.includes('education') ? null : 'Campus roles screen on your degree first. Keep Education in.',
    },
    {
      ok: r.entries.length > 0,
      label: 'At least one project or internship',
      fix: r.entries.length ? null : 'Add a project or an internship to your profile: it is what shows you can do the work.',
    },
  ];
  // Always true for a resume made here: plain text, standard headings, no tables or pictures.
  checks.push({ ok: true, label: 'Plain text, standard headings, no tables or pictures', fix: null });

  return {
    role: { title: role.title, company: role.company },
    score,
    skills,
    keywords,
    entries,
    checks,
    /** A starting point for a version tuned to this role. */
    suggested: {
      headline: role.title,
      // The role's skills they have, first; then the rest of theirs.
      skills: [
        ...profileSkills.filter((p) => role.skills.some((s) => s.name.toLowerCase() === p.toLowerCase())),
        ...profileSkills.filter((p) => !role.skills.some((s) => s.name.toLowerCase() === p.toLowerCase())),
      ],
      name: `${role.company} - ${role.title}`.slice(0, 80),
      layout: r.layout === 'sidebar' ? ('classic' as const) : r.layout,
    },
  };
}
