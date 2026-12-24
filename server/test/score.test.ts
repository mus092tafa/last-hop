import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Progress } from '../../shared/protocol.ts';
import { levelScore, skillResults, stars, totals } from '../../shared/score.ts';
import { loadLevels, loadRoadmap } from '../src/level.ts';
import { ProgressStore } from '../src/progress.ts';

const dir = resolve(import.meta.dirname, '../../levels');
const roadmap = loadRoadmap(dir, loadLevels(dir));
const file = () => join(mkdtempSync(join(tmpdir(), 'netgame-')), 'progress.json');
const store = (f = file()) => new ProgressStore(f, new Map([['a', 5], ['b', 2]]), () => {});

describe('score', () => {
  it('counts tasks done with the command shown for 60%', () => {
    expect(levelScore(5, { done: [0, 1, 2, 3, 4], hints: [] })).toBe(100);
    expect(levelScore(5, { done: [0, 1, 2, 3, 4], hints: [0] })).toBe(92);
    expect(levelScore(5, { done: [0], hints: [1] })).toBe(20);
    expect(levelScore(5, undefined)).toBe(0);
    expect([stars(100), stars(80), stars(60)]).toEqual([3, 2, 1]);
  });

  it('keeps the best score and the finish date over a new attempt', () => {
    const s = store();
    s.hint('b', 0);
    s.done('b', [0, 1]);
    const first = s.level('b');
    expect(first.best).toBe(80);
    expect(first.finishedAt).toBeTypeOf('number');
    s.retry('b');
    expect(s.level('b')).toEqual({ done: [], hints: [], best: 80, finishedAt: first.finishedAt });
    s.done('b', [0, 1]);
    expect(s.level('b').best).toBe(100);
    s.hint('b', 1); // already done: free
    expect(s.level('b').hints).toEqual([]);
  });

  it('ignores tasks and levels that do not exist', () => {
    const s = store();
    s.done('a', [9, -1, 1.5]);
    s.hint('nope', 0);
    s.import({ a: [0, 77], nope: [1], b: 'x' as unknown as number[] });
    expect(s.data.levels).toEqual({ a: { done: [0], hints: [0], best: 12 } });
  });

  it('survives a restart, and keeps a damaged file instead of overwriting it', () => {
    const f = file();
    const s = store(f);
    s.done('a', [2]);
    s.profile({ name: 'Kim', headline: 'x'.repeat(500) });
    expect(store(f).data.levels.a.done).toEqual([2]);
    expect(store(f).data.profile).toMatchObject({ name: 'Kim', headline: 'x'.repeat(120), about: '' });
    writeFileSync(f, '{oops');
    expect(store(f).data.levels).toEqual({});
    expect(existsSync(`${f}.broken`) && readFileSync(`${f}.broken`, 'utf8')).toBe('{oops');
  });
});

describe('road map and skills', () => {
  const results = (levels: Progress['levels']) => {
    const p = { levels, profile: { name: '', headline: '', about: '', contact: '' } };
    return { skill: (id: string) => skillResults(roadmap, p).find((s) => s.id === id)!, totals: totals(roadmap, p) };
  };
  const full = { done: [], hints: [], best: 100, finishedAt: 1 };

  it('has a level for every skill, and a CV line for every level', () => {
    for (const s of results({}).skill('dns') && skillResults(roadmap, { levels: {}, profile: { name: '', headline: '', about: '', contact: '' } })) expect(s.total, s.id).toBeGreaterThan(0);
    for (const l of roadmap.stages.flatMap((s) => s.levels)) expect(l.proves && l.skills.length, l.id).toBeTruthy();
  });

  it('rates a skill by all the levels that train it', () => {
    expect(results({}).skill('dns').rating).toBe('Not started');
    expect(results({ '02-names': { ...full, finishedAt: undefined, best: 50 } }).skill('dns').rating).toBe('Started');
    const dns = roadmap.stages.flatMap((s) => s.levels).filter((l) => l.skills.includes('dns'));
    expect(results(Object.fromEntries(dns.map((l) => [l.id, full]))).skill('dns')).toMatchObject({ rating: 'Strong', score: 100 });
    // One of several levels isn't mastery.
    expect(results({ '11-firewall': full }).skill('firewalls').rating).toBe('Basic');
    expect(results({ '02-names': full }).totals).toMatchObject({ points: 100, finished: 1 });
  });
});
