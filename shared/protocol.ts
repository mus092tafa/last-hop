// Wire protocol shared by the backend and the map frontend.
// The backend sends a full `snapshot` when a client connects and then only diffs.

export type MachineKind = 'laptop' | 'server' | 'database' | 'dns' | 'router';
export type Transport = 'tcp' | 'udp';

/** Color group used by the map and its legend. */
export type ServiceCategory = 'ssh' | 'http' | 'https' | 'db' | 'dns' | 'icmp' | 'unknown';

export interface Zone {
  id: string; // docker network name
  name: string;
  subnet: string; // e.g. 10.10.0.0/24
}

export interface Iface {
  network: string; // Zone.id
  ip: string;
}

export interface ListeningPort {
  port: number;
  transport: Transport;
  process: string; // sshd, nginx, postgres...
  service: string; // SSH, HTTP...
}

export interface MapNode {
  id: string; // stable machine id (container name)
  hostname: string;
  kind: MachineKind;
  status: 'running' | 'stopped';
  user: string; // user logged in to its terminal
  ifaces: Iface[];
  listening: ListeningPort[];
}

export interface Endpoint {
  machine: string | null; // null = outside the known world
  ip: string;
  port: number;
}

export interface MapEdge {
  /** Stable id: same socket pair seen from both ends maps to the same id. */
  id: string;
  client: Endpoint; // who started the connection
  server: Endpoint; // who is listening
  transport: Transport;
  service: string; // "SSH", "HTTP", "TCP"...
  category: ServiceCategory;
  state: string; // ESTABLISHED, SYN-SENT...
  process?: string; // server-side process if known
  clientProcess?: string;
  openedAt: number; // epoch ms
  /** Bytes per second across both directions, when measurable. */
  rate?: number;
  /** True when it came from the command log (too fast for polling). */
  oneShot?: boolean;
}

export type FailReason = 'refused' | 'timeout' | 'no-route' | 'unknown-host';

export type MapEvent =
  | {
      kind: 'failed';
      id: string;
      at: number;
      from: string;
      to: string | null; // machine id when the target is known
      target: string; // what the player typed
      port?: number;
      service?: string;
      category: ServiceCategory;
      reason: FailReason;
      command: string;
    }
  | { kind: 'ping'; id: string; at: number; from: string; to: string; ok: boolean; command: string }
  | { kind: 'dns'; id: string; at: number; from: string; to: string; name: string; ok: boolean };

/** A goal of the level. */
export interface TargetConnection {
  from: string;
  to: string;
  /** Not used for 'ping' (ICMP has no ports). */
  port?: number;
  /**
   * What reaches it: a working connection (default), a ping that gets replies,
   * an attempt that fails in a particular way (to learn what each failure looks like),
   * 'service' (`to` starts listening on `port`), or 'command': a command typed on `from` that
   * matches `match` and whose output matches `expect` (without `expect`: that exits with 0).
   */
  kind?: 'connect' | 'ping' | 'refused' | 'timeout' | 'unknown-host' | 'service' | 'command';
  /** kind 'command': regular expressions on the typed line and on its output. */
  match?: string;
  expect?: string;
  /** kind 'command': the command must fail (non-zero exit code). */
  fails?: boolean;
  /** Only counts once this task (1 = the first) is done: for checking the same thing again after a repair. */
  after?: number;
  /** How to get from the terminal's machine to `from`, when a plain `ssh <from>` isn't enough. */
  go?: string[];
  label: string;
  /** A command that does it, typed on `from`. The tasks panel can explain each part of it. */
  command?: string;
  /** What to do, in enough detail to work out the command. Must not give away the command or its result. */
  ask?: string;
  /**
   * What the result means (tutor markdown: `code`, *italic*). Shown once the task is done or its command was shown;
   * without `ask` it is shown from the start.
   */
  about?: string;
}

/** Terminal tab (a shell rooted on one machine, possibly hopped elsewhere through ssh). */
export interface ShellInfo {
  tab: string;
  root: string;
  /** Machines in the ssh chain, root first. Last one is where the player's shell is. */
  chain: string[];
  /** Edge ids of the ssh hops (chain.length - 1 entries, may be null until polled). */
  hopEdges: (string | null)[];
  prompt: string;
}

export interface LevelInfo {
  id: string;
  title: string;
  brief: string;
}

/** Entry of the level menu. */
export interface LevelSummary {
  id: string;
  title: string;
  /** What it teaches, in a few words. */
  topic: string;
  tasks: number;
  /** Skill ids it trains. */
  skills: string[];
  /** What finishing it shows (a line on the CV). */
  proves: string;
  /** Command-line tools its tasks use. */
  tools: string[];
}

