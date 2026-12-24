// Simulator: a tiny fake network so the map can be played without Docker.
// It produces real `ss -tunapi` text (fed through the same parser as Docker mode)
// and realistic tool output (fed through the same command-log parser).
import type { ShellInfo, Zone } from '../../../shared/protocol.ts';
import { lookupService } from '../../../shared/services.ts';
import { parseCommand } from '../commandLog.ts';
import { edgeId } from '../correlate.ts';
import { resolveRecord, type Level, type LevelMachine } from '../level.ts';
import type { BareNode, MachineSource } from './source.ts';

interface SimService {
  name: string;
  port: number;
  transport: 'tcp' | 'udp';
  running: boolean;
  bind?: string;
}

interface SimMachine {
  def: LevelMachine;
  running: boolean;
  services: SimService[];
  /** Ports dropped by the firewall (iptables can change it). */
  drop: Set<number>;
  /** ssh -L tunnels: local port → where they come out. */
  tunnels: Map<number, { via: string; host: string; port: number }>;
  /** What redis-server stores. */
  redis: Map<string, string>;
}

interface SimConn {
  id: number;
  client: string;
  clientIp: string;
  clientPort: number;
  clientProc: string;
  server: string;
  serverIp: string;
  serverPort: number;
  serverProc: string;
  bytesUp: number;
  bytesDown: number;
}

interface Hop {
  machine: string;
  user: string;
  conn: SimConn | null; // connection that brought us here (null for the root)
  app?: { kind: 'psql'; conn: SimConn; db: string; user: string };
}

interface Tab {
  id: string;
  hops: Hop[];
}

export interface RunResult {
  machine: string; // machine the command ran on
  output: string;
  exitCode: number;
  /** false for commands that shouldn't reach the command log (shell builtins, sim-only). */
  log: boolean;
}

/** Something that runs the player's terminal commands (simulator or docker exec). */
export interface ShellRunner {
  shells(): ShellInfo[];
  run(tab: string, line: string): RunResult | Promise<RunResult>;
}

type Reach =
  | { ok: true; target: string; ip: string }
  | { ok: false; reason: 'unknown-host' | 'no-route' | 'timeout' | 'refused'; target?: string; ip?: string };

const HELP = `Commands you can try:
  ssh [user@]host [-p port]     open a remote shell (exit to come back)
  curl http://host[:port]/      fetch a web page (one quick connection)
  ping [-c n] host              ICMP echo — no ports involved
  nc -zv host port              check if a port is open
  dig [@server] name | -x ip    ask a DNS server
  psql -h host -U user [-c sql] connect to PostgreSQL (\\q to quit)
  redis-cli -h host ping|set|get
  systemctl start|stop|status <service>   e.g. nginx, sshd, postgres
  iptables -L | -D ...          firewall rules
  ss -tunap                     list this machine's sockets (what the map reads!)
  ip a | hostname | whoami | clear | exit
`;

export class SimSource implements MachineSource, ShellRunner {
  readonly mode = 'sim' as const;
  private machines = new Map<string, SimMachine>();
  private conns: SimConn[] = [];
  private tabs = new Map<string, Tab>();
  private nextConn = 1;
  private usedPorts = new Set<number>();

  constructor(private level: Level) {
    for (const m of level.machines) {
      this.machines.set(m.id, {
        def: m,
        running: true,
        services: (m.services ?? []).map((s) => ({
          name: s.name,
          port: s.port,
          transport: s.transport ?? 'tcp',
          running: s.running ?? true,
          bind: s.bind,
        })),
        drop: new Set(m.firewall?.drop ?? []),
        tunnels: new Map(),
        redis: new Map(),
      });
      if (m.terminal) this.tabs.set(m.id, { id: m.id, hops: [{ machine: m.id, user: m.user, conn: null }] });
    }
  }

  // ---------- MachineSource ----------

  async topology() {
    const zones: Zone[] = this.level.networks.map((n) => ({ id: n.id, name: n.name ?? n.id, subnet: n.subnet }));
    const nodes: BareNode[] = [...this.machines.values()].map((m) => ({
      id: m.def.id,
      hostname: m.def.id,
      kind: m.def.kind,
      status: m.running ? 'running' : 'stopped',
      user: this.loggedInUser(m.def.id),
      ifaces: Object.entries(m.def.networks).map(([network, ip]) => ({ network, ip })),
    }));
    return { zones, nodes };
  }

  async sockets(machine: string): Promise<string> {
    return this.ssText(machine, false);
  }

