// Plays levels on real containers through a running game server:
//   npx tsx server/test/play-docker.ts [level id…]      (NETGAME_PORT, default 8787)
// It finishes levels for real: start that server with NETGAME_DATA=.netgame/test to keep your own results out of it.
// Types every task's command into the terminal and checks that the game notices it.
import { resolve } from 'node:path';
import { WebSocket } from 'ws';
import { goalsIn, nodeGoals, unlocked } from '../../shared/goals.ts';
import type { ClientMsg, ServerMsg, ShellInfo } from '../../shared/protocol.ts';
import { loadLevels } from '../src/level.ts';
import { plainText } from '../src/shellTap.ts';

const wanted = process.argv.slice(2);
const levels = loadLevels(resolve(import.meta.dirname, '../../levels')).filter((l) => !wanted.length || wanted.includes(l.id));
const ws = new WebSocket(`ws://127.0.0.1:${process.env.NETGAME_PORT ?? 8787}/ws`);
const send = (m: ClientMsg) => ws.send(JSON.stringify(m));
let shells: ShellInfo[] = [], screen = '', level = '', targets = levels[0].target_connections!;
let reached = new Set<number>(), failed = 0, prompts = 0;
ws.on('message', (d) => {
  const m = JSON.parse(String(d)) as ServerMsg;
  const hit = (g: number[]) => g.forEach((i) => reached.add(i));
  if (m.type === 'snapshot') { level = m.level.id; shells = m.shells; targets = m.targets; reached = new Set(); m.nodes.forEach((n) => hit(nodeGoals(targets, n))); }
  if (m.type === 'level-loading') { level = ''; if (m.error) console.log('LOAD ERROR', m.error); }
  if (m.type === 'shells') { shells = m.shells; prompts++; }
  if (m.type === 'term') screen += m.text;
  hit(unlocked(targets, goalsIn(targets, m), [...reached]));
});
const until = async (ok: () => boolean, ms: number) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 40))) if (ok()) return true;
  return ok();
};
const here = () => shells[0]?.chain.at(-1);
const type = (line: string) => { screen = ''; send({ type: 'term-input', tab: 'laptop', data: `${line}\r` }); };
await new Promise((r) => ws.on('open', r));
for (const l of levels) {
  const t0 = Date.now();
  await until(() => level !== '', 60_000);
  level = '';
  send({ type: 'level', id: l.id });
  if (!(await until(() => level === l.id && /\$ $/.test(plainText(screen)), 90_000))) { console.log(`✖ ${l.id}: did not start`); failed++; continue; }
  console.log(`${l.id} (ready in ${((Date.now() - t0) / 1000).toFixed(1)}s), done at start: [${[...reached]}]`);
  for (const [i, t] of targets.entries()) {
    const go = t.from === 'laptop' ? [] : t.go ?? [`ssh ${t.from}`];
    for (const g of go) { type(g); const to = g.split(' ').at(-1)!; if (!(await until(() => here() === to, 8000))) { type(g); await until(() => here() === to, 8000); } }
    type(t.command!);
    let ok = await until(() => reached.has(i), 9000);
    // Round robin and health checks can need another try, as for a player.
    if (!ok) { type(t.command!); ok = await until(() => reached.has(i), 5000); }
    if (!ok) failed++;
    console.log(`  ${ok ? '✔' : '✖'} ${i + 1}. ${t.label}${ok ? '' : `\n     on ${here()}: ${plainText(screen).slice(0, 700)}`}`);
    if (/^psql(?!.*-[cf])/.test(t.command!)) { await until(() => /=> $/.test(plainText(screen)), 3000); type('\\q'); await new Promise((r) => setTimeout(r, 300)); }
    if (t.kind === 'connect' || !t.kind) await until(() => /[$#] $/.test(plainText(screen)), 3000);
    for (let n = 0; (shells[0]?.chain.length ?? 1) > 1 && n < 5; n++) { const len = shells[0].chain.length; type('exit'); await until(() => shells[0].chain.length < len, 4000); }
  }
}
console.log(failed ? `${failed} FAILED` : 'ALL OK');
process.exit(failed ? 1 : 0);