export interface Roadmap {
  /** `guided` stages show the first hint of every task without being asked. */
  stages: { id: string; title: string; about: string; guided?: boolean; levels: LevelSummary[] }[];
  skills: { id: string; name: string; about: string }[];
}

/** One level's results. The score is worked out in shared/score.ts. */
export interface LevelProgress {
  /** Tasks done in the current attempt. */
  done: number[];
  /** Tasks whose command was shown before they were done. */
  hints: number[];
  /** Best score so far, over all attempts. */
  best: number;
  /** When every task was done for the first time (epoch ms). */
  finishedAt?: number;
}

export interface Profile {
  name: string;
  headline: string;
  about: string;
  contact: string;
}

/** Everything the player has achieved. Kept by the server in .netgame/progress.json. */
export interface Progress {
  levels: Record<string, LevelProgress>;
  profile: Profile;
}

/** The guide window: Claude Code, running in its own container. */
export interface GuideStatus {
  state: 'off' | 'preparing' | 'running' | 'error';
  /** Progress or what went wrong. */
  text?: string;
}

/** Is there a newer version of the game on the main branch? */
export interface UpdateInfo {
  state: 'none' | 'available' | 'installing' | 'error';
  /** The new version (a git commit). */
  id?: string;
  /** How many changes it has, and the titles of the latest ones. */
  count?: number;
  changes?: string[];
  /** Why the game can't download it by itself, and what to do instead. */
  blocked?: string;
  /** What went wrong. */
  text?: string;
}

export type ServerMsg =
  | {
      type: 'snapshot';
      level: LevelInfo;
      zones: Zone[];
      nodes: MapNode[];
      edges: MapEdge[];
      targets: TargetConnection[];
      shells: ShellInfo[];
      mode: 'sim' | 'docker';
      /** 'pty': a real shell, send keystrokes (term-input). 'line': the simulator, send whole lines (cmd). */
      terminal: 'pty' | 'line';
    }
  | { type: 'zones'; zones: Zone[] }
  | { type: 'node'; node: MapNode }
  | { type: 'node-removed'; id: string }
  | { type: 'edge-open'; edge: MapEdge }
  | { type: 'edge-update'; edge: MapEdge }
  | { type: 'edge-close'; id: string }
  | { type: 'event'; event: MapEvent }
  | { type: 'shells'; shells: ShellInfo[] }
  /** Terminal output. `replay` = the recent history of a real shell, sent on connect (replaces the screen). */
  | { type: 'term'; tab: string; text: string; replay?: boolean }
  | { type: 'tutor'; text: string }
  | { type: 'roadmap'; roadmap: Roadmap }
  | { type: 'progress'; progress: Progress }
  /** Tasks that a finished command completed (kind 'command'). */
  | { type: 'goals'; done: number[] }
  /** A level is being set up (`id`), or that failed (`error`). A snapshot follows when it's ready. */
  | { type: 'level-loading'; id: string; title: string; error?: string }
  | { type: 'update'; update: UpdateInfo }
  | { type: 'guide-status'; status: GuideStatus }
  | { type: 'guide-term'; text: string; replay?: boolean };

export type ClientMsg =
  | { type: 'cmd'; tab: string; line: string }
  /** Keystrokes / pasted text for a real shell. */
  | { type: 'term-input'; tab: string; data: string }
  | { type: 'term-resize'; tab: string; cols: number; rows: number }
  /** Play a level with fresh machines. `retry`: also start a new attempt at its score. */
  | { type: 'level'; id: string; retry?: boolean }
  /** The task picked in the tasks panel (the guide wants to know it). */
  | { type: 'task'; task: number }
  /** The player looked at a task's command. */
  | { type: 'hint'; level: string; task: number }
  | { type: 'profile'; profile: Profile }
  /** Finished tasks that an older version of the game kept in the browser. */
  | { type: 'import'; done: Record<string, number[]> }
  /** Download the new version and restart the game. */
  | { type: 'update' }
  | { type: 'guide-open' }
  | { type: 'guide-input'; data: string }
  | { type: 'guide-resize'; cols: number; rows: number }
  /** Ask the tutor about a connection (payload is what the map tooltip shows). */
  | { type: 'explain'; edge?: MapEdge; event?: MapEvent }
  /** For an external terminal backend: report a finished command so failures reach the map. */
  | { type: 'cmd-log'; machine: string; line: string; output: string; exitCode: number };
