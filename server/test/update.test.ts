import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { UpdateInfo } from '../../shared/protocol.ts';
import { Updater } from '../src/update.ts';

// A "GitHub" and a player's copy, made the way the installer does it.
const dir = mkdtempSync(join(tmpdir(), 'lasthop-update-'));
const hub = join(dir, 'hub');
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=Kim', '-c', 'user.email=kim@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();
const publish = (title: string, files: Record<string, string>) => {
  for (const [f, text] of Object.entries(files)) writeFileSync(join(hub, f), text);
  git(hub, 'add', '-A');
  git(hub, 'commit', '-q', '-m', title);
};
let copy = '';
let n = 0;
const updater = (canRestart = true) => {
  const seen: UpdateInfo['state'][] = [];
  return { u: new Updater(copy, (i) => seen.push(i.state), canRestart), seen };
};

beforeAll(() => {
  git(dir, 'init', '-q', '-b', 'main', hub);
  publish('First version', { 'game.txt': 'one', 'package-lock.json': '{}' });
});
beforeEach(() => {
  copy = join(dir, `copy${++n}`);
  git(dir, 'clone', '-q', '--depth', '1', pathToFileURL(hub).href, copy);
});
afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));

describe('updates', { timeout: 30_000 }, () => {
  it('says nothing when the game is up to date', async () => {
    const { u } = updater();
    await u.check();
    expect(u.info).toEqual({ state: 'none' });
    expect(await u.install()).toBe(false);
  });

  it('finds new commits on main, and installs them', async () => {
    publish('Add a level', { 'game.txt': 'two' });
    publish('Fix a typo', { 'game.txt': 'three', 'package-lock.json': '{"new":1}' });
    writeFileSync(join(copy, 'package-lock.json'), '{"npm":"was here"}');
    const { u, seen } = updater();
    await u.check();
    expect(u.info).toMatchObject({ state: 'available', count: 2, changes: ['Fix a typo', 'Add a level'], blocked: undefined });
    expect(await u.install()).toBe(true);
    expect(seen).toEqual(['available', 'installing']);
    expect(readFileSync(join(copy, 'game.txt'), 'utf8')).toBe('three');
    const again = updater();
    await again.u.check();
    expect(again.u.info.state).toBe('none');
  });

  it('never touches a copy with changes of its own', async () => {
    writeFileSync(join(copy, 'game.txt'), 'mine');
    publish('Something new', { 'game.txt': `new ${n}` });
    const { u } = updater();
    await u.check();
    expect(u.info.blocked).toMatch(/changes of its own/);
    expect(await u.install()).toBe(false);
    expect(readFileSync(join(copy, 'game.txt'), 'utf8')).toBe('mine');
  });

  it('keeps the old version when the download fails, and explains by hand what it cannot do', async () => {
    publish('One more', { 'other.txt': 'from main' });
    const { u } = updater();
    await u.check();
    writeFileSync(join(copy, 'other.txt'), 'in the way');
    expect(await u.install()).toBe(false);
    expect(u.info).toMatchObject({ state: 'error', text: expect.stringMatching(/other\.txt/) });
    const dev = updater(false);
    await dev.u.check();
    expect(dev.u.info.blocked).toMatch(/git pull/);
  });

  it('stays quiet without internet, on another branch, and when it is switched off', async () => {
    publish('Yet another', { 'game.txt': `newer ${n}` });
    process.env.NETGAME_NO_UPDATE_CHECK = '1';
    const off = updater();
    await off.u.check();
    delete process.env.NETGAME_NO_UPDATE_CHECK;
    expect(off.seen).toEqual([]);
    git(copy, 'checkout', '-q', '-b', 'my-idea');
    const branch = updater();
    await branch.u.check();
    git(copy, 'checkout', '-q', 'main');
    git(copy, 'remote', 'set-url', 'origin', pathToFileURL(join(dir, 'gone')).href);
    const offline = updater();
    await offline.u.check();
    expect([branch.u.info.state, offline.u.info.state]).toEqual(['none', 'none']);
  });
});
