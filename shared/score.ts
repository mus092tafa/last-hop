// Scores and skill ratings. Used by the server (to keep the best score) and the browser (to show them).
import type { LevelProgress, LevelSummary, Progress, Roadmap } from './protocol.ts';

/** Share of a task's points that is left once its command was shown. */
export const HINT_FACTOR = 0.6;

/** 0–100: every task counts the same; a task done after seeing its command counts less. */
export function levelScore(tasks: number, p: Pick<LevelProgress, 'done' | 'hints'> | undefined): number {
  if (!p || !tasks) return 0;
  const done = p.done.filter((i) => i < tasks);
  const sum = done.reduce((n, i) => n + (p.hints.includes(i) ? HINT_FACTOR : 1), 0);
  return Math.round((100 * sum) / tasks);
}

/** Stars for a finished level. */
export const stars = (score: number) => (score >= 90 ? 3 : score >= 75 ? 2 : 1);

export interface SkillResult {
  id: string;
  name: string;
  about: string;
  /** 0–100: average best score over all levels that train it; levels not played count as 0. */
  score: number;
  finished: number;
  total: number;
  rating: 'Not started' | 'Started' | 'Basic' | 'Good' | 'Strong';
}

export const allLevels = (r: Roadmap): LevelSummary[] => r.stages.flatMap((s) => s.levels);

export function skillResults(roadmap: Roadmap, progress: Progress): SkillResult[] {
  return roadmap.skills.map((s) => {
    const levels = allLevels(roadmap).filter((l) => l.skills.includes(s.id));
    const mine = levels.map((l) => progress.levels[l.id]);
    const score = levels.length ? Math.round(mine.reduce((n, p) => n + (p?.best ?? 0), 0) / levels.length) : 0;
    const finished = mine.filter((p) => p?.finishedAt).length;
    const rating = !score ? 'Not started' : !finished ? 'Started' : score < 50 ? 'Basic' : score < 85 ? 'Good' : 'Strong';
    return { ...s, score, finished, total: levels.length, rating };
  });
}

/** Sum of the best scores, and the most there is to get. */
export function totals(roadmap: Roadmap, progress: Progress) {
  const levels = allLevels(roadmap);
  return {
    points: levels.reduce((n, l) => n + (progress.levels[l.id]?.best ?? 0), 0),
    max: levels.length * 100,
    finished: levels.filter((l) => progress.levels[l.id]?.finishedAt).length,
    levels: levels.length,
  };
}
