// WebSocket client + map store. Applies the backend's diffs and keeps short-lived visuals
// (fading edges, failed attempts, pings, DNS flashes) alive for their display time.
import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  ClientMsg, GuideStatus, LevelInfo, MapEdge, MapEvent, MapNode, Progress, Roadmap, ServerMsg, ShellInfo, TargetConnection, UpdateInfo, Zone,
} from '../../shared/protocol.ts';

export interface ViewEdge extends MapEdge {
  closingAt?: number; // set when closed: the line fades out instead of vanishing
}

export interface Transient {
  ev: MapEvent;
  until: number;
}

export interface LogRow {
  id: number;
  t: number;
  src: string;
  dst: string;
  proto: string;
  info: string;
  category: string;
  edgeId?: string;
  eventId?: string;
}

export interface TutorMsg {
  id: number;
  from: 'tutor' | 'you';
  text: string;
}

export interface NetState {
  connected: boolean;
  mode: 'sim' | 'docker' | null;
  terminal: 'pty' | 'line' | null;
  level: LevelInfo | null;
  zones: Zone[];
  nodes: Map<string, MapNode>;
  edges: Map<string, ViewEdge>;
  transients: Map<string, Transient>;
  targets: TargetConnection[];
  achieved: Set<number>;
  justAchieved: Set<number>;
  shells: ShellInfo[];
  log: LogRow[];
  tutor: TutorMsg[];
  roadmap: Roadmap;
  /** Results of every level, as the server keeps them. */
  progress: Progress;
  /** A level is being set up (or failed to). */
  loading: { id: string; title: string; error?: string } | null;
  guide: GuideStatus;
  update: UpdateInfo;
  /** Grows with every snapshot, so a restarted level gets new terminals. */
  run: number;
}

/** Name of the guide's screen on the terminal bus. */
export const GUIDE_TAB = '#guide';

const FADE_MS = 2000;
const EVENT_MS: Record<MapEvent['kind'], number> = { failed: 5000, ping: 2600, dns: 1400 };

const initial = (): NetState => ({
  connected: false,
  mode: null,
  terminal: null,
  level: null,
  zones: [],
  nodes: new Map(),
  edges: new Map(),
  transients: new Map(),
  targets: [],
  achieved: new Set(),
  justAchieved: new Set(),
  shells: [],
  log: [],
  tutor: [],
  roadmap: { stages: [], skills: [] },
  progress: { levels: {}, profile: { name: '', headline: '', about: '', contact: '' } },
  loading: null,
  guide: { state: 'off' },
  update: { state: 'none' },
  run: 0,
});

let rowSeq = 0;
let tutorSeq = 1;

/** Older versions kept finished tasks in the browser. Hands them over once; the server keeps them now. */
function oldProgress(): Record<string, number[]> | null {
  try {
    if (localStorage.getItem('netgame.imported')) return null;
    localStorage.setItem('netgame.imported', '1');
    const PRE = 'netgame.done.';
    const keys = Object.keys(localStorage).filter((k) => k.startsWith(PRE));
    return keys.length ? Object.fromEntries(keys.map((k) => [k.slice(PRE.length), JSON.parse(localStorage.getItem(k)!) as number[]])) : null;
  } catch {
    return null;
  }
}

const doneIn = (p: Progress, level: string | undefined) => new Set((level && p.levels[level]?.done) || []);

const TERM_KEEP = 256 * 1024;

/**
 * Terminal output lives outside React state: it goes straight to xterm.js, and each tab keeps
 * a capped copy so a terminal created later (or remounted) can show what came before.
 */
export class TermBus {
  private buffers = new Map<string, string>();
  private listeners = new Set<(tab: string, text: string, reset: boolean) => void>();

  write(tab: string, text: string, reset = false) {
    const cur = reset ? '' : this.buffers.get(tab) ?? '';
    this.buffers.set(tab, (cur + text).slice(-TERM_KEEP));
    this.listeners.forEach((l) => l(tab, text, reset));
  }

  /** A new level: forget the machines' terminals (the guide stays). */
  clear() {
    for (const tab of [...this.buffers.keys()]) if (tab !== GUIDE_TAB) this.write(tab, '', true);
  }

  read(tab: string) {
    return this.buffers.get(tab) ?? '';
  }

  subscribe(fn: (tab: string, text: string, reset: boolean) => void) {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }
}

function host(s: NetState, id: string | null, ip: string) {
  return id ? s.nodes.get(id)?.hostname ?? id : ip;
}

