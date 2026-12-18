/**
 * Practice that adapts its difficulty.
 *
 * Every question is level 1, 2 or 3. A student has a level in each topic,
 * worked out from their latest answers there: four right in their last five
 * moves them up, fewer than half right moves them down. Each practice set is
 * then drawn at their level, topping up from the nearest levels when the bank
 * runs short.
 *
 * The level is the student's own, never compared with anyone's. Pure, so the
 * rule can be tested without a database.
 */

export const LEVELS = [1, 2, 3] as const;
export type Level = (typeof LEVELS)[number];

/** How many of the latest answers in a topic decide the level. */
export const WINDOW = 5;
/** Right answers in the window that move a student up. */
export const UP_AT = 4;

export interface LevelAnswer {
  correct: boolean;
}

const clamp = (n: number): Level => (Math.min(3, Math.max(1, Math.round(n))) as Level);

/**
 * The level a student is at in one topic, from their answers there, oldest
 * first. Walks the answers in windows so the level moves step by step, as it
 * did while they practised.
 */
export function levelFor(answers: LevelAnswer[]): Level {
  let level: Level = 1;
  let window: LevelAnswer[] = [];
  for (const a of answers) {
    window.push(a);
    if (window.length < WINDOW) continue;
    const right = window.filter((w) => w.correct).length;
    if (right >= UP_AT) level = clamp(level + 1);
    else if (right < WINDOW / 2) level = clamp(level - 1);
    window = [];
  }
  return level;
}

/** How far into the current window they are, for "3 more answers to the next check". */
export function untilNextCheck(answers: LevelAnswer[]): number {
  return WINDOW - (answers.length % WINDOW);
}

/**
 * Pick `n` questions at a level: questions not yet answered right first, then
 * the rest, then the nearest levels when there are not enough. Shuffled within
 * each group by the given shuffle, so a session is not the same every time.
 */
export function pickAtLevel<Q extends { id: string; difficulty: number }>(
  pool: Q[],
  level: Level,
  n: number,
  answeredRight: Set<string>,
  shuffle: <T>(xs: T[]) => T[],
): Q[] {
  const byDistance = [0, 1, 2].flatMap((d) => {
    const at = pool.filter((q) => Math.abs(clamp(q.difficulty) - level) === d);
    // Easier before harder at the same distance: a level 2 student short of
    // level 2 questions gets level 1 before level 3.
    const lower = at.filter((q) => q.difficulty <= level);
    const higher = at.filter((q) => q.difficulty > level);
    return [lower, higher].flatMap((group) => [
      ...shuffle(group.filter((q) => !answeredRight.has(q.id))),
      ...shuffle(group.filter((q) => answeredRight.has(q.id))),
    ]);
  });
  return byDistance.slice(0, n);
}
