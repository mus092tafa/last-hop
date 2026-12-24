// Simulator: a tiny fake network so the map can be played without Docker.
// It produces real `ss -tunapi` text (fed through the same parser as Docker mode)
// and realistic tool output (fed through the same command-log parser).
import type { ShellInfo, Zone } from '../../../shared/protocol.ts';
import { lookupService } from '../../../shared/services.ts';
import { parseCommand } from '../commandLog.ts';
import { edgeId } from '../correlate.ts';
import { resolveRecord, type Level, type LevelMachine } from '../level.ts';
import { httpHead, httpRequest, inSubnet, ipcalc, iptables, isIp, sitePage, verdict, type Rule } from './simNet.ts';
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
  /** Firewall and NAT rules (iptables changes them). */
  rules: Rule[];
  /** Extra routes: subnet → gateway address. */
  routes: Map<string, string>;
  /** Addresses this machine has talked to directly (its ARP table). */
  neighbours: Set<string>;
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
  /** `served`: the machine and port that really answer, when a router passes the connection on. */
  | { ok: true; target: string; ip: string; served?: { id: string; port: number } }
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
  iptables -L | -A | -D ...     firewall rules (-t nat: address rewriting)
  tcpdump -n -c 5 port 80       look at packets
  traceroute -n host            the routers on the way
  ipcalc address/bits           subnet arithmetic
  ss -tunap                     list this machine's sockets (what the map reads!)
  ip addr | ip route | ip neigh | hostname | whoami | clear | exit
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
        rules: this.startRules(m),
        routes: new Map(),
        neighbours: new Set(),
        tunnels: new Map(),
        redis: new Map(),
      });
      if (m.terminal) this.tabs.set(m.id, { id: m.id, hops: [{ machine: m.id, user: m.user, conn: null }] });
    }
  }

  private startRules(m: LevelMachine): Rule[] {
    const rules: Rule[] = (m.firewall?.drop ?? []).map((port) => ({ table: 'filter', chain: 'INPUT', proto: 'tcp', port, target: 'DROP' }));
    for (const n of m.nat ?? []) {
      const to = this.level.machines.find((x) => x.id === n.to)!;
      const ip = to.networks[Object.keys(to.networks).find((net) => net in m.networks)!];
      rules.push({ table: 'nat', chain: 'PREROUTING', proto: 'tcp', port: n.port, target: 'DNAT', to: `${ip}:${n.to_port}` });
      rules.push({ table: 'nat', chain: 'POSTROUTING', dst: ip, target: 'MASQUERADE' });
    }
    return rules;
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
    const m = this.machines.get(target)!;
    const direct = target === from || (viaIp ? this.ipsOf(target).some(([net, i]) => i === viaIp && net in this.machines.get(from)!.def.networks) : true);
    if (!direct) {
      const gw = this.gateway(from, ip);
      if (!gw || !this.shared(gw, target).length) return { ok: false, reason: 'no-route', target, ip };
      // The packet arrives, but the answer needs a route too.
      if (!this.gateway(target, this.ipOn(from, gw))) return { ok: false, reason: 'timeout', target, ip };
    }
    if (!m.running) return { ok: false, reason: 'no-route', target, ip };
    if (target !== from) {
      const next = direct ? ip : this.machines.get(from)!.routes.get(this.routeFor(from, ip)!)!;
      this.machines.get(from)!.neighbours.add(next);
    }
    const source = target === from ? '127.0.0.1' : direct ? this.ipOn(from, target) : this.ipOn(from, this.gateway(from, ip)!);
    const nat = target === from || port == null ? undefined : m.rules.find((r) => r.target === 'DNAT' && r.chain === 'PREROUTING' && r.port === port);
    if (nat) {
      const [toIp, toPort] = nat.to!.split(':');
      const masked = m.rules.some((r) => r.target === 'MASQUERADE' && (!r.dst || inSubnet(toIp, r.dst)));
      const inner = this.reach(target, toIp, Number(toPort ?? port));
      if (!inner.ok) return { ok: false, reason: inner.reason, target, ip };
      // Without masquerading the server answers the visitor's own address, which it can't reach.
      if (!masked && !this.shared(inner.target, from).length && !this.gateway(inner.target, source)) return { ok: false, reason: 'timeout', target, ip };
      return { ok: true, target, ip, served: { id: inner.target, port: Number(toPort ?? port) } };
    }
    const said = target === from ? 'ACCEPT' : verdict(m.rules, source, port);
    if (said !== 'ACCEPT') return { ok: false, reason: said === 'REJECT' && port != null ? 'refused' : 'timeout', target, ip };
    if (port == null) return { ok: true, target, ip };
    if (!m.services.some((s) => s.running && s.port === port && s.transport === 'tcp' && (target === from || !s.bind)))
      return { ok: false, reason: 'refused', target, ip };
    return { ok: true, target, ip };
  }

  /** Subnet of the added route that covers this address. */
  private routeFor(from: string, ip: string): string | undefined {
    return [...this.machines.get(from)!.routes.keys()].find((net) => inSubnet(ip, net));
  }

  /** The machine this one hands packets for `ip` to, if it has a route for it. */
  private gateway(from: string, ip: string): string | null {
    const net = this.routeFor(from, ip);
    const via = net && this.machines.get(from)!.routes.get(net);
    return [...this.machines.keys()].find((id) => this.ipsOf(id).some(([, i]) => i === via)) ?? null;
  }

  private ephemeral(): number {
    let p: number;
    do p = 32768 + Math.floor(Math.random() * 28000);
    while (this.usedPorts.has(p));
    this.usedPorts.add(p);
    return p;
  }

  private open(from: string, to: string, toIp: string, port: number, clientProc: string): SimConn {
    const svc = this.machines.get(to)!.services.find((s) => s.port === port);
    const c: SimConn = {
      id: this.nextConn++,
      client: from,
      clientIp: from === to ? '127.0.0.1' : this.ipOn(from, to),
      clientPort: this.ephemeral(),
      clientProc,
      server: to,
      serverIp: toIp,
      serverPort: port,
      serverProc: svc?.name ?? 'nat',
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
        return this.runIp(here, args, res);
      case 'arp':
        return this.runIp(here, ['neigh'], res);
      case 'ipcalc': {
        const c = ipcalc(args.find((x) => !x.startsWith('-')));
        return res(c.output, c.exitCode);
      }
      case 'traceroute':
        return this.runTraceroute(here, args, res);
      case 'tcpdump':
        return this.runTcpdump(here, trimmed, res);
      case 'echo': {
        const m = trimmed.match(/^echo\s+(?:-n\s+)?(.*?)\s*(?:\|\s*base64\s+(-d|--decode)\s*)?$/)!;
        const text = m[1].replace(/^(['"])(.*)\1$/, '$2');
        return res(m[2] ? Buffer.from(text, 'base64').toString() : `${text}\n`);
      }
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
      case 'iptables': {
        const r = iptables(this.machines.get(here)!.rules, args);
        return res(r.output, r.exitCode);
      }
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

  private runIp(here: string, args: string[], res: (o: string, c?: number) => RunResult) {
    const m = this.machines.get(here)!;
    const [obj = 'addr', verb = 'show', ...rest] = args.filter((x) => !x.startsWith('-'));
    const nets = this.ipsOf(here).map(([net, ip], i) => ({ dev: `eth${i}`, ip, subnet: this.level.networks.find((n) => n.id === net)!.subnet }));
    const gw = nets[0].subnet.replace(/\d+\/\d+$/, '1');
    if ('address'.startsWith(obj)) return res(this.ipAddr(here));
    if ('neighbour'.startsWith(obj) || obj === 'neigh') {
      return res([...m.neighbours].map((ip) => `${ip} dev ${nets.find((n) => inSubnet(ip, n.subnet))?.dev ?? 'eth0'} lladdr 02:42:${ip.split('.').map((p) => Number(p).toString(16).padStart(2, '0')).join(':')} REACHABLE\n`).join(''));
    }
    if (!'route'.startsWith(obj)) return res(`Object "${obj}" isn't simulated. Try: ip addr, ip route, ip neigh\n`, 1);
    if (verb === 'get') {
      const to = rest[0] ?? '';
      if (!isIp(to)) return res('Error: any valid prefix is expected rather than "' + to + '".\n', 1);
      const own = nets.find((n) => inSubnet(to, n.subnet));
      const via = m.routes.get(this.routeFor(here, to) ?? '') ?? gw;
      const out = own ?? nets.find((n) => inSubnet(via, n.subnet))!;
      return res(`${to} ${own ? '' : `via ${via} `}dev ${out.dev} src ${out.ip} uid 1000\n    cache\n`);
    }
    if (verb === 'add' || verb === 'replace') {
      const [net, word, via] = rest;
      if (!net || word !== 'via' || !isIp(via ?? '')) return res('usage: ip route add 10.20.0.0/24 via 10.10.0.20\n', 1);
      if (!nets.some((n) => inSubnet(via, n.subnet))) return res('Error: Nexthop has invalid gateway.\n', 2);
      if (verb === 'add' && (m.routes.has(net) || nets.some((n) => n.subnet === net))) return res('RTNETLINK answers: File exists\n', 2);
      m.routes.set(net, via);
      return res('');
    }
    if (verb === 'del' || verb === 'delete') return m.routes.delete(rest[0]) ? res('') : res('RTNETLINK answers: No such process\n', 2);
    return res(`default via ${gw} dev eth0\n` +
      nets.map((n) => `${n.subnet} dev ${n.dev} proto kernel scope link src ${n.ip}\n`).join('') +
      [...m.routes].map(([net, via]) => `${net} via ${via} dev ${nets.find((n) => inSubnet(via, n.subnet))!.dev}\n`).join(''));
  }

  private runTraceroute(here: string, args: string[], res: (o: string, c?: number) => RunResult) {
    const max = Math.min(Number(args[args.indexOf('-m') + 1]) || 30, 30);
    const host = args.filter((x, i) => !x.startsWith('-') && !/^-[mwqN]$/.test(args[i - 1] ?? ''))[0];
    if (!host) return res('usage: traceroute [-n] [-m hops] host\n', 2);
    const r = this.reach(here, host, null);
    if (!r.ok && r.reason === 'unknown-host') return res(`${host}: Name or service not known\n`, 2);
    const ip = r.ip ?? host;
    const gw = this.gateway(here, ip);
    const hops: string[] = [];
    if (gw && !inSubnet(ip, `${this.ipOn(here, gw)}/24`)) hops.push(this.ipOn(gw, here));
    if (r.ok) hops.push(ip);
    const line = (n: number) => ` ${n}  ${hops[n - 1] ? `${hops[n - 1]}  0.0${3 + n} ms  0.0${2 + n} ms  0.0${2 + n} ms` : '* * *'}\n`;
    const count = r.ok ? hops.length : max;
    return res(`traceroute to ${host} (${ip}), ${max} hops max, 60 byte packets\n` + Array.from({ length: count }, (_, i) => line(i + 1)).join(''));
  }

  /** Captures the requests of machines that keep calling this one (`chatter` in the level). */
  private runTcpdump(here: string, line: string, res: (o: string, c?: number) => RunResult) {
    const count = Number(line.match(/-c\s*(\d+)/)?.[1] ?? 10);
    const caller = [...this.machines.values()].find((m) => m.def.chatter?.to === here);
    const head = `tcpdump: verbose output suppressed, use -v[v]... for full protocol decode\nlistening on eth0, link-type EN10MB (Ethernet), snapshot length 262144 bytes\n`;
    const src = caller && this.ipOn(caller.def.id, here);
    const port = line.match(/\bport\s+(\d+)/)?.[1];
    const host = line.match(/\bhost\s+(\S+)/)?.[1];
    if (!caller || !src || (port && port !== '80') || (host && host !== src) || /\b(icmp|udp|arp)\b/.test(line))
      return res(`${head}^C\n0 packets captured\n(The simulator only has the traffic of machines that keep calling this one.)\n`);
    const me = this.ipOn(here, caller.def.id);
    const open = verdict(this.machines.get(here)!.rules, src, 80) === 'ACCEPT';
    const { path, auth } = caller.def.chatter!;
    const text = `GET ${path} HTTP/1.1\nHost: ${me}\nAuthorization: Basic ${Buffer.from(auth).toString('base64')}\nUser-Agent: curl/7.88.1\nAccept: */*\n\n`;
    const [cp, sp] = [`${src}.${this.ephemeral()}`, `${me}.80`];
    type Packet = [from: string, to: string, info: string, body?: string];
    const syn: Packet = [cp, sp, 'Flags [S], seq 1204, win 64240, length 0'];
    const all: Packet[] = open
      ? [syn, [sp, cp, 'Flags [S.], seq 88, ack 1205, win 65160, length 0'], [cp, sp, 'Flags [.], ack 1, win 502, length 0'],
        [cp, sp, `Flags [P.], seq 1:${text.length + 1}, ack 1, win 502, length ${text.length}: HTTP: GET ${path} HTTP/1.1`, text],
        [sp, cp, `Flags [.], ack ${text.length + 1}, win 509, length 0`], [sp, cp, 'Flags [P.], seq 1:250, ack 160, win 509, length 249: HTTP: HTTP/1.1 200 OK', 'HTTP/1.1 200 OK\nServer: nginx\n\n'],
        [cp, sp, 'Flags [F.], seq 160, ack 250, win 501, length 0'], [sp, cp, 'Flags [F.], seq 250, ack 161, win 509, length 0']]
      : [syn]; // the firewall drops it, but tcpdump sees it first
    const seen = all.filter(([from, to]) => (!/\bsrc\b/.test(line) || from === cp) && (!/\bdst\b/.test(line) || to === cp));
    const ascii = /\s-\w*A/.test(line);
    let out = head;
    for (let i = 0; i < Math.min(count, 50); i++) {
      const [from, to, info, body] = seen[i % seen.length];
      out += `12:00:${String(Math.floor(i / seen.length) * 2).padStart(2, '0')}.10${i % 10}000 IP ${from} > ${to}: ${info}\n${ascii ? `E..<..@.@....${body ?? ''}\n` : ''}`;
    }
    return res(`${out}${count} packets captured\n`);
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
    const at = r.served ?? { id: r.target, port: p.port! };
    const svc = this.machines.get(at.id)!.services.find((s) => s.port === at.port)!;
    if (this.machines.get(at.id)!.def.site && svc.name === 'nginx' && tool === 'curl') return out(this.siteAnswer(line), 0);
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
    const body = this.page(at.id, at.port);
    if (tool === 'wget') return out(`Connecting to ${p.host} (${r.ip}):${p.port}... connected.\nHTTP request sent, awaiting response... 200 OK\nSaving to: 'index.html'\n`, 0);
    return out(body, 0);
  }

  private siteAnswer(line: string): string {
    const q = httpRequest(line);
    let a = sitePage(q.host, q.path, q.method);
    let text = '';
    const show = () => (text += (/\s-\w*[iI]/.test(line) ? httpHead(a.status, a.location) : '') + (q.method === 'HEAD' || q.hidden ? '' : a.body));
    if (q.follow && a.location) {
      if (/\s-\w*i/.test(line)) text += httpHead(a.status, a.location);
      a = sitePage(q.host, a.location, q.method);
    }
    show();
    return text + (q.format ?? '').replace(/%\{http_code\}/g, String(a.status)).replace(/\\n/g, '\n');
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
