// The player's results, kept in .netgame/progress.json so that every browser shows the same ones.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { LevelProgress, Profile, Progress } from '../../shared/protocol.ts';
import { levelScore } from '../../shared/score.ts';

const PROFILE: Profile = { name: '', headline: '', about: '', contact: '' };
const LIMIT: Record<keyof Profile, number> = { name: 80, headline: 120, about: 1000, contact: 200 };

export class ProgressStore {
  data: Progress = { levels: {}, profile: { ...PROFILE } };

  constructor(
    private file: string,
    /** Level id → number of tasks. */
    private tasks: Map<string, number>,
    private changed: (p: Progress) => void,
  ) {
    let text: string;
    try {
      text = readFileSync(file, 'utf8');
    } catch {
      return; // first time
    }
    try {
      const d = JSON.parse(text) as Partial<Progress>;
      this.data = { levels: d.levels ?? {}, profile: { ...PROFILE, ...d.profile } };
    } catch {
      // Never overwrite results that can't be read: keep them for a look.
      renameSync(file, `${file}.broken`);
      console.error(`${file} is damaged. It was kept as progress.json.broken, and a new one is started.`);
    }
  }

  level(id: string): LevelProgress {
    return this.data.levels[id] ?? { done: [], hints: [], best: 0 };
  }

  private set(id: string, p: LevelProgress) {
    const n = this.tasks.get(id)!;
    p.best = Math.max(p.best, levelScore(n, p));
    if (!p.finishedAt && p.done.length >= n) p.finishedAt = Date.now();
    this.data = { ...this.data, levels: { ...this.data.levels, [id]: p } };
    this.save();
  }

  private save() {
    mkdirSync(dirname(this.file), { recursive: true });
    // Through a second file, so a crash can't leave half a file behind.
    writeFileSync(`${this.file}.tmp`, JSON.stringify(this.data, null, 2));
    renameSync(`${this.file}.tmp`, this.file);
    this.changed(this.data);
  }

  private valid(id: string, tasks: unknown): number[] {
    const n = this.tasks.get(id) ?? 0;
    return Array.isArray(tasks) ? [...new Set(tasks)].filter((i): i is number => Number.isInteger(i) && i >= 0 && i < n) : [];
  }

  done(id: string, tasks: number[]) {
    const p = this.level(id);
    const more = this.valid(id, tasks).filter((i) => !p.done.includes(i));
    if (more.length) this.set(id, { ...p, done: [...p.done, ...more] });
  }

  /** Looking at the command of a task that is already done costs nothing. */
  hint(id: string, task: number) {
    const p = this.level(id);
    if (this.valid(id, [task]).length && !p.done.includes(task) && !p.hints.includes(task)) this.set(id, { ...p, hints: [...p.hints, task] });
  }

  /** A new attempt: the best score and the finish date stay. */
  retry(id: string) {
    if (this.data.levels[id]) this.set(id, { ...this.level(id), done: [], hints: [] });
  }

  profile(p: Partial<Profile>) {
    const text = (k: keyof Profile) => String(p?.[k] ?? '').slice(0, LIMIT[k]);
    this.data = { ...this.data, profile: { name: text('name'), headline: text('headline'), about: text('about'), contact: text('contact') } };
    this.save();
  }

  /** Older versions always showed the command, so those tasks count as done with it. */
  import(done: Record<string, number[]>) {
    for (const [id, tasks] of Object.entries(done ?? {})) {
      const mine = this.valid(id, tasks);
      if (mine.length && !this.data.levels[id]) this.set(id, { done: mine, hints: mine, best: 0 });
    }
  }
}
