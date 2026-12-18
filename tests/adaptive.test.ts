import { describe, expect, it } from 'vitest';
import { db } from './setup.js';
import { makeBatch, makeCollege, makeStudent } from './factories.js';
import { levelFor, pickAtLevel, untilNextCheck } from '../src/modules/practice/adaptive.js';
import { answerQuestion, startSession } from '../src/modules/practice/practice.service.js';

/** Practice that adapts: four right in five moves up a level, under half moves down. */

const answers = (pattern: string) => [...pattern].map((c) => ({ correct: c === '1' }));
const same = <T,>(xs: T[]) => xs;

describe('the level rule', () => {
  it('starts at 1, steps up and down one level per five answers, and stays within 1 to 3', () => {
    expect(levelFor([])).toBe(1);
    expect(levelFor(answers('1111'))).toBe(1); // not five yet
    expect(levelFor(answers('11110'))).toBe(2);
    expect(levelFor(answers('11110' + '11111'))).toBe(3);
    expect(levelFor(answers('11110' + '11111' + '11111'))).toBe(3);
    expect(levelFor(answers('11111' + '11111' + '00100'))).toBe(2);
    expect(levelFor(answers('11111' + '11100'))).toBe(2); // three of five holds
    expect(levelFor(answers('00000'))).toBe(1);
    expect(untilNextCheck(answers('111'))).toBe(2);
  });

  it('picks at the level first, unanswered first, then the nearest levels, easier before harder', () => {
    const pool = [
      { id: 'a1', difficulty: 1 },
      { id: 'b2', difficulty: 2 },
      { id: 'c2', difficulty: 2 },
      { id: 'd3', difficulty: 3 },
    ];
    expect(pickAtLevel(pool, 2, 4, new Set(['b2']), same).map((q) => q.id)).toEqual(['c2', 'b2', 'a1', 'd3']);
    expect(pickAtLevel(pool, 3, 2, new Set(), same).map((q) => q.id)).toEqual(['d3', 'b2']);
  });
});

describe('practice sessions at the student’s level', () => {
  it('serves a topic at level 1, then level 2 once they get four in five right', async () => {
    const college = await makeCollege();
    const batch = await makeBatch(college.id);
    const { candidate } = await makeStudent(batch.id, { collegeId: college.id });
    const topic = `Adaptive ${Date.now()}`;
    const make = (difficulty: number, i: number) =>
      db.aptitudeQuestion.create({ data: { section: 'QUANT', topic, difficulty, stem: `Q${difficulty}.${i}`, options: ['a', 'b'], answerIndex: 0 } });
    for (const d of [1, 2, 3]) for (let i = 0; i < 6; i++) await make(d, i);

    const first = await startSession(candidate.id, undefined, { mode: 'TOPIC', topic });
    expect(first.level).toBe(1);
    expect(first.questions.slice(0, 6).every((q) => q.difficulty === 1)).toBe(true);

    let last;
    for (const q of first.questions.slice(0, 5)) last = await answerQuestion(candidate.id, undefined, { questionId: q.id, chosenIndex: 0 });
    expect(last!.levelBefore).toBe(1);
    expect(last!.level).toBe(2);

    const next = await startSession(candidate.id, undefined, { mode: 'TOPIC', topic });
    expect(next.level).toBe(2);
    expect(next.questions.slice(0, 6).every((q) => q.difficulty === 2)).toBe(true);
  });
});
