import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import type { LevelSummary, MachineKind, TargetConnection } from '../../shared/protocol.ts';

export interface LevelService {
  name: string; // process name, e.g. sshd
  port: number;
  transport?: 'tcp' | 'udp';
  running?: boolean; // default true. false = stopped when the level starts
  /** Address it listens on (default: all). 127.0.0.1 = only reachable from the machine itself. */
  bind?: string;
}

export interface LevelMachine {
  id: string;
  kind: MachineKind;
  user: string;
  terminal?: boolean; // player gets a terminal tab on it
  networks: Record<string, string>; // network id → ip
  services?: LevelService[];
  firewall?: { drop?: number[] }; // ports that silently time out (iptables DROP)
  /** haproxy: machines it spreads HTTP requests over (their port 80). */
  backends?: string[];
}

export interface Level {
  id: string;
  title: string;
  topic: string;
  brief: string;
  networks: { id: string; name?: string; subnet: string }[];
  machines: LevelMachine[];
  /** Names the level's DNS machine knows: an IP address, or another name (CNAME). */
  dns_records?: Record<string, string>;
  target_connections?: TargetConnection[];
}

export function loadLevel(path: string): Level {
  const level = parse(readFileSync(path, 'utf8')) as Level;
  if (!level?.id || !Array.isArray(level.machines) || !Array.isArray(level.networks)) {
    throw new Error(`Invalid level file ${path}: needs id, networks and machines`);
  }
  return level;
}

/** Every level in the folder, in play order (the file names start with a number). */
export function loadLevels(dir: string): Level[] {
  return readdirSync(dir).filter((f) => /\.ya?ml$/.test(f)).sort().map((f) => loadLevel(join(dir, f)));
}

export const summary = (l: Level): LevelSummary => ({ id: l.id, title: l.title, topic: l.topic ?? '', tasks: l.target_connections?.length ?? 0 });

export function sshPort(level: Level, machine: string): number {
  return level.machines.find((m) => m.id === machine)?.services?.find((s) => s.name === 'sshd')?.port ?? 22;
}

/** Follows CNAMEs to the IP a name stands for. */
export function resolveRecord(level: Level, name: string): string | null {
  let cur = name.replace(/\.$/, '').toLowerCase();
  for (let i = 0; i < 8; i++) {
    const next = level.dns_records?.[cur];
    if (!next) return null;
    if (/^\d+(\.\d+){3}$/.test(next)) return next;
    cur = next;
  }
  return null;
}
