import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import type { LevelSummary, MachineKind, Roadmap, TargetConnection } from '../../shared/protocol.ts';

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
  /** IPv6 addresses, in networks that have a subnet6. */
  networks6?: Record<string, string>;
  services?: LevelService[];
  /** Ports that silently time out, extra iptables arguments run at the start, and chain policies. */
  firewall?: { drop?: number[]; rules?: string[]; policy?: Record<string, 'ACCEPT' | 'DROP'> };
  /** Extra routes at the start: subnet or `default` → gateway address. `default: none` = no way out at all. */
  routes?: Record<string, string>;
  /** Extra lines for /etc/hosts: name → address. */
  hosts?: Record<string, string>;
  /** Files that exist at the start: path → content. */
  files?: Record<string, string>;
  /** Largest packet it sends into a network: network id → bytes. */
  mtu?: Record<string, number>;
  /** The certificate nginx starts with (default: a good one for shop.lab). */
  tls?: 'expired';
  /** nginx asks for this login ("name:password") below a path. */
  login?: { path: string; user: string };
  /** Below this path nginx answers only a few requests per second. */
  limit?: string;
  /** nginx passes these paths on to another machine. */
  proxy?: { path: string; to: string; port: number }[];
  /** haproxy: machines it spreads HTTP requests over (their port 80). */
  backends?: string[];
  /** nginx serves the site of the HTTP level: several status codes, and a second host name. */
  site?: boolean;
  /** Router: ports passed on to another machine when the level starts (DNAT + masquerade). */
  nat?: { port: number; to: string; to_port: number }[];
  /** Keeps asking for a web page every 2 seconds, sending this login ("user:password"). */
  chatter?: { to: string; path: string; auth: string };
}

export interface Level {
  id: string;
  title: string;
  topic: string;
  /** Skill ids from roadmap.yaml that this level trains. */
  skills: string[];
  /** What finishing it shows, as a line on the CV. */
  proves: string;
  brief: string;
  networks: { id: string; name?: string; subnet: string; subnet6?: string }[];
  machines: LevelMachine[];
  /** Names the level's DNS machine knows: an IP address, or another name (CNAME). */
  dns_records?: Record<string, string>;
  /** Other DNS records. MX values look like "10 mail.shop.lab". */
  dns_extra?: { name: string; type: 'A' | 'MX' | 'TXT' | 'AAAA'; value: string }[];
  target_connections?: TargetConnection[];
}

export function loadLevel(path: string): Level {
  const level = parse(readFileSync(path, 'utf8')) as Level;
  if (!level?.id || !Array.isArray(level.machines) || !Array.isArray(level.networks)) {
    throw new Error(`Invalid level file ${path}: needs id, networks and machines`);
  }
  return level;
}

const ROADMAP = 'roadmap.yaml';
type RoadmapFile = { stages: { id: string; title: string; about: string; guided?: boolean; levels: string[] }[]; skills: Roadmap['skills'] };
const readRoadmap = (dir: string) => parse(readFileSync(join(dir, ROADMAP), 'utf8')) as RoadmapFile;

/** Every level in the folder, in the order of the road map. */
export function loadLevels(dir: string): Level[] {
  const map = readRoadmap(dir);
  const order = map.stages.flatMap((s) => s.levels);
  const levels = readdirSync(dir).filter((f) => /\.ya?ml$/.test(f) && f !== ROADMAP).map((f) => loadLevel(join(dir, f)));
  const known = new Set(map.skills.map((s) => s.id));
  for (const l of levels) {
    if (order.filter((id) => id === l.id).length !== 1) throw new Error(`Level ${l.id} must be listed once in levels/${ROADMAP}`);
    for (const s of l.skills ?? []) if (!known.has(s)) throw new Error(`Level ${l.id}: skill "${s}" isn't in levels/${ROADMAP}`);
  }
  return order.map((id) => levels.find((l) => l.id === id) ?? fail(`levels/${ROADMAP} lists ${id}, but there is no such level`));
}
const fail = (msg: string): never => {
  throw new Error(msg);
};

/** The road map as the browser shows it. */
export function loadRoadmap(dir: string, levels: Level[]): Roadmap {
  const map = readRoadmap(dir);
  return { skills: map.skills, stages: map.stages.map((s) => ({ ...s, levels: s.levels.map((id) => summary(levels.find((l) => l.id === id)!)) })) };
}

/** Programs a level's tasks use, for the CV. */
function tools(l: Level): string[] {
  const names = (l.target_connections ?? []).flatMap((t) => (t.command ?? '').split('|').map((c) => c.trim().replace(/^sudo\s+/, '').split(/\s+/)[0]));
  return [...new Set(names)].filter((n) => n && !['echo', 'exit'].includes(n));
}

export const summary = (l: Level): LevelSummary => ({
  id: l.id, title: l.title, topic: l.topic ?? '', tasks: l.target_connections?.length ?? 0, skills: l.skills ?? [], proves: l.proves ?? '', tools: tools(l),
});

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