  // ---------- shells ----------

  shells(): ShellInfo[] {
    return [...this.tabs.values()].map((t) => ({
      tab: t.id,
      root: t.hops[0].machine,
      chain: t.hops.map((h) => h.machine),
      hopEdges: t.hops.slice(1).map((h) => (h.conn ? this.connEdgeId(h.conn) : null)),
      prompt: this.prompt(t),
    }));
  }

  private connEdgeId(c: SimConn) {
    return edgeId('tcp', c.clientIp, c.clientPort, c.serverIp, c.serverPort);
  }

  private prompt(t: Tab): string {
    const top = t.hops[t.hops.length - 1];
    if (top.app) return `${top.app.db}=> `;
    return `${top.user}@${top.machine}:~$ `;
  }

  private loggedInUser(machine: string): string {
    for (const t of this.tabs.values()) {
      const hop = [...t.hops].reverse().find((h) => h.machine === machine);
      if (hop) return hop.user;
    }
    return this.machines.get(machine)?.def.user ?? 'root';
  }

  // ---------- network rules ----------

  private ipsOf(id: string) {
    return Object.entries(this.machines.get(id)!.def.networks);
  }

  private shared(a: string, b: string) {
    const nb = this.machines.get(b)!.def.networks;
    return this.ipsOf(a).filter(([net]) => net in nb).map(([net]) => net);
  }

  private ipOn(machine: string, towards: string): string {
    const shared = this.shared(machine, towards);
    const ips = this.ipsOf(machine);
    return (ips.find(([net]) => shared.includes(net)) ?? ips[0])[1];
  }

