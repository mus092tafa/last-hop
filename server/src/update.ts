// Looks for a newer version on the main branch, and downloads it when the player says so.
// The installer makes the game's folder with `git clone`, so git does the work. After a download the server
// exits with RESTART: the launcher (bin/netgame.mjs) then installs what's new and starts the game again.
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { UpdateInfo } from '../../shared/protocol.ts';

export const RESTART = 75;
const BRANCH = 'main';
const REMOTE = `refs/remotes/origin/${BRANCH}`;
/** A page that is opened again soon after a check doesn't need another one. */
const FRESH_MS = 10 * 60_000;

export class Updater {
  info: UpdateInfo = { state: 'none' };
  private checkedAt = -Infinity;
  private checking: Promise<void> | null = null;

  constructor(
    private root: string,
    private changed: (info: UpdateInfo) => void,
    /** False when nobody would start the game again (e.g. `npm run dev`). */
    private canRestart: boolean,
  ) {}

  /** Every time the game is opened. Without internet, or in a folder that isn't a clone, nothing happens. */
  check(force = false): Promise<void> {
    if (process.env.NETGAME_NO_UPDATE_CHECK || this.info.state === 'installing') return Promise.resolve();
    if (!force && Date.now() - this.checkedAt < FRESH_MS) return this.checking ?? Promise.resolve();
    this.checkedAt = Date.now();
    this.checking = this.look().then((info) => this.set(info), () => {}).finally(() => (this.checking = null));
    return this.checking;
  }

  /** Downloads the version the player was told about. True when the game has to restart. */
  async install(): Promise<boolean> {
    const { state, id, blocked } = this.info;
    if ((state !== 'available' && state !== 'error') || !id || blocked) return false;
    const before = this.info;
    this.set({ ...before, state: 'installing', text: undefined });
    try {
      // npm rewrites this file by itself, and that must not stop an update.
      if ((await this.edited()).includes('package-lock.json')) await this.git('checkout', '--', 'package-lock.json');
      await this.git('merge', '--ff-only', '--quiet', id);
      return true;
    } catch (e) {
      this.set({ ...before, state: 'error', text: (e as Error).message });
      return false;
    }
  }

  private set(info: UpdateInfo) {
    this.info = info;
    this.changed(info);
  }

  private async look(): Promise<UpdateInfo> {
    if (!existsSync(join(this.root, '.git'))) return { state: 'none' };
    // Somebody who works on another branch knows what they're doing.
    if ((await this.git('rev-parse', '--abbrev-ref', 'HEAD')) !== BRANCH) return { state: 'none' };
    await this.git('fetch', '--quiet', '--no-tags', 'origin', `+refs/heads/${BRANCH}:${REMOTE}`);
    const count = Number(await this.git('rev-list', '--count', `HEAD..${REMOTE}`));
    if (!count) return { state: 'none' };
    const id = await this.git('rev-parse', REMOTE);
    const changes = (await this.git('log', '--format=%s', '-n', '8', `HEAD..${REMOTE}`)).split('\n');
    const own = (await this.edited()).some((f) => f !== 'package-lock.json') || (await this.git('rev-list', '--count', `${REMOTE}..HEAD`)) !== '0';
    const blocked = own ? 'This copy of the game has changes of its own, so it can\'t update by itself. Use `git pull` in its folder.'
      : !this.canRestart ? 'Stop the game, run `git pull` in its folder, and start it again.' : undefined;
    return { state: 'available', id, count, changes, blocked };
  }

  /** Files of the game that were changed on this computer. */
  private async edited(): Promise<string[]> {
    return (await this.git('diff', '--name-only', 'HEAD')).split('\n').filter(Boolean);
  }

  private git(...args: string[]): Promise<string> {
    return new Promise((done, fail) =>
      execFile('git', args, {
        cwd: this.root, timeout: 60_000, windowsHide: true, encoding: 'utf8',
        // Never ask for a password: this runs in the background.
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND ?? 'ssh -o BatchMode=yes' },
      }, (err, stdout, stderr) => (err ? fail(new Error(stderr.trim() || err.message)) : done(stdout.trim()))));
  }
}
