import { describe, expect, it } from 'vitest';
import { roleCategoryOf } from '../src/modules/jobs/roleCategory.js';

describe('the kind of role', () => {
  it("takes the company's choice over the title", () => {
    expect(roleCategoryOf({ roleCategory: 'DESIGN', title: 'Software Engineer' })).toBe('DESIGN');
  });
  it('reads older roles from the title, and calls the unclear ones Other', () => {
    expect(roleCategoryOf({ roleCategory: null, title: 'SDE Intern' })).toBe('SOFTWARE');
    expect(roleCategoryOf({ roleCategory: null, title: 'Graduate Engineer Trainee - Mechanical' })).toBe('CORE');
    expect(roleCategoryOf({ roleCategory: null, title: 'Business Analyst' })).toBe('DATA');
    expect(roleCategoryOf({ roleCategory: null, title: 'Management Trainee' })).toBe('OTHER');
    expect(roleCategoryOf({ roleCategory: 'NOT_A_KIND', title: 'Management Trainee' })).toBe('OTHER');
  });
});

describe('titles from the demo board', () => {
  it.each([
    ['Cybersecurity Analyst', 'SECURITY'],
    ['Analyst - Technology Consulting', 'CONSULTING'],
    ['Investment Banking Analyst', 'FINANCE'],
    ['Analyst - Controllers', 'FINANCE'],
    ['Audit & Assurance Associate', 'FINANCE'],
    ['Graduate Engineer - MedTech', 'CORE'],
    ['Graduate Trainee - Project Management', 'OPERATIONS'],
    ['Software Engineer - Analyst Program', 'SOFTWARE'],
    ['Business Analytics Associate', 'DATA'],
  ])('%s', (title, kind) => expect(roleCategoryOf({ roleCategory: null, title })).toBe(kind));
});
