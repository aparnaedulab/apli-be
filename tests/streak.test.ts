import { describe, expect, it } from 'vitest';
import { db } from './setup.js';
import { makeBatch, makeCollege, makeStudent } from './factories.js';
import { dayOf, setGoal, streakFor, streakFrom } from '../src/modules/candidates/streak.js';

/** Private streaks: days practised in a row, from what is already recorded. */

describe('private streaks', () => {
  it('counts runs, keeps today open, and lays out the week', () => {
    // Thursday 2027-01-14; practised Mon-Wed and the Friday before.
    const days = new Set(['2027-01-08', '2027-01-11', '2027-01-12', '2027-01-13']);
    const s = streakFrom(days, '2027-01-14', 4);
    expect(s.current).toBe(3);
    expect(s.practisedToday).toBe(false);
    expect(s.keepGoing).toBe(true);
    expect(s.longest).toBe(3);
    expect(s.week.map((d) => d.label)).toEqual(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
    expect(s.weekDone).toBe(3);
    expect(s.week[4]!.future).toBe(true);

    expect(streakFrom(new Set([...days, '2027-01-14']), '2027-01-14', null).current).toBe(4);
    // A missed day ends the run.
    expect(streakFrom(days, '2027-01-15', null).current).toBe(0);
  });

  it('uses India time for the day', () => {
    expect(dayOf(new Date('2027-01-14T19:00:00Z'))).toBe('2027-01-15'); // 12:30 am IST
    expect(dayOf(new Date('2027-01-14T18:00:00Z'))).toBe('2027-01-14'); // 11:30 pm IST
  });

  it('reads practice from the record and keeps the goal', async () => {
    const college = await makeCollege();
    const batch = await makeBatch(college.id);
    const { candidate } = await makeStudent(batch.id, { collegeId: college.id });
    const q = await db.aptitudeQuestion.create({
      data: { section: 'QUANT', topic: 'Percentages', stem: 'Ten percent of 50?', options: ['5', '10'], answerIndex: 0 },
    });
    const now = new Date('2027-01-14T08:00:00Z');
    const at = (daysAgo: number) => new Date(now.getTime() - daysAgo * 86_400_000);
    await db.aptitudeAttempt.createMany({
      data: [0, 1, 1, 2, 5].map((d) => ({ candidateId: candidate.id, questionId: q.id, chosenIndex: 0, correct: true, createdAt: at(d) })),
    });
    await setGoal(candidate.id, 5);
    const s = await streakFor(candidate.id, now);
    expect(s.current).toBe(3);
    expect(s.totalDays).toBe(4);
    expect(s.goal).toBe(5);
  });
});