  private reach(from: string, host: string, port: number | null): Reach {
    let target: string | undefined;
    let viaIp: string | undefined;
    const record = this.lookupName(from, host);
    if (record) return this.reach(from, record, port);
    if (host === 'localhost' || host === '127.0.0.1') target = from;
    else if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) {
      viaIp = host;
      target = [...this.machines.keys()].find((id) => this.ipsOf(id).some(([, ip]) => ip === host));
      if (!target) return { ok: false, reason: 'no-route', ip: host };
    } else {
      target = this.machines.has(host) ? host : undefined;
      // Like Docker's DNS: names only resolve inside a shared network.
      if (!target || (target !== from && !this.shared(from, target).length)) return { ok: false, reason: 'unknown-host' };
    }
    const ip = viaIp ?? (target === from ? '127.0.0.1' : this.ipOn(target, from));
    if (target !== from && !this.shared(from, target).length) return { ok: false, reason: 'no-route', target, ip };
    const m = this.machines.get(target)!;
    if (!m.running) return { ok: false, reason: 'no-route', target, ip };
    if (port == null) return { ok: true, target, ip };
    if (target !== from && m.drop.has(port)) return { ok: false, reason: 'timeout', target, ip };
    if (!m.services.some((s) => s.running && s.port === port && s.transport === 'tcp' && (target === from || !s.bind)))
      return { ok: false, reason: 'refused', target, ip };
    return { ok: true, target, ip };
  }

  private ephemeral(): number {
    let p: number;
    do p = 32768 + Math.floor(Math.random() * 28000);
    while (this.usedPorts.has(p));
    this.usedPorts.add(p);
    return p;
  }

  private open(from: string, to: string, toIp: string, port: number, clientProc: string): SimConn {
    const svc = this.machines.get(to)!.services.find((s) => s.port === port)!;
    const c: SimConn = {
      id: this.nextConn++,
      client: from,
      clientIp: from === to ? '127.0.0.1' : this.ipOn(from, to),
      clientPort: this.ephemeral(),
      clientProc,
      server: to,
      serverIp: toIp,
      serverPort: port,
      serverProc: svc.name,
      bytesUp: 300 + Math.floor(Math.random() * 400),
      bytesDown: 800 + Math.floor(Math.random() * 600),
    };
    this.conns.push(c);
    return c;
  }

  private close(c: SimConn) {
    this.conns = this.conns.filter((x) => x !== c);
    this.usedPorts.delete(c.clientPort);
  }

  // ---------- ss output ----------

  private ssText(machine: string, header: boolean, listenOnly = false): string {
    const m = this.machines.get(machine);
    if (!m || !m.running) return '';
    const lines: string[] = [];
    if (header)
      lines.push('Netid State  Recv-Q Send-Q Local Address:Port   Peer Address:Port  Process');
    // Docker's embedded DNS listener is always there (and gets filtered as loopback).
    lines.push(`tcp   LISTEN 0      4096   127.0.0.11:${40000 + machine.length}  0.0.0.0:*`);
    let pid = 10;
    for (const s of m.services) {
      if (!s.running) continue;
      const state = s.transport === 'udp' ? 'UNCONN' : 'LISTEN';
      lines.push(`${s.transport}   ${state} 0      128    ${s.bind ?? '0.0.0.0'}:${s.port}  0.0.0.0:*  users:(("${s.name}",pid=${pid++},fd=3))`);
    }
    if (!listenOnly) {
      for (const c of this.conns) {
        if (c.client === machine) {
          lines.push(`tcp   ESTAB  0      0      ${c.clientIp}:${c.clientPort}  ${c.serverIp}:${c.serverPort}  users:(("${c.clientProc}",pid=${100 + c.id},fd=3))`);
          lines.push(`\t cubic wscale:7,7 rto:204 bytes_sent:${c.bytesUp} bytes_acked:${c.bytesUp} bytes_received:${c.bytesDown}`);
        }
        if (c.server === machine) {
          lines.push(`tcp   ESTAB  0      0      ${c.serverIp}:${c.serverPort}  ${c.clientIp}:${c.clientPort}  users:(("${c.serverProc}",pid=${200 + c.id},fd=4))`);
          lines.push(`\t cubic wscale:7,7 rto:204 bytes_sent:${c.bytesDown} bytes_acked:${c.bytesDown} bytes_received:${c.bytesUp}`);
        }
      }
    }
    return lines.join('\n') + '\n';
  }

  /** A bit of background chatter so live connections show moving dots. */
  tickTraffic() {
    for (const c of this.conns) {
      c.bytesUp += 20 + Math.floor(Math.random() * 60);
      c.bytesDown += 40 + Math.floor(Math.random() * 100);
    }
  }

  private addTraffic(conn: SimConn | null, up: number, down: number) {
    if (!conn) return;
    conn.bytesUp += up;
    conn.bytesDown += down;
  }

  // ---------- commands ----------

  run(tabId: string, line: string): RunResult {
    const tab = this.tabs.get(tabId);
    if (!tab) return { machine: tabId, output: 'no such terminal\n', exitCode: 1, log: false };
    const top = tab.hops[tab.hops.length - 1];
    const here = top.machine;
    const res = (output: string, exitCode = 0, log = true): RunResult => ({ machine: here, output, exitCode, log });
    const trimmed = line.trim();
    // Every keystroke over ssh travels through all the hops.
    for (const h of tab.hops) this.addTraffic(h.conn, trimmed.length + 40, 120);

    if (top.app?.kind === 'psql') return this.runPsql(tab, top, trimmed);
    if (!trimmed) return res('');

    const [cmd, ...args] = trimmed.replace(/^sudo\s+/, '').split(/\s+/);
    switch (cmd) {
      case 'help':
        return res(HELP);
      case 'clear':
        return res('\x1bclear');
      case 'whoami':
        return res(`${top.user}\n`);
      case 'hostname':
        if (args[0] === '-I') return res(this.ipsOf(here).map(([, ip]) => ip).join(' ') + '\n');
        return res(`${here}\n`);
      case 'ip':
        return res(this.ipAddr(here));
      case 'exit':
      case 'logout': {
        if (tab.hops.length === 1) return res('This is your own machine — there is nowhere to exit to.\n');
        tab.hops.pop();
        if (top.conn) this.close(top.conn);
        return res(`logout\nConnection to ${top.machine} closed.\n`);
      }
      case 'ss':
      case 'netstat': {
        const listenOnly = args.some((a) => /^-\w*l/.test(a));
        return res(this.ssText(here, true, listenOnly));
      }
      case 'systemctl':
      case 'service':
        return this.runService(here, cmd === 'service' ? [args[1], args[0]] : args, res);
      case 'ssh':
        return this.runSsh(tab, here, trimmed);
      case 'dig':
      case 'nslookup':
      case 'host':
        return this.runDig(here, trimmed, cmd);
      case 'redis-cli':
        return this.runRedis(here, trimmed);
      case 'iptables':
        return this.runIptables(here, args, res);
      case 'curl':
      case 'wget':
        return this.runCurl(here, trimmed, cmd);
      case 'ping':
        return this.runPing(here, trimmed);
      case 'nc':
      case 'ncat':
      case 'netcat':
      case 'telnet':
        return this.runNc(here, trimmed, cmd);
      case 'psql':
        return this.runPsqlConnect(tab, here, trimmed);
      default:
        return res(`${cmd}: command not found (type "help")\n`, 127);
    }
  }

  private ipAddr(here: string) {
    let out = '1: lo: <LOOPBACK,UP> mtu 65536\n    inet 127.0.0.1/8 scope host lo\n';
    this.ipsOf(here).forEach(([net, ip], i) => {
      const prefix = this.level.networks.find((n) => n.id === net)?.subnet.split('/')[1] ?? '24';
      out += `${i + 2}: eth${i}: <BROADCAST,UP> mtu 1500   # network "${net}"\n    inet ${ip}/${prefix} scope global eth${i}\n`;
    });
    return out;
  }

  private runService(here: string, args: string[], res: (o: string, c?: number, l?: boolean) => RunResult) {
    const [action, name] = args;
    const m = this.machines.get(here)!;
    const svc = m.services.find((s) => s.name === name || `${s.name}.service` === name);
    if (!action || !name) return res('usage: systemctl start|stop|restart|status <service>\n', 1);
    if (!svc) return res(`Failed to ${action} ${name}.service: Unit ${name}.service not found.\n`, 5);
    switch (action) {
      case 'start':
      case 'restart':
        svc.running = true;
        return res('');
      case 'stop':
        svc.running = false;
        for (const c of this.conns.filter((c) => c.server === here && c.serverPort === svc.port)) {
          if (svc.name !== 'sshd') this.close(c); // like real sshd, existing sessions survive a stop
        }
        return res('');
      case 'status':
        return res(
          `● ${svc.name}.service\n     Active: ${svc.running ? 'active (running)' : 'inactive (dead)'}\n     Listen: ${svc.port}/${svc.transport}\n`,
          svc.running ? 0 : 3,
        );
      default:
        return res(`Unknown command verb ${action}.\n`, 1);
    }
  }

  /** Asks the level's DNS machine, like a machine whose resolver points at it. */
  private lookupName(from: string, name: string): string | null {
    const dns = this.level.machines.find((m) => m.kind === 'dns');
    if (!dns || !this.level.dns_records) return null;
    const m = this.machines.get(dns.id)!;
    if (from !== dns.id && !this.shared(from, dns.id).length) return null;
    return m.services.some((s) => s.name === 'dnsmasq' && s.running) ? resolveRecord(this.level, name) : null;
  }

  private runDig(here: string, line: string, tool: string): RunResult {
    const out = (o: string, code = 0): RunResult => ({ machine: here, output: o, exitCode: code, log: true });
    const p = parseCommand(line);
    if (!p) return out(`usage: ${tool} [@server] name\n`, 1);
    const reverse = /\s-x\s*\S/.test(line);
    const short = /\+short/.test(line);
    if (p.server) {
      const r = this.reach(here, p.server, null);
      const up = r.ok && this.machines.get(r.target)!.services.some((s) => s.name === 'dnsmasq' && s.running);
      if (!up) return out(`;; communications error to ${p.server}#53: connection refused\n;; no servers could be reached\n`, 9);
    }
    const records = this.level.dns_records ?? {};
    const answers: [string, string, string][] = [];
    const wanted = reverse ? p.host.split('.').reverse().join('.') + '.in-addr.arpa' : p.host;
    if (reverse) {
      const name = Object.keys(records).find((n) => records[n] === p.host);
      if (name) answers.push([wanted, 'PTR', `${name}.`]);
    } else {
      let cur = p.host;
      while (records[cur] && !/^[\d.]+$/.test(records[cur])) {
        answers.push([cur, 'CNAME', `${records[cur]}.`]);
        cur = records[cur];
      }
      const ip = records[cur] ?? (this.machines.has(cur) && this.shared(here, cur).length ? this.ipOn(cur, here) : null);
      if (ip) answers.push([cur, 'A', ip]);
    }
    if (tool !== 'dig') return answers.length ? out(answers.map(([n, , v]) => `${n} has address ${v}\n`).join('')) : out(`Host ${p.host} not found: 3(NXDOMAIN)\n`, 1);
    if (short) return out(answers.map(([, , v]) => v + '\n').join(''));
    return out(
      `; <<>> DiG <<>> ${line.replace(/^dig\s*/, '')}\n;; ->>HEADER<<- opcode: QUERY, status: ${answers.length ? 'NOERROR' : 'NXDOMAIN'}, id: 4242\n\n;; QUESTION SECTION:\n;${wanted}.\t\tIN\t${reverse ? 'PTR' : 'A'}\n` +
      (answers.length ? `\n;; ANSWER SECTION:\n${answers.map(([n, t, v]) => `${n}.\t0\tIN\t${t}\t${v}\n`).join('')}` : '') +
      `\n;; SERVER: ${p.server ?? '127.0.0.11'}#53\n`);
  }

  private runRedis(here: string, line: string): RunResult {
    const out = (o: string, code = 0): RunResult => ({ machine: here, output: o, exitCode: code, log: true });
    const p = parseCommand(line);
    if (!p) return out('Could not connect to Redis at 127.0.0.1:6379: Connection refused\n', 1);
    const r = this.reach(here, p.host, p.port!);
    if (!r.ok) {
      const why = { 'unknown-host': 'Name or service not known', 'no-route': 'No route to host', timeout: 'Connection timed out', refused: 'Connection refused' }[r.reason];
      return out(`Could not connect to Redis at ${p.host}:${p.port}: ${why}\n`, 1);
    }
    const args = line.split(/\s+/).slice(1);
    const cut = args.indexOf('-h');
    args.splice(cut, 2);
    const [verb = '', key, ...val] = args;
    const db = this.machines.get(r.target)!.redis;
    switch (verb.toLowerCase()) {
      case 'ping': return out('PONG\n');
      case 'set': db.set(key, val.join(' ')); return out('OK\n');
      case 'get': return out(db.has(key) ? `"${db.get(key)}"\n` : '(nil)\n');
      case 'incr': db.set(key, String(Number(db.get(key) ?? 0) + 1)); return out(`(integer) ${db.get(key)}\n`);
      case 'keys': return out([...db.keys()].map((k, i) => `${i + 1}) "${k}"\n`).join('') || '(empty array)\n');
      case '': return { ...out('Interactive redis-cli isn\'t simulated: put the command on the line, e.g. redis-cli -h cache-01 ping\n', 1), log: false };
      default: return out(`(error) ERR unknown command '${verb}'\n`, 1);
    }
  }

  private runIptables(here: string, args: string[], res: (o: string, c?: number) => RunResult) {
    const { drop } = this.machines.get(here)!;
    if (args.includes('-L') || args.includes('-S')) {
      return res('Chain INPUT (policy ACCEPT)\ntarget     prot opt source               destination\n' +
        [...drop].map((p) => `DROP       tcp  --  0.0.0.0/0            0.0.0.0/0            tcp dpt:${p}\n`).join(''));
    }
    const port = Number(args[args.indexOf('--dport') + 1]);
    if (args.includes('-F')) drop.clear();
    else if (args.includes('-D') && drop.has(port)) drop.delete(port);
    else if ((args.includes('-A') || args.includes('-I')) && port && args.includes('DROP')) drop.add(port);
    else return res('iptables: Bad rule (does a matching rule exist in that chain?).\n', 1);
    return res('');
  }

  private runSsh(tab: Tab, here: string, line: string): RunResult {
    const jump = line.match(/\s-J\s*(?:\S+@)?([^\s:]+)(?::(\d+))?/);
    if (jump) return this.runSshJump(tab, here, line, jump[1], Number(jump[2] ?? 22));
    const p = parseCommand(line);
    if (!p) return { machine: here, output: 'usage: ssh [user@]host [-p port]\n', exitCode: 255, log: false };
    const userPart = line.match(/(\S+)@/)?.[1];
    const r = this.reach(here, p.host, p.port!);
    const fail = (msg: string): RunResult => ({ machine: here, output: msg, exitCode: 255, log: true });
    if (!r.ok) {
      switch (r.reason) {
        case 'unknown-host':
          return fail(`ssh: Could not resolve hostname ${p.host}: Name or service not known\n`);
        case 'no-route':
          return fail(`ssh: connect to host ${p.host} port ${p.port}: No route to host\n`);
        case 'timeout':
          return fail(`ssh: connect to host ${p.host} port ${p.port}: Connection timed out\n`);
        case 'refused':
          return fail(`ssh: connect to host ${p.host} port ${p.port}: Connection refused\n`);
      }
    }
    const user = userPart ?? tab.hops[tab.hops.length - 1].user;
    const conn = this.open(here, r.target, r.ip, p.port!, 'ssh');
    const tunnel = line.match(/\s-\w*L\s*(\d+):([^:\s]+):(\d+)/);
    if (tunnel) this.machines.get(here)!.tunnels.set(Number(tunnel[1]), { via: r.target, host: tunnel[2], port: Number(tunnel[3]) });
    if (/\s-\w*N/.test(line)) return { machine: here, output: '', exitCode: 0, log: true }; // no shell: the connection just stays open
    tab.hops.push({ machine: r.target, user, conn });
    return {
      machine: here,
      output: `Welcome to ${r.target} (Debian GNU/Linux)\nLast login: just now from ${conn.clientIp}\n`,
      exitCode: 0,
      log: true,
    };
  }

  /** ssh -J bastion host [command]: the second hop is made by the bastion. */
  private runSshJump(tab: Tab, here: string, line: string, via: string, viaPort: number): RunResult {
    const fail = (msg: string): RunResult => ({ machine: here, output: msg, exitCode: 255, log: false });
    const words = line.replace(/\s-J\s*\S+/, '').split(/\s+/).slice(1);
    const host = words[0]?.split('@').pop();
    if (!host) return fail('usage: ssh -J bastion[:port] host [command]\n');
    const first = this.reach(here, via, viaPort);
    if (!first.ok) return fail(`ssh: connect to host ${via} port ${viaPort}: ${first.reason === 'timeout' ? 'Connection timed out' : 'Connection refused'}\nkex_exchange_identification: Connection closed by remote host\n`);
    const second = this.reach(first.target, host, 22);
    if (!second.ok) return fail(`channel 0: open failed: connect failed: ${second.reason === 'unknown-host' ? 'Name or service not known' : 'Connection refused'}\n`);
    const cmd = words.slice(1).join(' ');
    if (cmd) return { machine: here, output: cmd === 'hostname' ? `${second.target}\n` : 'Only `hostname` is simulated as a remote command.\n', exitCode: 0, log: true };
    const conn = this.open(here, first.target, first.ip, viaPort, 'ssh');
    tab.hops.push({ machine: second.target, user: tab.hops[tab.hops.length - 1].user, conn });
    return { machine: here, output: `Welcome to ${second.target} (Debian GNU/Linux)\n`, exitCode: 0, log: true };
  }

  /** haproxy: next backend in turn whose web server is up. */
  private turn = 0;
  private backend(proxy: string): string | null {
    const up = (this.machines.get(proxy)!.def.backends ?? []).filter((b) => this.reach(proxy, b, 80).ok);
    return up.length ? up[this.turn++ % up.length] : null;
  }

  private runCurl(here: string, line: string, tool: string): RunResult {
    // Several URLs: one request each, like the real curl.
    const urls = line.split(/\s+/).filter((w) => /^https?:\/\//.test(w));
    if (urls.length > 1) {
      const rest = line.split(/\s+/).filter((w) => !urls.includes(w)).join(' ');
      const all = urls.map((u) => this.runCurl(here, `${rest} ${u}`, tool));
      return { ...all[all.length - 1], output: all.map((r) => r.output).join('') };
    }
    const p = parseCommand(line);
    if (p && (p.host === 'localhost' || p.host === '127.0.0.1')) {
      const t = this.machines.get(here)!.tunnels.get(p.port!);
      if (t && this.reach(t.via, t.host, t.port).ok) return { machine: here, output: this.page(t.host, t.port), exitCode: 0, log: true };
    }
    if (!p) return { machine: here, output: `${tool}: try '${tool} http://web-01/'\n`, exitCode: 2, log: false };
    const r = this.reach(here, p.host, p.port!);
    const out = (o: string, code: number): RunResult => ({ machine: here, output: o, exitCode: code, log: true });
    const t = Math.floor(Math.random() * 4);
    if (!r.ok) {
      if (tool === 'wget') {
        const msg = { 'unknown-host': `unable to resolve host address '${p.host}'`, 'no-route': 'No route to host.', timeout: 'Connection timed out.', refused: 'Connection refused.' }[r.reason];
        return out(`Connecting to ${p.host}:${p.port}... failed: ${msg}\n`, 4);
      }
      switch (r.reason) {
        case 'unknown-host':
          return out(`curl: (6) Could not resolve host: ${p.host}\n`, 6);
        case 'no-route':
          return out(`curl: (7) Failed to connect to ${p.host} port ${p.port} after ${t} ms: No route to host\n`, 7);
        case 'timeout':
          return out(`curl: (28) Failed to connect to ${p.host} port ${p.port} after 5001 ms: Timeout was reached\n`, 28);
        case 'refused':
          return out(`curl: (7) Failed to connect to ${p.host} port ${p.port} after ${t} ms: Connection refused\n`, 7);
      }
    }
    const svc = this.machines.get(r.target)!.services.find((s) => s.port === p.port)!;
    const name = this.level.dns_records?.[p.host] ? p.host : null;
    const flag = (f: string) => new RegExp(`\\s-[a-zA-Z]*${f}`).test(line.replace(/\s--\S+/g, ''));
    if (svc.name === 'haproxy') {
      const b = this.backend(r.target);
      return b ? out(this.page(b, 80), 0) : out('<html><body><h1>503 Service Unavailable</h1>\nNo server is available to handle this request.\n</body></html>\n', 0);
    }
    if (p.port === 443) {
      const trusted = /--cacert\s+\/etc\/netgame\/ca\.crt/.test(line);
      if (!flag('k')) {
        if (!trusted) return out('curl: (60) SSL certificate problem: unable to get local issuer certificate\nMore details here: https://curl.se/docs/sslcerts.html\n', 60);
        if (name !== 'shop.lab') return out(`curl: (60) SSL: no alternative certificate subject name matches target host name '${p.host}'\n`, 60);
      }
      const tls = '* SSL connection using TLSv1.3 / TLS_AES_256_GCM_SHA384\n* Server certificate:\n*  subject: CN=shop.lab\n*  start date: Jan  1 00:00:00 2026 GMT\n*  expire date: Jan  1 00:00:00 2036 GMT\n*  issuer: CN=netgame lab CA\n';
      return out((flag('v') ? tls : '') + this.page(r.target, 443), 0);
    }
    if (svc.name === 'nginx' && this.machines.get(r.target)!.services.some((s) => s.port === 443)) {
      const head = `HTTP/1.1 301 Moved Permanently\nServer: nginx\nLocation: https://${p.host}/\n\n`;
      if (/\s-\w*L/.test(line)) return this.runCurl(here, line.replace('http://', 'https://'), tool);
      return out(flag('I') ? head : '<html><head><title>301 Moved Permanently</title></head></html>\n', 0);
    }
    if (flag('I') && svc.name === 'nginx') return out('HTTP/1.1 200 OK\nServer: nginx\nContent-Type: text/html\n\n', 0);
    if (!['nginx', 'apache2', 'httpd', 'node'].includes(svc.name))
      return out(`curl: (52) Empty reply from server\n`, 52); // connected, but it doesn't speak HTTP
    const body = this.page(r.target, p.port!);
    if (tool === 'wget') return out(`Connecting to ${p.host} (${r.ip}):${p.port}... connected.\nHTTP request sent, awaiting response... 200 OK\nSaving to: 'index.html'\n`, 0);
    return out(body, 0);
  }

  private page(machine: string, port: number) {
    return `<!doctype html><html><body><h1>Hello from ${machine}</h1><p>Served by nginx on port ${port}.</p></body></html>\n`;
  }

  private runPing(here: string, line: string): RunResult {
    const p = parseCommand(line);
    if (!p) return { machine: here, output: 'ping: usage error: Destination address required\n', exitCode: 2, log: false };
    const count = Math.min(Number(line.match(/-c\s*(\d+)/)?.[1] ?? 3), 10);
    const r = this.reach(here, p.host, null);
    const out = (o: string, code: number): RunResult => ({ machine: here, output: o, exitCode: code, log: true });
    if (!r.ok && r.reason === 'unknown-host') return out(`ping: ${p.host}: Name or service not known\n`, 2);
    const ip = r.ip ?? p.host;
    let o = `PING ${p.host} (${ip}) 56(84) bytes of data.\n`;
    if (!r.ok) {
      const myIp = this.ipsOf(here)[0][1];
      for (let i = 1; i <= count; i++) o += `From ${myIp} icmp_seq=${i} Destination Host Unreachable\n`;
      o += `\n--- ${p.host} ping statistics ---\n${count} packets transmitted, 0 received, +${count} errors, 100% packet loss\n`;
      return out(o, 1);
    }
    for (let i = 1; i <= count; i++) o += `64 bytes from ${ip}: icmp_seq=${i} ttl=64 time=0.0${4 + Math.floor(Math.random() * 6)} ms\n`;
    o += `\n--- ${p.host} ping statistics ---\n${count} packets transmitted, ${count} received, 0% packet loss\n`;
    return out(o, 0);
  }

  private runNc(here: string, line: string, tool: string): RunResult {
    const p = parseCommand(line);
    if (!p) return { machine: here, output: `usage: ${tool === 'telnet' ? 'telnet host port' : 'nc -zv host port'}\n`, exitCode: 1, log: false };
    const r = this.reach(here, p.host, p.port!);
    const out = (o: string, code: number): RunResult => ({ machine: here, output: o, exitCode: code, log: true });
    if (tool === 'telnet') {
      if (!r.ok) {
        if (r.reason === 'unknown-host') return out(`telnet: could not resolve ${p.host}/${p.port}: Name or service not known\n`, 1);
        const why = { 'no-route': 'No route to host', timeout: 'Connection timed out', refused: 'Connection refused' }[r.reason];
        return out(`Trying ${r.ip}...\ntelnet: Unable to connect to remote host: ${why}\n`, 1);
      }
      return out(`Trying ${r.ip}...\nConnected to ${p.host}.\nEscape character is '^]'.\nConnection closed by foreign host.\n`, 0);
    }
    if (!/\s-\w*z/.test(line))
      return { machine: here, output: 'Interactive nc isn\'t simulated — use "nc -zv host port" to test a port.\n', exitCode: 1, log: false };
    if (!r.ok) {
      if (r.reason === 'unknown-host') return out(`nc: getaddrinfo for host "${p.host}" port ${p.port}: Name or service not known\n`, 1);
      const why = { 'no-route': 'No route to host', timeout: 'Connection timed out', refused: 'Connection refused' }[r.reason];
      return out(`nc: connect to ${p.host} (${r.ip}) port ${p.port} (tcp) failed: ${why}\n`, 1);
    }
    const svc = lookupService(p.port!).name.toLowerCase();
    return out(`Connection to ${p.host} (${r.ip}) ${p.port} port [tcp/${svc}] succeeded!\n`, 0);
  }

  private runPsqlConnect(tab: Tab, here: string, line: string): RunResult {
    const p = parseCommand(line);
    if (!p) return { machine: here, output: 'psql: error: give a host with -h, e.g. psql -h db-01 -U app\n', exitCode: 2, log: false };
    const r = this.reach(here, p.host, p.port!);
    const out = (o: string, code: number): RunResult => ({ machine: here, output: o, exitCode: code, log: true });
    if (!r.ok) {
      if (r.reason === 'unknown-host')
        return out(`psql: error: could not translate host name "${p.host}" to address: Name or service not known\n`, 2);
      const why = { 'no-route': 'No route to host', timeout: 'Connection timed out', refused: 'Connection refused' }[r.reason];
      return out(`psql: error: connection to server at "${p.host}" (${r.ip}), port ${p.port} failed: ${why}\n`, 2);
    }
    const user = line.match(/-U\s*(\S+)/)?.[1] ?? tab.hops[tab.hops.length - 1].user;
    const db = line.match(/-d\s*(\S+)/)?.[1] ?? user;
    const sql = line.match(/\s-c\s*(?:"([^"]*)"|'([^']*)'|(\S+))/);
    if (sql) return /^select/i.test(sql[1] ?? sql[2] ?? sql[3]) ? out(' ?column? \n----------\n        1\n(1 row)\n\n', 0) : out('ERROR:  only SELECT is simulated\n', 1);
    const conn = this.open(here, r.target, r.ip, p.port!, 'psql');
    const top = tab.hops[tab.hops.length - 1];
    top.app = { kind: 'psql', conn, db, user };
    return out(`psql (16.4)\nType "help" for help. \\q to quit.\n\n`, 0);
  }

  private runPsql(tab: Tab, top: Hop, line: string): RunResult {
    const app = top.app!;
    const res = (o: string): RunResult => ({ machine: top.machine, output: o, exitCode: 0, log: false });
    if (line === '\\q' || line === 'exit' || line === 'quit') {
      this.close(app.conn);
      top.app = undefined;
      return res('');
    }
    if (!line) return res('');
    this.addTraffic(app.conn, line.length + 60, 400);
    if (/^select/i.test(line)) return res(' ?column? \n----------\n        1\n(1 row)\n\n');
    if (line === '\\conninfo')
      return res(`You are connected to database "${app.db}" as user "${app.user}" on host "${app.conn.server}" (address "${app.conn.serverIp}") at port "${app.conn.serverPort}".\n`);
    if (line === 'help') return res('Try: SELECT 1;  \\conninfo  \\q\n');
    return res(`ERROR:  syntax error at or near "${line.split(/\s+/)[0]}"\n`);
  }
}
