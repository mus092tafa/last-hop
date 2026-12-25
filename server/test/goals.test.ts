import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { commandHint, explainCommand, formatCommandHelp } from '../../shared/commandHelp.ts';
import { goalsIn, unlocked } from '../../shared/goals.ts';
import type { ServerMsg } from '../../shared/protocol.ts';
import { Engine } from '../src/engine.ts';
import { composeFor } from '../src/compose.ts';
import { loadLevels } from '../src/level.ts';
import { SimSource } from '../src/sources/sim.ts';

const levels = loadLevels(resolve(import.meta.dirname, '../../levels'));
const level = levels[0];

describe('command help', () => {
  it('explains every part of a psql command, and why it is there', () => {
    const help = explainCommand('psql -h db-01 -U app')!;
    expect(help.parts.map((p) => p.text)).toEqual(['psql', '-h db-01', '-U app']);
    expect(help.parts[1].meaning).toMatch(/host/);
    expect(help.parts[2].meaning).toMatch(/database account/);
    expect(help.signature).toBe('psql -U -h');
  });

  it('splits glued options and values, and reads URLs', () => {
    expect(explainCommand('nc -zv web-01 22')!.parts.map((p) => p.text)).toEqual(['nc', '-z (in -zv)', '-v (in -zv)', 'web-01', '22']);
    expect(explainCommand('ping -c2 web-01')!.parts[1]).toMatchObject({ text: '-c2', meaning: expect.stringMatching(/2 packets/) });
    expect(explainCommand('curl --max-time=3 web-01:8080')!.parts[2].meaning).toMatch(/no protocol.*:8080/);
    expect(explainCommand('curl -m 3 https://web-01/')!.parts[2].meaning).toMatch(/443/);
  });

  it('explains sudo, and every command of a line', () => {
    const help = explainCommand("sudo sed -i 's/a;b/c/' /x.conf; sudo nginx -t && sudo systemctl stop nginx > /tmp/log")!;
    expect(help.parts.map((p) => p.text)).toEqual(['sudo', 'sed', '-i', 's/a;b/c/', '/x.conf', ';', 'sudo', 'nginx', '-t', '&&', 'sudo', 'systemctl', 'stop', 'nginx', '> /tmp/log']);
    expect(help.signature).toBe('sed -i');
    expect(explainCommand('openssl x509 -noout -in a.crt')!.parts.map((p) => p.text)).toContain('-noout');
  });

  it('gives a hint that names the programs and options, but not the values', () => {
    const hint = commandHint("ping -c 3 10.20.0.31 | tail -n 2 && echo $((2 + 5))");
    expect(hint.tools.map((t) => t.name)).toEqual(['ping', 'tail', 'echo $((…))']);
    expect(hint.options.map((o) => o.text)).toEqual(['-c …', '|', '-n …', '&&']);
    expect(JSON.stringify(hint)).not.toContain('10.20.0.31');
  });

  it('returns nothing for tools it does not know', () => {
    expect(explainCommand('vim notes')).toBeNull();
    expect(explainCommand('')).toBeNull();
  });

  it('formats as a tutor message with a list', () => {
    expect(formatCommandHelp('ssh web-01', explainCommand('ssh web-01')!)).toMatch(/^\*\*What `ssh web-01` means\*\*\n\n.+\n\n- `ssh`: /);
  });
});

describe.each(levels.map((l) => [l.id, l] as const))('level %s', (_id, lvl) => {
  it('every task says what to do, without giving the command away', () => {
    const wrong: string[] = [];
    lvl.target_connections!.forEach((t, i) => {
      // Without an `ask`, the explanation is shown from the start, so it has to be a real one.
      if (!t.ask && (t.about ?? '').length < 40) wrong.push(`task ${i + 1}: no instruction`);
      if (t.ask && t.command!.length > 8 && t.ask.includes(t.command!)) wrong.push(`task ${i + 1}: the instruction is the command`);
      if (!t.about) wrong.push(`task ${i + 1}: no explanation`);
    });
    expect(wrong).toEqual([]);
  });

  it('every task has a hint that does not give the command away', () => {
    const wrong: string[] = [];
    lvl.target_connections!.forEach((t, i) => {
      const { tools, options } = commandHint(t.command!);
      if (!tools.length) wrong.push(`task ${i + 1}: no hint for ${t.command}`);
      if ([...tools.map((x) => x.form), ...tools.map((x) => x.does), ...options.map((o) => `${o.text} ${o.meaning}`)].some((x) => x === t.command || (t.command!.length > 8 && x?.includes(t.command!)))) wrong.push(`task ${i + 1}: the hint is the command`);
    });
    expect(wrong).toEqual([]);
  });

  it('every task has a command that completes it in the simulator', async () => {
    const targets = lvl.target_connections!;
    const reached = new Set<number>();
    const engine = new Engine(lvl, new SimSource(lvl), (m) => {
      unlocked(targets, goalsIn(targets, m), [...reached]).forEach((i) => reached.add(i));
    });
    await engine.poll();
    expect([...reached], 'nothing is done at the start').toEqual([]);
    const run = (line: string) => engine.handle({ type: 'cmd', tab: 'laptop', line }, () => {});
    for (const [i, t] of targets.entries()) {
      expect(explainCommand(t.command!), `the tutor can explain: ${t.command}`).not.toBeNull();
      expect(t.command, `task ${i} has a command`).toBeTruthy();
      expect(reached.has(i), `task ${i} isn't done early: ${t.label}`).toBe(false);
      const go = t.from === 'laptop' ? [] : t.go ?? [`ssh ${t.from}`];
      for (const g of go) await run(g);
      expect(engine.shells()[0].chain.at(-1), `task ${i} starts on ${t.from}`).toBe(t.from);
      await run(t.command!);
      expect(reached.has(i), `task ${i}: ${t.label}`).toBe(true);
      if (/^psql/.test(t.command!)) await run('\\q');
      while (engine.shells()[0].chain.length > 1) await run('exit');
    }
  });

  it('becomes a valid set of containers', () => {
    const spec = composeFor(lvl);
    expect(Object.keys(spec.services)).toEqual(lvl.machines.map((m) => m.id));
    const ips = Object.values(spec.services).flatMap((s) => Object.values(s.networks).map((n) => n.ipv4_address));
    expect(new Set(ips).size).toBe(ips.length);
  });
});

describe('tutor', () => {
  it('the tutor explains a command the first time it is used that way', async () => {
    const msgs: ServerMsg[] = [];
    const engine = new Engine(level, new SimSource(level), (m) => msgs.push(m));
    await engine.poll();
    const tutor = async (line: string) => {
      msgs.length = 0;
      await engine.handle({ type: 'cmd', tab: 'laptop', line }, () => {});
      return msgs.filter((m) => m.type === 'tutor').length;
    };
    expect(await tutor('ping -c 1 web-01')).toBe(1);
    expect(await tutor('ping -c 3 dns')).toBe(0); // same options, already explained
    expect(await tutor('ping web-01 -c 1 -q')).toBe(1); // new option
  });
});
