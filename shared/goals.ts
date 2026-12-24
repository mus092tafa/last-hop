// Which level goals a connection or an event reaches. Shared so the server tests can check levels.
import type { MapEdge, MapEvent, MapNode, ServerMsg, TargetConnection } from './protocol.ts';

/** Goals a working connection reaches. */
export function edgeGoals(targets: TargetConnection[], e: MapEdge): number[] {
  return targets
    .map((t, i) => ((t.kind ?? 'connect') === 'connect' && t.from === e.client.machine && t.to === e.server.machine && t.port === e.server.port ? i : -1))
    .filter((i) => i >= 0);
}

/** Goals reached because a machine listens on a port now. */
export function nodeGoals(targets: TargetConnection[], n: MapNode): number[] {
  return targets
    .map((t, i) => (t.kind === 'service' && t.to === n.id && n.listening.some((l) => l.port === t.port) ? i : -1))
    .filter((i) => i >= 0);
}

/** Goals a finished command reaches (kind 'command'). */
export function commandGoals(targets: TargetConnection[], cmd: { machine: string; line: string; output: string; exitCode: number }): number[] {
  return targets
    .map((t, i) => {
      if (t.kind !== 'command' || t.from !== cmd.machine) return -1;
      if (t.match && !new RegExp(t.match, 'i').test(cmd.line)) return -1;
      if (t.fails && cmd.exitCode === 0) return -1;
      if (t.expect) return new RegExp(t.expect, 'im').test(cmd.output) ? i : -1;
      return t.fails || cmd.exitCode === 0 ? i : -1;
    })
    .filter((i) => i >= 0);
}

/** Goals a ping or a failed attempt reaches. */
export function eventGoals(targets: TargetConnection[], ev: MapEvent): number[] {
  return targets
    .map((t, i) => {
      if (t.from !== ev.from) return -1;
      if (t.kind === 'ping') return ev.kind === 'ping' && ev.ok && ev.to === t.to ? i : -1;
      if (t.kind === 'unknown-host') return ev.kind === 'failed' && ev.reason === 'unknown-host' && ev.target === t.to ? i : -1;
      if (t.kind === 'refused' || t.kind === 'timeout')
        return ev.kind === 'failed' && ev.reason === t.kind && ev.to === t.to && ev.port === t.port ? i : -1;
      return -1;
    })
    .filter((i) => i >= 0);
}

/** Goals that a message to the browser means are reached. */
export function goalsIn(targets: TargetConnection[], m: ServerMsg): number[] {
  switch (m.type) {
    case 'edge-open': return edgeGoals(targets, m.edge);
    case 'event': return eventGoals(targets, m.event);
    case 'node': return nodeGoals(targets, m.node);
    case 'goals': return m.done;
    default: return [];
  }
}

/** Leaves out goals that must wait for another task. */
export const unlocked = (targets: TargetConnection[], hits: number[], done: { includes(i: number): boolean }): number[] =>
  hits.filter((i) => targets[i].after == null || done.includes(targets[i].after! - 1));