export function useNetwork() {
  const [state, setState] = useState<NetState>(initial);
  const wsRef = useRef<WebSocket | null>(null);
  const updating = useRef(false);
  const [term] = useState(() => new TermBus());
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());

  const later = useCallback((ms: number, fn: () => void) => {
    const t = setTimeout(() => {
      timers.current.delete(t);
      fn();
    }, ms);
    timers.current.add(t);
  }, []);

  const apply = useCallback(
    (msg: ServerMsg) => {
      setState((prev) => {
        const s: NetState = { ...prev };
        const addLog = (row: Omit<LogRow, 'id' | 't'>) => {
          s.log = [...s.log.slice(-199), { ...row, id: ++rowSeq, t: Date.now() }];
        };
        /** The server says which tasks are done; new ones get a moment of attention. */
        const achieve = (done: Set<number>) => {
          const hits = [...done].filter((i) => !s.achieved.has(i) && i < s.targets.length);
          s.achieved = done;
          if (!hits.length) return;
          s.justAchieved = new Set([...s.justAchieved, ...hits]);
          later(1600, () => setState((p) => {
            const j = new Set(p.justAchieved);
            hits.forEach((i) => j.delete(i));
            return { ...p, justAchieved: j };
          }));
          hits.forEach((i) => addLog({ src: '★', dst: '', proto: 'GOAL', info: `Target reached: ${s.targets[i].label}`, category: 'goal' }));
          // What each task taught, to read while the tasks panel has already moved on.
          const learned = hits.flatMap((i) => (s.targets[i].about ? [{ id: ++tutorSeq, from: 'tutor' as const, text: `**✓ ${i + 1}. ${s.targets[i].label}**\n\n${s.targets[i].about}` }] : []));
          const proves = done.size >= s.targets.length && s.roadmap.stages.flatMap((x) => x.levels).find((l) => l.id === s.level?.id)?.proves;
          if (proves) learned.push({ id: ++tutorSeq, from: 'tutor', text: `**★ Level finished**\n\nNew on your CV: *${proves}*` });
          s.tutor = [...s.tutor, ...learned];
        };

        switch (msg.type) {
          case 'snapshot': {
            const fresh = initial();
            Object.assign(s, fresh, {
              connected: true,
              mode: msg.mode,
              terminal: msg.terminal,
              level: msg.level,
              zones: msg.zones,
              nodes: new Map(msg.nodes.map((n) => [n.id, n])),
              edges: new Map(msg.edges.map((e) => [e.id, e])),
              targets: msg.targets,
              achieved: doneIn(prev.progress, msg.level.id),
              shells: msg.shells,
              roadmap: prev.roadmap,
              progress: prev.progress,
              guide: prev.guide,
              run: prev.run + 1,
              tutor: prev.level?.id === msg.level.id && prev.tutor.length
                ? prev.tutor
                : [{ id: ++tutorSeq, from: 'tutor', text: `**${msg.level.title}**\n\n${msg.level.brief}\n\n${msg.terminal === 'pty' ? 'The terminal is a real bash shell on your laptop: anything you type runs for real.' : 'Type `help` in the terminal to see what you can do.'} Hover any line on the map, or press "Explain this" on it, and I'll walk you through it.` }],
            });
            break;
          }
          case 'roadmap':
            s.roadmap = msg.roadmap;
            break;
          case 'progress':
            s.progress = msg.progress;
            achieve(doneIn(msg.progress, s.level?.id));
            break;
          case 'zones':
            s.zones = msg.zones;
            break;
          case 'node':
            s.nodes = new Map(s.nodes).set(msg.node.id, msg.node);
            break;
          case 'node-removed': {
            s.nodes = new Map(s.nodes);
            s.nodes.delete(msg.id);
            break;
          }
          case 'edge-open':
          case 'edge-update': {
            const isNew = msg.type === 'edge-open' && !s.edges.has(msg.edge.id);
            s.edges = new Map(s.edges).set(msg.edge.id, msg.edge);
            if (isNew) {
              const e = msg.edge;
              addLog({
                src: `${host(s, e.client.machine, e.client.ip)}${e.client.port ? `:${e.client.port}` : ''}`,
                dst: `${host(s, e.server.machine, e.server.ip)}:${e.server.port}`,
                proto: e.service,
                info: e.oneShot ? `${e.clientProcess ?? 'client'} → ${e.server.port} · quick request (open+close)` : `${e.client.port} → ${e.server.port} ${e.state}`,
                category: e.category,
                edgeId: e.id,
              });
            }
            break;
          }
          case 'edge-close': {
            const e = s.edges.get(msg.id);
            if (!e || e.closingAt) break;
            s.edges = new Map(s.edges).set(msg.id, { ...e, closingAt: Date.now() });
            if (!e.oneShot)
              addLog({
                src: `${host(s, e.client.machine, e.client.ip)}:${e.client.port}`,
                dst: `${host(s, e.server.machine, e.server.ip)}:${e.server.port}`,
                proto: e.service,
                info: `${e.client.port} → ${e.server.port} closed`,
                category: e.category,
              });
            later(FADE_MS, () =>
              setState((p) => {
                const cur = p.edges.get(msg.id);
                if (!cur?.closingAt) return p; // reopened in the meantime
                const edges = new Map(p.edges);
                edges.delete(msg.id);
                return { ...p, edges };
              }),
            );
            break;
          }
          case 'event': {
            const ev = msg.event;
            // Only the newest DNS flash / ping / failure per machine pair stays, so repeats don't stack up.
            const sameKey = (e: MapEvent) =>
              `${e.kind}|${e.from}|${e.kind === 'failed' ? `${e.to ?? e.target}|${e.port}` : e.to}`;
            const tr = new Map(s.transients);
            for (const [id, t] of tr) if (sameKey(t.ev) === sameKey(ev)) tr.delete(id);
            s.transients = tr.set(ev.id, { ev, until: Date.now() + EVENT_MS[ev.kind] });
            later(EVENT_MS[ev.kind], () =>
              setState((p) => {
                const tr = new Map(p.transients);
                tr.delete(ev.id);
                return { ...p, transients: tr };
              }),
            );
            const from = host(s, ev.from, ev.from);
            if (ev.kind === 'failed') {
              const to = ev.to ? host(s, ev.to, ev.target) : ev.target;
              const why = { refused: 'Connection refused', timeout: 'No answer (blocked?)', 'no-route': 'No route to host', 'unknown-host': 'Could not resolve host' }[ev.reason];
              addLog({ src: from, dst: `${to}${ev.port ? `:${ev.port}` : ''}`, proto: ev.service ?? 'ICMP', info: `✖ ${why}`, category: 'fail', eventId: ev.id });
            } else if (ev.kind === 'ping') {
              addLog({ src: from, dst: host(s, ev.to, ev.to), proto: 'ICMP', info: ev.ok ? 'Echo request → echo reply (no port)' : 'Echo request, no reply', category: 'icmp', eventId: ev.id });
            } else {
              addLog({ src: from, dst: `${host(s, ev.to, ev.to)}:53`, proto: 'DNS', info: `Query A ${ev.name} → ${ev.ok ? 'answer' : 'NXDOMAIN'}`, category: 'dns', eventId: ev.id });
            }
            break;
          }
          case 'shells':
            s.shells = msg.shells;
            break;
          case 'goals':
            break; // the server counts them and sends 'progress'
          case 'level-loading':
            s.loading = { id: msg.id, title: msg.title, error: msg.error };
            break;
          case 'guide-status':
            s.guide = msg.status;
            break;
          case 'update':
            s.update = msg.update;
            break;
          case 'guide-term':
          case 'term':
            break; // handled outside React state (see onMessage)
          case 'tutor':
            s.tutor = [...s.tutor, { id: ++tutorSeq, from: 'tutor', text: msg.text }];
            break;
        }
        return s;
      });
    },
    [later],
  );

  useEffect(() => {
    let stopped = false;
    let retry: ReturnType<typeof setTimeout>;
    const connect = () => {
      const proto = location.protocol === 'https:' ? 'wss' : 'ws';
      const ws = new WebSocket(`${proto}://${location.host}/ws`);
      wsRef.current = ws;
      ws.onopen = () => {
        // Back after an update: this page is still the old version.
        if (updating.current) return location.reload();
        const done = oldProgress();
        if (done) ws.send(JSON.stringify({ type: 'import', done } satisfies ClientMsg));
      };
      ws.onmessage = (e) => {
        const msg = JSON.parse(e.data) as ServerMsg;
        // The simulator's `clear` sends '\x1bclear'.
        if (msg.type === 'term') term.write(msg.tab, msg.text === '\x1bclear' ? '' : msg.text, !!msg.replay || msg.text === '\x1bclear');
        else if (msg.type === 'guide-term') term.write(GUIDE_TAB, msg.text, !!msg.replay);
        else {
          // The simulator's terminals start empty on every (re)start; real shells send their own history.
          if (msg.type === 'level-loading') term.clear();
          if (msg.type === 'update') updating.current = msg.update.state === 'installing';
          apply(msg);
        }
      };
      ws.onclose = () => {
        setState((p) => ({ ...p, connected: false }));
        if (!stopped) retry = setTimeout(connect, 1500);
      };
    };
    connect();
    const pending = timers.current;
    return () => {
      stopped = true;
      clearTimeout(retry);
      pending.forEach(clearTimeout);
      wsRef.current?.close();
    };
  }, [apply, term]);

  const send = useCallback((msg: ClientMsg) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) wsRef.current.send(JSON.stringify(msg));
  }, []);

  const askTutor = useCallback(
    (question: string, payload: { edge?: MapEdge; event?: MapEvent }) => {
      setState((p) => ({ ...p, tutor: [...p.tutor, { id: ++tutorSeq, from: 'you', text: question }] }));
      send({ type: 'explain', ...payload });
    },
    [send],
  );

  /** A question the browser can answer by itself (e.g. what a command means). */
  const tutorSay = useCallback((question: string, answer: string) => {
    setState((p) => ({
      ...p,
      tutor: [...p.tutor, { id: ++tutorSeq, from: 'you', text: question }, { id: ++tutorSeq, from: 'tutor', text: answer }],
    }));
  }, []);

  return { state, send, term, askTutor, tutorSay };
}
