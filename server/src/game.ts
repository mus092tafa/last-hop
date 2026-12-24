// The running game: which level is being played, its machines, its terminals, and switching between levels.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { goalsIn, unlocked } from '../../shared/goals.ts';
import type { Roadmap, ServerMsg } from '../../shared/protocol.ts';
import { startLevel } from './compose.ts';
import { Engine } from './engine.ts';
import type { Level } from './level.ts';
import { ProgressStore } from './progress.ts';
import { DockerSource } from './sources/docker.ts';
import { DockerTerminals } from './sources/dockerTerminal.ts';
import { SimSource } from './sources/sim.ts';

export class Game {
  level: Level;
  engine: Engine;
  readonly progress: ProgressStore;
  private terminals: DockerTerminals | null = null;
  private busy = false;
  private loading: Extract<ServerMsg, { type: 'level-loading' }> | null = null;

  constructor(
    private levels: Level[],
    private roadmap: Roadmap,
    private mode: 'sim' | 'docker',
    /** Folder for generated files (.netgame). */
    private dataDir: string,
    private broadcast: (msg: ServerMsg) => void,
    first?: string,
  ) {
    this.progress = new ProgressStore(
      join(dataDir, 'progress.json'),
      new Map(levels.map((l) => [l.id, l.target_connections?.length ?? 0])),
      (progress) => broadcast({ type: 'progress', progress }),
    );
    const id = first ?? this.remembered();
    this.level = levels.find((l) => l.id === id) ?? levels[0];
    this.engine = this.build(this.level);
  }

  /** The level played last is remembered, so a restart continues there. */
  private get file() {
    return join(this.dataDir, 'level');
  }
  private remembered() {
    try {
      return readFileSync(this.file, 'utf8').trim();
    } catch {
      return undefined;
    }
  }

  private build(level: Level): Engine {
    // Messages from a level that was left (a poll still in flight) must not reach the browser.
    const send = (m: ServerMsg) => {
      if (this.engine !== undefined && this.engine !== engine) return;
      this.broadcast(m);
      const targets = level.target_connections ?? [];
      const done = unlocked(targets, goalsIn(targets, m), this.progress.level(level.id).done);
      if (done.length) this.progress.done(level.id, done);
    };
    const source = this.mode === 'docker' ? new DockerSource(level) : new SimSource(level);
    const engine: Engine = new Engine(level, source, send);
    if (this.mode === 'docker') {
      this.terminals = new DockerTerminals(level, (c, s, p) => engine.findEdge(c, s, p), {
        output: (tab, text) => send({ type: 'term', tab, text }),
        command: (cmd) => void engine.terminalActivity(cmd),
        prompt: () => void engine.terminalActivity(),
      });
      engine.setTerminals(this.terminals);
    }
    return engine;
  }

  /** Brings up the first level. The browser can already connect meanwhile. */
  async start() {
    await this.load(this.level, false);
  }

  /** What a browser gets when it connects. */
  greet(): ServerMsg[] {
    const known: ServerMsg[] = [{ type: 'roadmap', roadmap: this.roadmap }, { type: 'progress', progress: this.progress.data }];
    if (this.loading) return [...known, this.engine.snapshot(), this.loading];
    return [...known, this.engine.snapshot(), ...this.engine.greet()];
  }

  /** Plays a level from the start (also the current one: that resets its machines). `retry`: a new attempt at the score. */
  async play(id: string, retry = false) {
    const level = this.levels.find((l) => l.id === id);
    if (!level || this.busy) return;
    // The old engine must be silent first, or what it still sees would count for the new attempt.
    if (retry) {
      this.engine.stop();
      this.progress.retry(id);
    }
    await this.load(level, true);
  }

  private async load(level: Level, fresh: boolean) {
    if (this.busy) return;
    this.busy = true;
    this.loading = { type: 'level-loading', id: level.id, title: level.title };
    this.broadcast(this.loading);
    this.engine.stop();
    this.terminals?.closeAll();
    try {
      if (this.mode === 'docker') await startLevel(level, join(this.dataDir, 'compose.json'), fresh);
      this.level = level;
      this.engine = this.build(level);
      await this.engine.poll();
      this.loading = null;
      this.engine.start(1000);
      this.greet().forEach((m) => this.broadcast(m));
      mkdirSync(dirname(this.file), { recursive: true });
      writeFileSync(this.file, level.id);
    } catch (err) {
      const error = (err as Error).message;
      console.error(`Could not start level ${level.id}: ${error}`);
      this.loading = { ...this.loading!, error };
      this.broadcast(this.loading);
    } finally {
      this.busy = false;
    }
  }

  stop() {
    this.engine.stop();
    this.terminals?.closeAll();
  }
}
