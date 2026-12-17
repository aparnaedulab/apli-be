import { describe, expect, it } from 'vitest';
import { companyReadiness, measureAreas, nextStep, overall, type Evidence } from '../src/modules/practice/measured.js';

const none: Evidence = { practice: [], mocks: [], starting: null, gd: [], learn: [], simChecks: [] };
const answers = (section: string, right: number, wrong: number) => [
  ...Array.from({ length: right }, () => ({ section, correct: true })),
  ...Array.from({ length: wrong }, () => ({ section, correct: false })),
];

describe('readiness from results', () => {
  it('leaves an area unmeasured rather than guessing', () => {
    const areas = measureAreas(none);
    expect(areas.every((a) => a.score === null)).toBe(true);
    expect(overall(areas)).toBeNull();
    // With nothing measured, the first step is a test that measures something.
    expect(nextStep(areas, null).to).toBe('/student/practice?mode=MIXED');
  });

  it('gives no overall number from a single area', () => {
    expect(overall(measureAreas({ ...none, simChecks: [0] }))).toBeNull();
    expect(overall(measureAreas({ ...none, simChecks: [0], gd: [80] }))).toBe(40);
  });

  it('needs ten aptitude answers, and counts only the latest', () => {
    expect(measureAreas({ ...none, practice: answers('QUANT', 9, 0) })[0]!.score).toBeNull();
    const a = measureAreas({ ...none, practice: [...answers('QUANT', 7, 3), ...answers('VERBAL', 0, 100)] })[0]!;
    // The newest 50 aptitude answers: 7 right of 50.
    expect(a.score).toBe(14);
  });

  it('builds subject knowledge from mocks, the starting test and technical practice, each counted once', () => {
    const s = measureAreas({ ...none, mocks: [80, 60], starting: 40, practice: answers('TECHNICAL', 5, 5) })[1]!;
    expect(s.score).toBe(Math.round((70 + 40 + 50) / 3));
    expect(s.basis).toContain('2 mock tests');
  });

  it('never measures Interview yet, and never sends the student to it as the next step', () => {
    const areas = measureAreas({ ...none, practice: answers('QUANT', 10, 0), mocks: [50], gd: [70], simChecks: [90] });
    expect(areas.find((a) => a.key === 'interview')!.score).toBeNull();
    expect(overall(areas)).toBe(Math.round((100 + 50 + 70 + 90) / 4));
    expect(nextStep(areas, null).to).toBe('/student/mock-tests');
  });

  it('puts a round in the coming week first', () => {
    expect(nextStep(measureAreas(none), { company: 'Acme', to: '/student/prepare#rounds' }).title).toBe('Prepare for Acme');
  });

  it('rates a company on what its rounds test, plus the skills it asks for', () => {
    const areas = measureAreas({ ...none, practice: answers('QUANT', 8, 2), mocks: [60] });
    const c = companyReadiness(areas, {
      jobId: 'j',
      company: 'Acme',
      role: 'Analyst',
      applied: false,
      roundTypes: ['MCQ_TEST', 'LIVE_INTERVIEW'],
      skills: ['Excel', 'SQL'],
      mySkills: new Set(['excel']),
    });
    expect(c.parts.map((p) => p.label)).toEqual(['Aptitude', 'Subject knowledge', 'Interview', 'Communication', 'Skills they ask for']);
    expect(c.score).toBe(Math.round((80 + 60 + 50) / 3));
    expect(c.unmeasured).toEqual(['Interview', 'Communication']);
    expect(c.missingSkills).toEqual(['SQL']);
  });
});
