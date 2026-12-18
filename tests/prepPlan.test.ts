import { describe, expect, it } from 'vitest';
import { db } from './setup.js';
import { makeBatch, makeCollege, makeStudent } from './factories.js';
import { areaOf, buildPlan, planView, startPlan, tickTask } from '../src/modules/practice/prepPlan.js';

/** The 60 to 90-day plan: built from the starting test, three phases, ticked by the student. */

describe('building a plan', () => {
  it('runs the right number of weeks in three phases, weakest sections first', () => {
    const basis = { sections: [{ section: 'Logical Reasoning', percent: 30 }, { section: 'Quantitative', percent: 45 }, { section: 'Verbal', percent: 80 }], overall: 50 };
    const plan = buildPlan(90, basis);
    expect(plan).toHaveLength(13);
    const phases = plan.map((w) => w.phase);
    expect(phases.indexOf('practice')).toBeGreaterThan(0);
    expect(phases.lastIndexOf('foundations')).toBeLessThan(phases.indexOf('practice'));
    expect(phases.at(-1)).toBe('interviews');
    // Week 1 is the weakest section, week 2 the next.
    expect(plan[0]!.focus).toBe('Logical Reasoning');
    expect(plan[1]!.focus).toBe('Quantitative');
    expect(plan.some((w) => w.focus === 'Verbal')).toBe(false);
    // Keys are unique, so a tick means one task.
    const keys = plan.flatMap((w) => w.tasks.map((t) => t.key));
    expect(new Set(keys).size).toBe(keys.length);
    expect(buildPlan(60, basis)).toHaveLength(9);
  });

  it('works without a starting test, and reads what a section is about', () => {
    const plan = buildPlan(60, { sections: [], overall: null });
    expect(plan.slice(0, 3).map((w) => w.focus)).toEqual(['quantitative aptitude', 'logical reasoning', 'verbal ability']);
    expect(areaOf('Data Interpretation')).toBe('quant');
    expect(areaOf('English')).toBe('verbal');
    expect(areaOf('Computer Networks')).toBe('subject');
  });
});

describe('a student’s plan', () => {
  it('starts from their starting test, ticks tasks, and starts again clean', async () => {
    const college = await makeCollege();
    const batch = await makeBatch(college.id);
    const { candidate } = await makeStudent(batch.id, { collegeId: college.id });
    const test = await db.baselineTest.create({ data: { kind: 'STARTING', title: 'Starting test' } });
    await db.baselineAttempt.create({
      data: {
        testId: test.id,
        candidateId: candidate.id,
        status: 'COMPLETED',
        score: 9,
        total: 20,
        sections: { Quantitative: { correct: 6, total: 10 }, Verbal: { correct: 3, total: 10 } },
      },
    });

    expect((await planView(candidate.id)).plan).toBeNull();
    const started = (await startPlan(candidate.id, 60)).plan!;
    expect(started.basis.sections[0]).toEqual({ section: 'Verbal', percent: 30 });
    expect(started.weeks[0]!.focus).toBe('Verbal');
    expect(started.currentWeek).toBe(1);

    const key = started.weeks[0]!.tasks[0]!.key;
    expect((await tickTask(candidate.id, key, true)).plan!.doneCount).toBe(1);
    await expect(tickTask(candidate.id, 'w99-1', true)).rejects.toThrow();
    expect((await tickTask(candidate.id, key, false)).plan!.doneCount).toBe(0);

    await tickTask(candidate.id, key, true);
    const again = (await startPlan(candidate.id, 90)).plan!;
    expect(again.days).toBe(90);
    expect(again.doneCount).toBe(0);
    await expect(startPlan(candidate.id, 45)).rejects.toThrow();

    // A week in, the plan says so.
    const later = await planView(candidate.id, new Date(Date.now() + 8 * 86_400_000));
    expect(later.plan!.currentWeek).toBe(2);
  });
});
