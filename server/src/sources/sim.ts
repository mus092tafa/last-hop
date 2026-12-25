// Simulator: a tiny fake network so the map can be played without Docker.
// It produces real `ss -tunapi` text (fed through the same parser as Docker mode)
// and realistic tool output (fed through the same command-log parser).
import type { ShellInfo, Zone } from '../../../shared/protocol.ts';
import { dump, sql, type Database } from './simSql.ts';
import { lookupService } from '../../../shared/services.ts';
import { parseCommand } from '../commandLog.ts';
import { edgeId } from '../correlate.ts';
import { type Level, type LevelMachine } from '../level.ts';
import { certIn, covers, keyIn, long6, errorPage, httpHead, httpRequest, inSubnet, ipcalc, iptables, isIp, matches, pem, sitePage, verdict, type Firewall, type Packet, type Rule } from './simNet.ts';
import { badgeFile, certFile, certPairs, curlOptions, hangsUp, listens, listens6, tlsVersions, parseConf, serve, SITE_CONF, type Ans, type Req } from './simNginx.ts';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { parsePipeline, splitOutside, textTool, TEXT_TOOLS, words } from './simShell.ts';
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
  fw: Firewall;
  /** Files the player can read and change. */
  files: Map<string, string>;
  /** Largest packet per network, where it isn't 1500. */
  mtu: Map<string, number>;
  /** Extra routes: subnet → gateway address. */
  routes: Map<string, string>;
  /** Addresses this machine has talked to directly (its ARP table). */
  neighbours: Set<string>;
  /** Addresses in its own networks that nobody answered for. */
  strangers: Set<string>;
  /** ssh -L tunnels: local port → where they come out. */
  tunnels: Map<number, { via: string; host: string; port: number; conn: SimConn; socks?: boolean }>;
  /** Settings files as each program last read them: they only notice changes when (re)started. */
  loaded: Map<string, string>;
  /** Requests to a rate-limited path: when they came. */
  hits: number[];
  /** What redis-server stores. */
  redis: Map<string, string>;
  /** When a Redis key ends, in simulated time. */
  ends: Map<string, number>;
  /** The Redis this one copies (machine id). */
  master?: string;
  pg: Database;
  redisPassword: string;
  /** When each visitor was last let through (nginx limit_req). */
  seen: Map<string, number>;
  /** IPv6 has a firewall of its own. */
  fw6: Firewall;
  /** File modes that the player changed. */
  modes: Map<string, string>;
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
  | { ok: true; target: string; ip: string; src: string; /** The address the other side sees. */ seen?: string; served?: { id: string; port: number } }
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
  openssl s_client | x509       look at certificates
  ssh-keyscan host              ask a machine for its SSH identity
  scp host:/file /tmp/          copy files between machines
  traceroute -n host            the routers on the way
  nmap [-p ports] host          list the open ports of a machine
  cat, tail, grep, awk, sort …  read files, with | between them
  ipcalc address/bits           subnet arithmetic
  ss -tunap                     list this machine's sockets (what the map reads!)
  ip addr | ip route | ip neigh | hostname | whoami | clear | exit
`;

/** The simulator's network cards have their IP address in the MAC address. */
const mac = (ip: string) => `02:42:${ip.split('.').map((p) => Number(p).toString(16).padStart(2, '0')).join(':')}`;
/** Made-up SSH keys: the public half belongs to exactly one private half. */
const keyBlob = (secret: string) => `AAAAC3NzaC1lZDI1NTE5AAAA${createHash('sha256').update(secret).digest('base64').replace(/\W/g, 'x')}`;
const privateKey = (secret: string) => `-----BEGIN OPENSSH PRIVATE KEY-----\n${Buffer.from(secret).toString('base64')}\n-----END OPENSSH PRIVATE KEY-----\n`;
const secretIn = (text: string) => Buffer.from(text.split('\n')[1] ?? '', 'base64').toString();
const certsIn = (text: string) => [...text.matchAll(/-----BEGIN CERTIFICATE-----\n\S+/g)].flatMap((x) => certIn(x[0]) ?? []);
/** From the first certificate up, each one signed by the next, until one that a trusted authority signed. */
const signedUp = ([first, ...helpers]: ReturnType<typeof certsIn>, roots: ReturnType<typeof certsIn>): boolean => {
  const seen = new Set([first]);
  for (let cert = first; cert;) {
    const by = cert.self ? cert.key : cert.by;
    if (roots.some((c) => c.key === by)) return true;
    const next = helpers.find((c) => c.key === by && !seen.has(c));
    if (!next) return false;
    seen.add(cert = next);
  }
  return false;
};
const HOST_KEY = '/etc/ssh/ssh_host_ed25519_key.pub';
const KNOWN_HOSTS = '/home/dev/.ssh/known_hosts';
const cidr = (net: string) => (net === 'default' ? '0.0.0.0/0' : net.includes('/') ? net : `${net}/32`);
const bits = (net: string) => Number(net.split('/')[1] ?? 32);

/** Whole-number arithmetic like in the shell. */
function calc(text: string): number {
  const w = text.match(/0x[\da-f]+|\d+|[-+*/%()&^<>]/g) ?? [];
  const atom = (): number => { const t = w.shift(); if (t === '(') { const v = differ(); w.shift(); return v; } return t === '-' ? -atom() : Number(t ?? 0); };
  const product = (): number => { let v = atom(); while (/^[*/%]$/.test(w[0] ?? '')) { const o = w.shift(); const b = atom(); v = o === '*' ? v * b : b === 0 ? 0 : o === '/' ? Math.trunc(v / b) : v % b; } return v; };
  const sum = (): number => { let v = product(); while (/^[-+]$/.test(w[0] ?? '')) v = w.shift() === '+' ? v + product() : v - product(); return v; };
  const which = (): number => { let v = sum(); while (w[0] === '<' || w[0] === '>') v = Number(w.shift() === '<' ? v < sum() : v > sum()); return v; };
  const both = (): number => { let v = which(); while (w[0] === '&') { w.shift(); v &= which(); } return v; };
  const differ = (): number => { let v = both(); while (w[0] === '^') { w.shift(); v ^= both(); } return v; };
  return differ();
}

/** The public half of a key: always the same for the same key. */
const publicKey = (id: string) => `-----BEGIN PUBLIC KEY-----\n${createHash('sha512').update(`public ${id}`).digest('base64').slice(0, 64)}\n-----END PUBLIC KEY-----\n`;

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
        fw: { rules: this.startRules(m), policy: { ...m.firewall?.policy } },
        files: new Map(Object.entries({
          '/proc/sys/net/ipv4/tcp_syncookies': '1\n',
          '/proc/sys/net/ipv4/tcp_keepalive_time': '7200\n',
          '/proc/sys/net/core/somaxconn': '4096\n',
          '/proc/sys/net/ipv4/ip_local_port_range': '32768\t60999\n',
          '/etc/hosts': `127.0.0.1\tlocalhost\n${Object.values(m.networks).map((ip) => `${ip}\t${m.id}\n`).join('')}${Object.entries(m.hosts ?? {}).map(([n, ip]) => `${ip} ${n}\n`).join('')}`,
          ...((m.services ?? []).some((s) => s.name === 'nginx') ? { '/var/log/nginx/access.log': '', '/var/log/nginx/error.log': '' } : {}),
          ...((m.services ?? []).some((s) => s.port === 443) || m.tls ? { '/etc/nginx/tls/site.crt': pem(m.tls ?? 'shop') } : {}),
          ...(m.files?.[SITE_CONF]?.includes('/etc/netgame/shop.crt') ? { '/etc/netgame/shop.crt': pem('shop') } : {}),
          ...(m.tls ? { '/etc/netgame/shop.crt': pem('shop') } : {}),
          ...(m.kind === 'dns' ? { '/etc/dnsmasq.conf': this.dnsConfig() } : {}),
          ...(m.backends ? { '/etc/haproxy/haproxy.cfg': this.lbConfig(m) } : {}),
          '/home/dev/.ssh/id_ed25519': privateKey('netgame'),
          '/home/dev/.ssh/id_ed25519.pub': `ssh-ed25519 ${keyBlob('netgame')} netgame\n`,
          '/home/dev/.ssh/authorized_keys': `ssh-ed25519 ${keyBlob('netgame')} netgame\n`,
          ...((m.services ?? []).some((s) => s.name === 'sshd') ? { '/etc/ssh/ssh_host_ed25519_key': privateKey(`host ${m.id}`), '/etc/ssh/ssh_host_ed25519_key.pub': `ssh-ed25519 ${keyBlob(`host ${m.id}`)} root@${m.id}\n` } : {}),
          '/home/dev/.ssh/config': 'Host *\n  StrictHostKeyChecking no\n  UserKnownHostsFile /dev/null\n  LogLevel ERROR\n',
          ...m.files,
        })),
        loaded: new Map(),
        hits: [],
        mtu: new Map(Object.entries(m.mtu ?? {})),
        routes: new Map(Object.entries(m.routes ?? {}).filter(([, via]) => via !== 'none').map(([net, via]) => [cidr(net), via])),
        neighbours: new Set(),
        strangers: new Set(),
        tunnels: new Map(),
        redis: new Map(),
        ends: new Map(),
        pg: new Map(),
        redisPassword: '',
        seen: new Map(),
        fw6: { rules: [], policy: {} },
        modes: new Map(),
      });
      this.reload(m.id);
      if (m.terminal) this.tabs.set(m.id, { id: m.id, hops: [{ machine: m.id, user: m.user, conn: null }] });
    }
  }

  // ---------- settings files (the real ones are written by docker/machine/entrypoint.sh) ----------

  private dnsConfig() {
    return 'no-resolv\nno-hosts\nlocal=/lab/\n' + Object.entries(this.level.dns_records ?? {}).map(([n, v]) => (isIp(v) ? `host-record=${n},${v}\n` : `cname=${n},${v}\n`)).join('') +
      (this.level.dns_extra ?? []).map((r) => (r.type === 'MX' ? `mx-host=${r.name},${r.value.split(' ')[1]},${r.value.split(' ')[0]}\n` : r.type === 'AAAA' || r.type === 'A' ? `host-record=${r.name},${r.value}\n` : `txt-record=${r.name},"${r.value}"\n`)).join('');
  }

  private lbConfig(m: LevelMachine) {
    const ip = (id: string) => {
      const nets = this.level.machines.find((x) => x.id === id)!.networks;
      return nets[Object.keys(nets).find((n) => n in m.networks)!];
    };
    return `defaults\n  mode http\n  timeout connect 2s\nfrontend web\n  bind :80\n  default_backend servers\nbackend servers\n  balance roundrobin\n${m.backends!.map((b) => `  server ${b} ${ip(b)}:80 check inter 2s fall 1 rise 1\n`).join('')}`;
  }

  /** What the player's nginx settings answer, for machines whose level brings its own site.conf. */
  private siteConf(id: string) {
    const text = this.machines.get(id)!.loaded.get(SITE_CONF);
    const conf = text === undefined ? null : parseConf(text);
    return conf && typeof conf !== 'string' ? conf : null;
  }

  /** Is this nginx's settings file fine? If not: the error message. */
  private confError(id: string): string {
    const text = this.machines.get(id)!.files.get(SITE_CONF);
    const conf = text === undefined ? null : parseConf(text);
    if (typeof conf === 'string') return conf;
    const files = this.machines.get(id)!.files;
    for (const { cert, key } of conf ? certPairs(conf) : []) {
      const c = certIn(files.get(cert!) ?? '');
      if (c && (c.key ?? 'lab') !== keyIn(files.get(key!))) return `nginx: [emerg] SSL_CTX_use_PrivateKey("${key}") failed (SSL: error:05800074:x509 certificate routines::key values mismatch)\n`;
    }
    return '';
  }

  /** nginx (re)reads its settings: it may listen somewhere else now. */
  private relisten(id: string) {
    const conf = this.siteConf(id);
    const m = this.machines.get(id)!;
    if (!conf) return;
    const old = m.services.filter((s) => s.name === 'nginx');
    const now = listens(conf).map((l) => ({ ...old[0], port: l.port, bind: l.bind }));
    m.services = [...m.services.filter((s) => s.name !== 'nginx'), ...now];
  }

  /** Programs read their settings now. */
  private reload(id: string) {
    const m = this.machines.get(id)!;
    m.loaded = new Map(m.files);
  }

  /** Name → address or other name, as the DNS machine knows them. `*.name` covers everything below a name. */
  private records(): Record<string, string> {
    const dns = this.level.machines.find((m) => m.kind === 'dns');
    const conf = (dns && this.machines.get(dns.id)?.loaded.get('/etc/dnsmasq.conf')) ?? '';
    const out: Record<string, string> = {};
    for (const l of conf.split('\n')) {
      const r = l.replace(/,\d+$/, '').match(/^(host-record|cname)=([^,]+),(\S+)/); // ,300 at the end is a TTL
      const a = l.match(/^address=\/([^/]+)\/(\S+)/);
      if (r && !r[3].includes(':')) out[r[2]] ??= r[3];
      if (a) out[`*.${a[1]}`] = out[a[1]] = a[2];
    }
    return out;
  }

  /** The IPv6 address of a name (AAAA). */
  private record6(name: string): string | undefined {
    const dns = this.level.machines.find((m) => m.kind === 'dns');
    const conf = (dns && this.machines.get(dns.id)?.running && this.machines.get(dns.id)?.loaded.get('/etc/dnsmasq.conf')) || '';
    return conf.split('\n').map((l) => l.match(/^host-record=([^,]+),(?:[\d.]+,)?(\S*:\S*)/)).find((m) => m?.[1] === name)?.[2];
  }

  /** Does this program listen on IPv6 too? */
  private speaks6(m: SimMachine, s: SimService): boolean {
    const conf = s.name === 'nginx' ? this.siteConf(m.def.id) : null;
    return !!m.def.networks6 && !s.bind && (conf ? listens6(conf, s.port) : s.name === 'sshd');
  }

  /** Reaching a machine over IPv6. Only inside one network: that's all the levels need. */
  private reach6(from: string, ip: string, port: number | null): Reach {
    const me = this.machines.get(from)!;
    const m = [...this.machines.values()].find((x) => Object.values(x.def.networks6 ?? {}).some((i) => long6(i) === long6(ip)));
    const net = m && Object.entries(m.def.networks6!).find(([, i]) => long6(i) === long6(ip))![0];
    if (m && net) ip = m.def.networks6![net];
    if (!m || !m.running || !me.def.networks6?.[net!]) return { ok: false, reason: 'no-route', target: m?.def.id, ip };
    const p: Packet = { src: '0.0.0.0', dst: '0.0.0.0', proto: port == null ? 'icmp' : 'tcp', dport: port ?? undefined, state: 'NEW' };
    const v = verdict(m.fw6, 'INPUT', p);
    if (v !== 'ACCEPT') return { ok: false, reason: v === 'REJECT' ? 'refused' : 'timeout', target: m.def.id, ip };
    if (port != null && !m.services.some((s) => s.running && s.port === port && this.speaks6(m, s))) return { ok: false, reason: 'refused', target: m.def.id, ip };
    return { ok: true, target: m.def.id, ip, src: me.def.networks6![net!] };
  }

  /** Milliseconds that `sleep` skipped. */
  private skipped = 0;

  /** How long others may remember this name (seconds). */
  private ttl(name: string): number {
    const dns = this.level.machines.find((m) => m.kind === 'dns');
    const conf = (dns && this.machines.get(dns.id)?.loaded.get('/etc/dnsmasq.conf')) ?? '';
    return Number(conf.split('\n').find((l) => l.startsWith(`host-record=${name},`))?.match(/,(\d+)$/)?.[1] ?? 0);
  }

  /** All IPv4 addresses of a name: DNS may give several. */
  private addresses(name: string): string[] {
    const dns = this.level.machines.find((m) => m.kind === 'dns');
    const conf = (dns && this.machines.get(dns.id)?.loaded.get('/etc/dnsmasq.conf')) ?? '';
    return conf.split('\n').map((l) => l.match(/^host-record=([^,]+),([\d.]+)(?:,\d+)?$/)).filter((m) => m?.[1] === name).map((m) => m![2]);
  }

  private record(name: string): string | undefined {
    const all = this.records();
    return all[name] ?? Object.entries(all).find(([n]) => n.startsWith('*.') && name.endsWith(n.slice(1)))?.[1];
  }

  private startRules(m: LevelMachine): Rule[] {
    const own: Firewall = { rules: [], policy: {} };
    for (const r of m.firewall?.rules ?? []) iptables(own, words(r));
    const rules: Rule[] = [...own.rules, ...(m.firewall?.drop ?? []).map((port): Rule => ({ table: 'filter', chain: 'INPUT', proto: 'tcp', port, target: 'DROP' }))];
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

  /** The machine that has this address, if it's switched on. */
  private owner(ip: string): string | undefined {
    return [...this.machines.values()].find((m) => m.running && Object.values(m.def.networks).includes(ip))?.def.id;
  }

  /** Where a machine sends packets for `ip`: the most specific route wins, like in Linux. */
  private nextHop(here: string, ip: string): { via: string; net: string } | null {
    const m = this.machines.get(here)!;
    const subnet = (id: string) => this.level.networks.find((n) => n.id === id)!.subnet;
    const own = this.ipsOf(here).find(([net]) => inSubnet(ip, subnet(net)));
    const route = [...m.routes].filter(([net]) => inSubnet(ip, net)).sort(([a], [b]) => bits(b) - bits(a))[0];
    if (own && !(route && bits(route[0]) > bits(subnet(own[0])))) return { via: ip, net: own[0] };
    if (route?.[1] === 'blackhole') return null; // thrown away without a word
    const out = route && this.ipsOf(here).find(([net]) => inSubnet(route[1], subnet(net)));
    return out ? { via: route[1], net: out[0] } : null;
  }

  /**
   * Walks a packet from machine to machine: firewalls, routes, and address rewriting on the way.
   * `undo` remembers masqueraded addresses, so the answer finds its way back.
   */
  private travel(from: string, first: Packet, undo: Map<string, string>) {
    let p = { ...first };
    let here = from;
    const hops: { id: string; ip: string }[] = [];
    let mtu = { size: 1500, at: '' };
    const fail = (reason: 'no-route' | 'timeout' | 'refused') => ({ ok: false as const, reason, hops, mtu });
    const judge = (chain: string, lo = false) => {
      const v = verdict(this.machines.get(here)!.fw, chain, p, lo);
      return v === 'ACCEPT' ? null : fail(v === 'REJECT' && p.proto === 'tcp' ? 'refused' : 'timeout');
    };
    const mine = () => p.dst.startsWith('127.') || Object.values(this.machines.get(here)!.def.networks).includes(p.dst);
    const out = judge('OUTPUT', mine());
    if (out) return out;
    for (let ttl = 0; ttl < 12; ttl++) {
      const m = this.machines.get(here)!;
      if (hops.length) {
        const nat = p.state === 'NEW' && m.fw.rules.find((r) => ['DNAT', 'REDIRECT'].includes(r.target) && r.chain === 'PREROUTING' && matches(r, p));
        if (nat && nat.target === 'REDIRECT') p = { ...p, dport: Number(nat.to) };
        else if (nat) {
          const [ip, port] = nat.to!.split(':');
          p = { ...p, dst: ip, dport: Number(port ?? p.dport) };
        } else if (p.state === 'ESTABLISHED' && mine() && undo.has(here)) p = { ...p, dst: undo.get(here)! };
      }
      if (mine()) return judge('INPUT', !hops.length) ?? { ok: true as const, at: here, p, hops, mtu };
      if (hops.length) {
        const no = judge('FORWARD');
        if (no) return no;
      }
      const next = this.nextHop(here, p.dst);
      const to = next && this.owner(next.via);
      if (next && !to) m.strangers.add(next.via);
      if (!next || !to) return fail('no-route');
      const size = m.mtu.get(next.net) ?? 1500;
      if (size < mtu.size) mtu = { size, at: hops.length ? hops[hops.length - 1].ip : '' };
      if (p.state === 'NEW' && hops.length && m.fw.rules.some((r) => r.target === 'MASQUERADE' && matches({ ...r, target: '' }, p))) {
        undo.set(here, p.src);
        p = { ...p, src: m.def.networks[next.net] };
      }
      m.neighbours.add(next.via);
      hops.push({ id: to, ip: next.via });
      here = to;
    }
    return fail('timeout');
  }

  /** A packet there and an answer back. */
  private roundTrip(from: string, ip: string, proto: Packet['proto'], port?: number) {
    const src = ip.startsWith('127.') ? '127.0.0.1' : this.machines.get(from)!.def.networks[this.nextHop(from, ip)?.net ?? this.ipsOf(from)[0][0]];
    const undo = new Map<string, string>();
    const there = this.travel(from, { src, dst: ip, proto, dport: port, sport: 50000, state: 'NEW' }, undo);
    if (!there.ok) return { ...there, src };
    const p = there.p;
    const back = this.travel(there.at, { src: p.dst, dst: p.src, proto, dport: 50000, sport: p.dport, state: 'ESTABLISHED' }, undo);
    // An answer that doesn't come back through the router that changed the address has a stranger's name on it.
    const door = p.dst !== ip && there.hops.find((h) => this.ipsOf(h.id).some(([, i]) => i === ip));
    if (back.ok && door && !back.hops.some((h) => h.id === door.id)) return { ok: false as const, reason: 'timeout' as const, hops: there.hops, mtu: there.mtu, src };
    return back.ok ? { ...there, src, seen: p.src } : { ok: false as const, reason: 'timeout' as const, hops: there.hops, mtu: there.mtu, src };
  }

  private hostsFile(from: string, name: string): string | null {
    const lines = (this.machines.get(from)!.files.get('/etc/hosts') ?? '').split('\n').map((l) => l.replace(/#.*/, '').trim().split(/\s+/));
    return lines.find(([ip, ...names]) => isIp(ip) && names.includes(name))?.[0] ?? null;
  }

  private reach(from: string, host: string, port: number | null, proto: 'tcp' | 'udp' = 'tcp'): Reach {
    if (host.includes(':')) return this.reach6(from, host.replace(/[[\]]/g, ''), port);
    let ip = isIp(host) ? host : host === 'localhost' ? '127.0.0.1' : this.hostsFile(from, host) ?? this.lookupName(from, host);
    if (!ip && this.machines.has(host) && (host === from || this.shared(from, host).length)) ip = this.ipOn(host, from); // like Docker's DNS
    if (!ip) return { ok: false, reason: 'unknown-host' };
    const target = ip.startsWith('127.') ? from : [...this.machines.keys()].find((id) => this.ipsOf(id).some(([, i]) => i === ip));
    const t = this.roundTrip(from, ip, port == null ? 'icmp' : proto, port ?? undefined);
    if (!t.ok) return { ok: false, reason: t.reason, target, ip };
    const at = { id: t.at, port: t.p.dport! };
    if (port != null && !this.machines.get(at.id)!.services.some((s) => s.running && s.port === at.port && s.transport === proto && (!s.bind || s.bind === t.p.dst || (at.id === from && s.bind.startsWith('127.')))))
      return { ok: false, reason: 'refused', target, ip };
    return { ok: true, target: target ?? at.id, ip, src: t.src, seen: t.seen, ...(target && (at.id !== target || (port != null && at.port !== port)) ? { served: at } : {}) };
  }

  private ephemeral(): number {
    let p: number;
    do p = 32768 + Math.floor(Math.random() * 28000);
    while (this.usedPorts.has(p));
    this.usedPorts.add(p);
    return p;
  }

  private open(from: string, to: string, toIp: string, port: number, clientProc: string, src?: string): SimConn {
    const svc = this.machines.get(to)!.services.find((s) => s.port === port);
    const c: SimConn = {
      id: this.nextConn++,
      client: from,
      clientIp: from === to ? '127.0.0.1' : src ?? this.ipOn(from, to),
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
    for (const s of m.services) if (s.running && s.transport === 'tcp' && this.speaks6(m, s)) lines.push(`tcp   LISTEN 0      128    [::]:${s.port}  [::]:*  users:(("${s.name}",pid=${pid++},fd=4))`);
    for (const [port] of m.tunnels) lines.push(`tcp   LISTEN 0      128    127.0.0.1:${port}  0.0.0.0:*  users:(("ssh",pid=${pid++},fd=5))`);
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
    const trimmed = line.trim().replace(/(^|[\s'"])~\//g, '$1/home/dev/');
    // Every keystroke over ssh travels through all the hops.
    for (const h of tab.hops) this.addTraffic(h.conn, trimmed.length + 40, 120);

    if (top.app?.kind === 'psql') return this.runPsql(tab, top, trimmed);
    if (!trimmed) return res('');

    // for x in a b c; do …; done
    const loop = trimmed.match(/^for\s+(\w+)\s+in\s+(.+?)\s*;\s*do\s+(.+?)\s*;?\s*done\b\s*(.*)$/);
    if (loop) {
      const list = loop[2].replace(/\$\(([^()]+)\)/g, (_, c: string) => this.run(tabId, c).output)
        .replace(/\{(\d+)\.\.(\d+)\}/g, (_, a: string, b: string) => Array.from({ length: Math.min(Number(b) - Number(a) + 1, 200) }, (_x, i) => Number(a) + i).join(' '));
      const all = list.trim().split(/\s+/).map((v) => this.run(tabId, loop[3].replace(new RegExp(`\\$(?:${loop[1]}\\b|\\{${loop[1]}\\})`, 'g'), () => v)));
      let out = all.map((r) => r.output).join('');
      const rest = loop[4];
      if (/^(;|&&)/.test(rest)) { const more = this.run(tabId, rest.replace(/^(;|&&)\s*/, '')); return res(out + more.output, more.exitCode); }
      const pipe = parsePipeline(rest.replace(/^\|\s*/, '') || 'cat');
      if (/^>/.test(rest)) Object.assign(pipe, { stages: ['cat'], file: rest.replace(/^>+\s*/, '').trim(), append: rest.startsWith('>>') });
      const files = this.machines.get(here)!.files;
      for (const s of pipe.stages) if (s !== 'cat') out = textTool(s, out, files).output;
      if (!pipe.file) return res(out, all[all.length - 1]?.exitCode ?? 0);
      files.set(pipe.file, (pipe.append ? files.get(pipe.file) ?? '' : '') + out);
      return res('');
    }

    // $((60 * 24)): the shell calculates, in whole numbers.
    if (/\$\(\(/.test(trimmed)) return this.run(tabId, trimmed.replace(/\$\(\(([^()]*(?:\([^()]*\)[^()]*)*)\)\)/g, (_, e: string) => String(calc(e))));

    const parts = splitOutside(trimmed, ';').filter((p) => p.trim());
    if (parts.length > 1) {
      const all = parts.map((p) => this.run(tabId, p));
      return res(all.map((r) => r.output).join(''), all[all.length - 1].exitCode);
    }
    // $(cat file): the text of the file, in the middle of a command.
    if (/\$\(cat [^()\s]+\)/.test(trimmed)) return this.run(tabId, trimmed.replace(/\$\(cat ([^()\s]+)\)/g, (_, f: string) => (this.machines.get(here)!.files.get(f) ?? '').trim().replace(/"/g, '')));
    // $(any other command): what it prints.
    const inner = trimmed.match(/^(?:[^']|'[^']*')*?\$\(((?:[^()'"]|'[^']*'|"[^"]*")+)\)/);
    if (inner) return this.run(tabId, trimmed.replace(`$(${inner[1]})`, () => this.run(tabId, inner[1]).output.trim()));
    // `a || b`: b only runs if a failed.
    const or = trimmed.match(/^((?:[^'"|]|\|(?!\|)|'[^']*'|"[^"]*")+?)\s*\|\|\s*(.+)$/);
    if (or) {
      const first = this.run(tabId, or[1]);
      if (!first.exitCode) return first;
      const then = this.run(tabId, or[2]);
      return res(first.output + then.output, then.exitCode);
    }
    // `a && b`: b only runs if a worked.
    const chain = trimmed.match(/^((?:[^'"&]|'[^']*'|"[^"]*")+?)\s*&&\s*(.+)$/);
    if (chain) {
      const first = this.run(tabId, chain[1]);
      if (first.exitCode) return res(first.output, first.exitCode);
      const then = this.run(tabId, chain[2]);
      return res(first.output + then.output, then.exitCode);
    }
    const pipe = parsePipeline(trimmed);
    const files = this.machines.get(here)!.files;
    const seen = trimmed.match(/^(?:sudo\s+)?ls\s+-l\s+(\/\S+)$/)?.[1];
    if (seen && files.has(seen)) {
      const mode = this.machines.get(here)!.modes.get(seen) ?? '644';
      const bits = /^0?[0-7]{3}$/.test(mode) ? [...mode.slice(-3)].map((d) => ['---', '--x', '-w-', '-wx', 'r--', 'r-x', 'rw-', 'rwx'][Number(d)]).join('') : 'rw-------';
      return res(`-${bits} 1 root root ${files.get(seen)!.length} Mar 12 09:00 ${seen}\n`);
    }
    if (pipe.stages.length > 1 || pipe.file || /^openssl\s/.test(pipe.stages[0]) || TEXT_TOOLS.has(pipe.stages[0].split(/\s+/)[0])) {
      let out = { output: '', exitCode: 0 };
      for (const [i, stage] of pipe.stages.entries())
        out = TEXT_TOOLS.has(stage.split(/\s+/)[0]) ? textTool(stage, i ? out.output : null, files) : /^(openssl|nc)\s/.test(stage) ? this.pipeTool(here, stage, i ? out.output : null) : i && /^ssh\s/.test(stage) ? this.pipeSsh(tabId, here, stage, out.output) : i ? { output: `${stage.split(/\s+/)[0]}: command not found\n`, exitCode: 127 } : this.run(tabId, stage);
      if (!pipe.file) return res(out.output, out.exitCode);
      if (pipe.file !== '/dev/null') files.set(pipe.file, (pipe.append ? files.get(pipe.file) ?? '' : '') + out.output);
      return res('', out.exitCode);
    }

    const [cmd, ...args] = trimmed.replace(/^sudo\s+/, '').split(/\s+/);
    const m0 = this.machines.get(here)!;
    switch (cmd) {
      case 'getent': {
        const ip = args[0] === 'hosts' && args[1] ? this.hostsFile(here, args[1]) ?? this.lookupName(here, args[1]) ?? (this.machines.has(args[1]) && this.shared(here, args[1]).length ? this.ipOn(args[1], here) : null) : null;
        return ip ? res(`${ip.padEnd(15)} ${args[1]}\n`) : res('', 2);
      }
      case 'sleep': // Simulated time: nobody waits, but the counters forget.
        this.skipped += (Number(args[0]) || 0) * 1000;
        for (const m of this.machines.values()) m.hits = [];
        return res('');
      case 'iptables-save':
        return res(`*filter\n${iptables(m0.fw, ['-S']).output.replace(/^-P (\S+) (\S+)$/gm, ':$1 $2 [0:0]')}COMMIT\n`);
      case 'iptables-restore': {
        const text = m0.files.get(args.find((a) => !a.startsWith('-')) ?? '');
        if (text === undefined) return res("iptables-restore: give a file with saved rules\n", 1);
        m0.fw.rules = m0.fw.rules.filter((r) => r.table !== 'filter');
        for (const l of text.split('\n')) {
          const chain = l.match(/^:(\S+) (ACCEPT|DROP)/);
          if (chain) m0.fw.policy[chain[1]] = chain[2];
          else if (l.startsWith('-A')) iptables(m0.fw, words(l));
        }
        return res('');
      }
      case 'ip6tables': {
        const r = iptables(m0.fw6, words(trimmed.replace(/^sudo\s+/, '')).slice(1));
        return res(r.output.replace(/iptables/g, 'ip6tables').replace(/0\.0\.0\.0\/0/g, '::/0     '), r.exitCode);
      }
      case 'chmod': {
        for (const f of args.slice(1)) {
          if (![...m0.files.keys()].some((k) => k === f || k.startsWith(`${f}/`))) return res(`chmod: cannot access '${f}': No such file or directory\n`, 1);
          m0.modes.set(f, args[0]);
        }
        return res('');
      }
      case 'ssh-keygen': {
        const opt = (o: string) => args[args.indexOf(o) + 1] ?? '';
        if (args.includes('-R')) {
          const old = (m0.files.get(KNOWN_HOSTS) ?? '').split('\n');
          const at = old.findIndex((l) => l.split(' ')[0].split(',').includes(opt('-R')));
          if (at < 0) return res(`Host ${opt('-R')} not found in ${KNOWN_HOSTS}\n`, 1);
          m0.files.set(KNOWN_HOSTS, old.filter((l) => !l.split(' ')[0].split(',').includes(opt('-R'))).join('\n'));
          return res(`# Host ${opt('-R')} found: line ${at + 1}\n${KNOWN_HOSTS} updated.\nOriginal contents retained as ${KNOWN_HOSTS}.old\n`);
        }
        if (args.some((a) => /^-\w*l/.test(a))) {
          const file = args.find((a) => a.startsWith('/')) ?? '';
          const lines = (m0.files.get(file) ?? '').split('\n').map((l) => l.split(' ')).filter((l) => l[1] === 'ssh-ed25519'); // a list of known machines
          if (lines.length) return res(lines.map(([name, , blob]) => `256 SHA256:${createHash('sha256').update(blob).digest('base64').slice(0, 43)} ${name} (ED25519)\n`).join(''));
          const pub = (m0.files.get(file.endsWith('.pub') ? file : `${file}.pub`) ?? '').split(' ');
          return pub[1] ? res(`256 SHA256:${createHash('sha256').update(pub[1]).digest('base64').slice(0, 43)} ${pub.slice(2).join(' ').trim()} (ED25519)\n`) : res(`ssh-keygen: ${file}: No such file or directory\n`, 255);
        }
        const file = args.includes('-f') ? opt('-f') : '';
        if (!file || !/\s-N\s*(''|"")/.test(trimmed)) return res("The simulator only knows: ssh-keygen -q -t ed25519 -N '' -C name -f ~/.ssh/new_key\n", 1);
        const name = args.includes('-C') ? opt('-C') : 'dev@' + here;
        const secret = `${name}:${file}:${Math.random()}`;
        m0.files.set(file, privateKey(secret));
        m0.files.set(`${file}.pub`, `ssh-ed25519 ${keyBlob(secret)} ${name}\n`);
        m0.modes.set(file, '600');
        return res('');
      }
      case 'ssh-keyscan': {
        const host = args.filter((a, i) => !a.startsWith('-') && !/^-[tTp]$/.test(args[i - 1] ?? '')).pop() ?? '';
        const r = this.reach(here, host, 22);
        if (!r.ok) return res('', 1);
        return res(`${host} ${(this.machines.get(r.target)!.files.get(HOST_KEY) ?? '').split(' ').slice(0, 2).join(' ')}\n`);
      }
      case 'sshd': return args.includes('-T') ? res('port 22\nmaxauthtries 6\npermitrootlogin no\npubkeyauthentication yes\npasswordauthentication no\nauthorizedkeysfile .ssh/authorized_keys .ssh/authorized_keys2\n') : res('The simulator only knows: sudo sshd -T\n', 1);
      case 'scp': return this.runScp(here, args, res);
      case 'nginx': {
        if (!args.includes('-t')) return res('Start it with: sudo systemctl start nginx. To check the settings: sudo nginx -t\n', 1);
        const wrong = this.confError(here);
        return wrong ? res(`${wrong}nginx: configuration file /etc/nginx/nginx.conf test failed\n`, 1) : res('nginx: the configuration file /etc/nginx/nginx.conf syntax is ok\nnginx: configuration file /etc/nginx/nginx.conf test is successful\n');
      }
      case 'haproxy': {
        const file = args[args.indexOf('-f') + 1];
        if (!args.includes('-c') || !args.includes('-f')) return res('The simulator only knows: haproxy -c -f /etc/haproxy/haproxy.cfg\n', 1);
        const known = /^\s*(#.*|defaults|frontend .+|backend .+|mode .+|timeout .+|bind .+|default_backend .+|balance .+|option .+|server \S+ \S+:\d+( (check|inter \S+|fall \d+|rise \d+|weight \d+|disabled|backup))*)?\s*$/;
        const wrong = (this.machines.get(here)!.files.get(file) ?? 'missing').split('\n').findIndex((l) => !known.test(l));
        return wrong < 0 ? res('Configuration file is valid\n') : res(`[ALERT] config : parsing [${file}:${wrong + 1}] : unknown keyword\n[ALERT] config : Error(s) found in configuration file : ${file}\n`, 1);
      }
      case 'pkill': {
        const what = args.filter((a) => !a.startsWith('-'))[0] ?? '';
        const m = this.machines.get(here)!;
        const mine = [...this.machines.values()].flatMap((x) => [...x.tunnels].filter(([port, t]) => t.conn.client === here && (what === 'ssh' || String(port).includes(what.replace(/\D/g, '') || 'x'))).map(([port, t]) => ({ x, port, t })));
        for (const { x, port, t } of mine) {
          x.tunnels.delete(port);
          this.close(t.conn);
        }
        void m;
        return res('', mine.length ? 0 : 1);
      }
      case 'nmap':
        return this.runNmap(here, args, res);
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
        const r = iptables(this.machines.get(here)!.fw, words(trimmed).filter((w, i) => i || w !== 'sudo').slice(1));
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
      case 'pg_dump': {
        const p = parseCommand(trimmed);
        if (!p) return res('pg_dump: error: give a host with -h, e.g. pg_dump -h db-01 -U app\n', 1);
        const r = this.reach(here, p.host, p.port!);
        if (!r.ok) return { machine: here, output: `pg_dump: error: connection to server at "${p.host}", port ${p.port} failed\n`, exitCode: 1, log: true };
        return { machine: here, output: dump(this.machines.get(r.target)!.pg), exitCode: 0, log: true };
      }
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
      const six = this.machines.get(here)!.def.networks6?.[net];
      out += `${i + 2}: eth${i}: <BROADCAST,UP> mtu ${this.machines.get(here)!.mtu.get(net) ?? 1500}   # network "${net}"\n    link/ether ${mac(ip)} brd ff:ff:ff:ff:ff:ff\n    inet ${ip}/${prefix} scope global eth${i}\n${six ? `    inet6 ${six}/64 scope global nodad\n    inet6 fe80::42:${mac(ip).split(':').slice(2, 3)[0]}ff:fe${mac(ip).split(':')[3]}:${mac(ip).split(':').slice(4).join('')}/64 scope link\n` : ''}`;
    });
    return out;
  }

  private runService(here: string, args: string[], res: (o: string, c?: number, l?: boolean) => RunResult) {
    const [action, name] = args;
    const m = this.machines.get(here)!;
    const all = m.services.filter((s) => s.name === name || `${s.name}.service` === name);
    const svc = all[0];
    if (!action || !name) return res('usage: systemctl start|stop|restart|status <service>\n', 1);
    if (!svc) return res(`Failed to ${action} ${name}.service: Unit ${name}.service not found.\n`, 5);
    switch (action) {
      case 'reload':
        if (svc.name === 'nginx' && this.confError(here)) return res(this.confError(here), 1);
        this.reload(here);
        if (svc.name === 'nginx') this.relisten(here);
        return res('');
      case 'start':
      case 'restart': {
        const taken = m.services.find((s) => !all.includes(s) && s.running && s.transport === 'tcp' && all.some((a) => a.port === s.port));
        if (taken) return res(`${name}: bind() to 0.0.0.0:${taken.port} failed (98: Address already in use)\n`, 1);
        if (svc.name === 'nginx' && this.confError(here)) return res(this.confError(here), 1);
        this.reload(here);
        if (svc.name === 'nginx') this.relisten(here);
        for (const s of m.services.filter((s) => s.name === svc.name)) s.running = true;
        return res('');
      }
      case 'stop':
        for (const s of all) s.running = false;
        if (svc.name === 'redis') { m.redis = new Map(); m.master = undefined; } // it lives in memory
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
    if (!dns) return null;
    const m = this.machines.get(dns.id)!;
    if (from !== dns.id && !this.shared(from, dns.id).length) return null;
    if (!m.services.some((s) => s.name === 'dnsmasq' && s.running)) return null;
    return from === dns.id || this.roundTrip(from, this.ipOn(dns.id, from), 'udp', 53).ok ? this.resolveName(name) : null;
  }

  private resolveName(name: string): string | null {
    let cur: string | undefined = name;
    for (let i = 0; i < 5 && cur; i++) {
      cur = this.record(cur);
      if (cur && isIp(cur)) return cur;
    }
    return null;
  }

  private runDig(here: string, line: string, tool: string): RunResult {
    const out = (o: string, code = 0): RunResult => ({ machine: here, output: o, exitCode: code, log: true });
    const p = parseCommand(line);
    if (!p) return out(`usage: ${tool} [@server] name\n`, 1);
    const reverse = /\s-x\s*\S/.test(line);
    const short = /\+short/.test(line);
    const dns = this.level.machines.find((m) => m.kind === 'dns');
    const server = p.server ?? (dns && this.shared(here, dns.id).length ? this.ipOn(dns.id, here) : null);
    if (server) {
      const r = this.reach(here, server, 53, /\+tcp/.test(line) ? 'tcp' : 'udp');
      const ip = p.server ? r.ip ?? p.server : '127.0.0.11';
      if (!r.ok) return out(`;; communications error to ${ip}#53: ${r.reason === 'refused' ? 'connection refused' : 'timed out'}\n;; no servers could be reached\n`, 9);
    }
    const records = new Proxy({}, { get: (_, n) => this.record(String(n)), ownKeys: () => Object.keys(this.records()), getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }) }) as Record<string, string>;
    const answers: [string, string, string][] = [];
    const wanted = reverse ? p.host.split('.').reverse().join('.') + '.in-addr.arpa' : p.host;
    const type = line.match(/\s(MX|TXT|CNAME|NS|AAAA|SRV|CAA)\b/i)?.[1].toUpperCase();
    if (type === 'AAAA') {
      const six = this.record6(p.host);
      if (six) answers.push([p.host, 'AAAA', six]);
    } else if (type && type !== 'CNAME') {
      // From the settings the DNS server has read, so that changes count.
      const dns = this.level.machines.find((m) => m.kind === 'dns');
      const conf = (dns && this.machines.get(dns.id)?.loaded.get('/etc/dnsmasq.conf')) ?? '';
      if (type === 'TXT') for (const m of conf.matchAll(/^txt-record=([^,\s]+),"(.*)"\s*$/gm)) if (m[1] === p.host) answers.push([p.host, type, `"${m[2]}"`]);
      if (type === 'CAA') for (const m of conf.matchAll(/^caa-record=([^,\s]+),(\d+),(\w+),(\S+)\s*$/gm)) if (m[1] === p.host) answers.push([p.host, type, `${m[2]} ${m[3]} "${m[4]}"`]);
      if (type === 'SRV') for (const m of conf.matchAll(/^srv-host=([^,\s]+),([^,\s]+),(\d+)(?:,(\d+))?(?:,(\d+))?\s*$/gm)) if (m[1] === p.host) answers.push([p.host, type, `${m[4] ?? 0} ${m[5] ?? 0} ${m[3]} ${m[2]}.`]);
      if (type === 'MX') for (const m of conf.matchAll(/^mx-host=([^,\s]+),([^,\s]+),(\d+)\s*$/gm)) if (m[1] === p.host) answers.push([p.host, type, `${m[3]} ${m[2]}.`]);
    } else if (reverse) {
      const name = Object.keys(records).find((n) => records[n] === p.host);
      if (name) answers.push([wanted, 'PTR', `${name}.`]);
    } else {
      let cur = p.host;
      while (records[cur] && !/^[\d.]+$/.test(records[cur])) {
        answers.push([cur, 'CNAME', `${records[cur]}.`]);
        cur = records[cur];
      }
      const ip = records[cur] ?? (this.machines.has(cur) && this.shared(here, cur).length ? this.ipOn(cur, here) : null);
      const all = this.addresses(cur);
      if (all.length > 1) answers.push(...all.map((a): [string, string, string] => [cur, 'A', a]));
      else if (ip) answers.push([cur, 'A', ip]);
    }
    if (tool !== 'dig') return answers.length ? out(answers.map(([n, , v]) => `${n} has address ${v}\n`).join('')) : out(`Host ${p.host} not found: 3(NXDOMAIN)\n`, 1);
    if (short) return out(answers.map(([, , v]) => v + '\n').join(''));
    return out(
      `; <<>> DiG <<>> ${line.replace(/^dig\s*/, '')}\n;; ->>HEADER<<- opcode: QUERY, status: ${answers.length || records[p.host] || this.level.dns_extra?.some((r) => r.name === p.host) ? 'NOERROR' : 'NXDOMAIN'}, id: 4242\n\n;; QUESTION SECTION:\n;${wanted}.\t\tIN\t${reverse ? 'PTR' : 'A'}\n` +
      (answers.length ? `\n;; ANSWER SECTION:\n${answers.map(([n, t, v]) => `${n}.\t${this.ttl(n)}\tIN\t${t}\t${v}\n`).join('')}` : '') +
      `\n;; SERVER: ${p.server ?? '127.0.0.11'}#53\n`);
  }

  private runRedis(here: string, line: string): RunResult {
    const out = (o: string, code = 0): RunResult => ({ machine: here, output: o, exitCode: code, log: true });
    if (!/\s-h\s/.test(line)) line = line.replace(/^redis-cli/, 'redis-cli -h localhost');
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
    const pass = args.indexOf('-a');
    const given = pass < 0 ? '' : args.splice(pass, 2)[1];
    const server = this.machines.get(r.target)!;
    const warn = given ? "Warning: Using a password with '-a' or '-u' option on the command line interface may not be safe.\n" : '';
    if (given && given !== server.redisPassword) return out(`${warn}AUTH failed: WRONGPASS invalid username-password pair or user is disabled.\n${server.redisPassword ? '(error) NOAUTH Authentication required.\n' : ''}`);
    if (!given && server.redisPassword) return out('(error) NOAUTH Authentication required.\n');
    const [verb = '', key, ...val] = args;
    const db = server.redis;
    const now = Date.now() + this.skipped;
    for (const [k, end] of server.ends) if (now >= end) { db.delete(k); server.ends.delete(k); }
    const copies = [...this.machines.values()].filter((m) => m.master === r.target && m.services.some((s) => s.name === 'redis' && s.running));
    if (server.master && ['set', 'incr', 'del', 'expire', 'lpush', 'rpush', 'lpop', 'rpop'].includes(verb.toLowerCase())) return out("(error) READONLY You can't write against a read only replica.\n");
    const share = () => { for (const c of copies) { c.redis = new Map(db); c.ends = new Map(server.ends); } };
    switch (verb.toLowerCase()) {
      case 'replicaof': {
        if (key?.toLowerCase() === 'no') { server.master = undefined; return out('OK\n'); }
        const from = this.reach(r.target, key ?? '', Number(val[0] ?? 6379));
        server.master = from.target ?? '?';
        if (from.ok) {
          server.redis = new Map(this.machines.get(from.target)!.redis);
          server.ends = new Map(this.machines.get(from.target)!.ends);
          this.open(r.target, from.target, from.ip, 6379, 'redis-server');
        }
        return out('OK\n');
      }
      case 'role': return out(server.master ? `1) "slave"\n2) "${this.ipOn(server.master, r.target) ?? ''}"\n3) (integer) 6379\n4) "${this.machines.get(server.master)?.services.some((s) => s.name === 'redis' && s.running) ? 'connected' : 'connect'}"\n5) (integer) 14\n` : `1) "master"\n2) (integer) 14\n3) ${copies.map((c, i) => `${i + 1}) 1) "${this.ipOn(c.def.id, r.target)}"\n`).join('   ') || '(empty array)\n'}`);
      // Lists are kept as one text, newest first.
      case 'lpush': db.set(key, [...val.reverse(), ...(db.get(key)?.split('\n') ?? [])].join('\n')); share(); return out(`(integer) ${db.get(key)!.split('\n').length}\n`);
      case 'rpush': db.set(key, [...(db.get(key)?.split('\n') ?? []), ...val].join('\n')); share(); return out(`(integer) ${db.get(key)!.split('\n').length}\n`);
      case 'llen': return out(`(integer) ${db.get(key)?.split('\n').length ?? 0}\n`);
      case 'lpop': case 'rpop': {
        const all = db.get(key)?.split('\n') ?? [];
        const last = verb.toLowerCase() === 'lpop' ? all.shift() : all.pop();
        if (all.length) db.set(key, all.join('\n')); else db.delete(key);
        share();
        return out(last === undefined ? '(nil)\n' : `"${last}"\n`);
      }
      case 'ttl': return out(`(integer) ${!db.has(key) ? -2 : server.ends.has(key) ? Math.ceil((server.ends.get(key)! - now) / 1000) : -1}\n`);
      case 'expire': if (db.has(key)) server.ends.set(key, now + Number(val[0]) * 1000); share(); return out(`(integer) ${db.has(key) ? 1 : 0}\n`);
      case 'del': { const had = db.delete(key); share(); return out(`(integer) ${had ? 1 : 0}\n`); }
      case 'config':
        if (key?.toLowerCase() !== 'set' || val[0] !== 'requirepass') return out('(error) ERR the simulator only knows: config set requirepass <password>\n', 1);
        server.redisPassword = val[1]?.replace(/['"]/g, '') ?? '';
        return out('OK\n');
      case 'ping': return out(`${warn}PONG\n`);
      case 'set': {
        const nx = val.findIndex((v) => /^nx$/i.test(v));
        if (nx > 0) {
          val.splice(nx, 1);
          if (db.has(key)) return out('(nil)\n');
        }
        const ex = val.findIndex((v) => /^ex$/i.test(v));
        server.ends.delete(key);
        if (ex > 0) server.ends.set(key, now + Number(val.splice(ex, 2)[1]) * 1000);
        db.set(key, val.join(' '));
        share();
        return out('OK\n');
      }
      case 'get': return out(db.has(key) ? `"${db.get(key)}"\n` : '(nil)\n');
      case 'incr': db.set(key, String(Number(db.get(key) ?? 0) + 1)); share(); return out(`(integer) ${db.get(key)}\n`);
      case 'keys': return out([...db.keys()].map((k, i) => `${i + 1}) "${k}"\n`).join('') || '(empty array)\n');
      case '': return { ...out('Interactive redis-cli isn\'t simulated: put the command on the line, e.g. redis-cli -h cache-01 ping\n', 1), log: false };
      default: return out(`(error) ERR unknown command '${verb}'\n`, 1);
    }
  }

  private runIp(here: string, args: string[], res: (o: string, c?: number) => RunResult) {
    const m = this.machines.get(here)!;
    if (args[0] === '-6' && /^a/.test(args[1] ?? '')) return res(this.ipAddr(here).split('\n').filter((l) => !/inet |link\//.test(l)).join('\n'));
    if (args[0] === '-s' && /^l/.test(args[1] ?? '')) return res('2: eth0: <BROADCAST,MULTICAST,UP,LOWER_UP> mtu 1500 state UP\n    RX:  bytes packets errors dropped  missed   mcast\n         48213     391      0       0       0       0\n    TX:  bytes packets errors dropped carrier collsns\n         39377     344      0       0       0       0\n');
    const [obj = 'addr', verb = 'show', ...rest] = args.filter((x) => !x.startsWith('-'));
    const nets = this.ipsOf(here).map(([net, ip], i) => ({ dev: `eth${i}`, ip, subnet: this.level.networks.find((n) => n.id === net)!.subnet }));
    const gw = nets[0].subnet.replace(/\d+\/\d+$/, '1');
    if (obj === 'link' && verb === 'set') {
      const dev = nets.find((n) => rest.includes(n.dev));
      const size = Number(rest[rest.indexOf('mtu') + 1]);
      if (!dev || !rest.includes('mtu') || !size) return res('The simulator only knows: ip link set dev eth0 mtu 1400\n', 1);
      m.mtu.set(this.ipsOf(here)[nets.indexOf(dev)][0], size);
      return res('');
    }
    if ('address'.startsWith(obj) || 'link'.startsWith(obj)) return res(this.ipAddr(here));
    if ('neighbour'.startsWith(obj) || obj === 'neigh') {
      if (verb === 'flush') {
        m.neighbours.clear();
        m.strangers.clear();
        return res('');
      }
      return res([...m.neighbours].map((ip) => `${ip} dev ${nets.find((n) => inSubnet(ip, n.subnet))?.dev ?? 'eth0'} lladdr ${mac(ip)} REACHABLE\n`).join('') + [...m.strangers].map((ip) => `${ip} dev ${nets.find((n) => inSubnet(ip, n.subnet))?.dev ?? 'eth0'} FAILED\n`).join(''));
    }
    if (!'route'.startsWith(obj)) return res(`Object "${obj}" isn't simulated. Try: ip addr, ip route, ip neigh\n`, 1);
    if (verb === 'get') {
      const to = rest[0] ?? '';
      if (!isIp(to)) return res('Error: any valid prefix is expected rather than "' + to + '".\n', 1);
      const next = this.nextHop(here, to)?.via;
      const own = next && next !== to ? undefined : nets.find((n) => inSubnet(to, n.subnet));
      const via = next ?? gw;
      const out = own ?? nets.find((n) => inSubnet(via, n.subnet))!;
      return res(`${to} ${own ? '' : `via ${via} `}dev ${out.dev} src ${out.ip} uid 1000\n    cache\n`);
    }
    if ((verb === 'add' || verb === 'replace') && rest[0] === 'blackhole' && rest[1]) {
      if (verb === 'add' && m.routes.has(cidr(rest[1]))) return res('RTNETLINK answers: File exists\n', 2);
      m.routes.set(cidr(rest[1]), 'blackhole');
      return res('');
    }
    if (rest[0] === 'blackhole') rest.shift();
    if (verb === 'add' || verb === 'replace') {
      const [net, word, via] = rest;
      if (!net || word !== 'via' || !isIp(via ?? '')) return res('usage: ip route add 10.20.0.0/24 via 10.10.0.20\n', 1);
      if (!nets.some((n) => inSubnet(via, n.subnet))) return res('Error: Nexthop has invalid gateway.\n', 2);
      if (verb === 'add' && (m.routes.has(net) || nets.some((n) => n.subnet === net))) return res('RTNETLINK answers: File exists\n', 2);
      m.routes.set(cidr(net), via);
      return res('');
    }
    if (verb === 'del' || verb === 'delete') return m.routes.delete(cidr(rest[0] ?? '')) ? res('') : res('RTNETLINK answers: No such process\n', 2);
    const def = m.routes.get('0.0.0.0/0') ?? (m.def.routes?.default === 'none' ? null : gw);
    return res((def ? `default via ${def} dev ${nets.find((n) => inSubnet(def, n.subnet))!.dev}\n` : '') +
      nets.map((n) => `${n.subnet} dev ${n.dev} proto kernel scope link src ${n.ip}\n`).join('') +
      [...m.routes].filter(([net]) => bits(net)).map(([net, via]) => via === 'blackhole' ? `blackhole ${net.replace(/\/32$/, '')}\n` : `${net.replace(/\/32$/, '')} via ${via} dev ${nets.find((n) => inSubnet(via, n.subnet))!.dev}\n`).join(''));
  }

  private runTraceroute(here: string, args: string[], res: (o: string, c?: number) => RunResult) {
    const max = Math.min(Number(args[args.indexOf('-m') + 1]) || 30, 30);
    const host = args.filter((x, i) => !x.startsWith('-') && !/^-[mwqN]$/.test(args[i - 1] ?? ''))[0];
    if (!host) return res('usage: traceroute [-n] [-m hops] host\n', 2);
    const r = this.reach(here, host, null);
    if (!r.ok && r.reason === 'unknown-host') return res(`${host}: Name or service not known\n`, 2);
    const ip = r.ip ?? host;
    const trip = this.roundTrip(here, ip, 'udp', 33434);
    // A router's "time exceeded" needs a way back too.
    const hops: (string | null)[] = trip.hops.filter((h) => h.ip !== ip).map((h) => (this.travel(h.id, { src: h.ip, dst: trip.src, proto: 'icmp', state: 'ESTABLISHED' }, new Map()).ok ? h.ip : null));
    if (trip.ok) hops.push(ip);
    const line = (n: number) => ` ${n}  ${hops[n - 1] ? `${hops[n - 1]}  0.0${3 + n} ms  0.0${2 + n} ms  0.0${2 + n} ms` : '* * *'}\n`;
    const count = trip.ok ? hops.length : max;
    return res(`traceroute to ${host} (${ip}), ${max} hops max, 60 byte packets\n` + Array.from({ length: count }, (_, i) => line(i + 1)).join(''));
  }

  /** Captures the requests of machines that keep calling this one (`chatter` in the level). */
  private runTcpdump(here: string, line: string, res: (o: string, c?: number) => RunResult) {
    const count = Number(line.match(/-c\s*(\d+)/)?.[1] ?? 10);
    const caller = [...this.machines.values()].find((m) => m.def.chatter?.to === here || (m.def.id === here && m.def.chatter));
    const head = `tcpdump: verbose output suppressed, use -v[v]... for full protocol decode\nlistening on eth0, link-type EN10MB (Ethernet), snapshot length 262144 bytes\n`;
    const other = caller && (caller.def.id === here ? caller.def.chatter!.to : here);
    const src = caller && this.ipOn(caller.def.id, other!);
    const port = line.match(/\bport\s+(\d+)/)?.[1];
    const host = line.match(/\bhost\s+(\S+)/)?.[1];
    if (!caller || !src || (port && port !== '80' && !/not\s+(tcp\s+)?port/.test(line)) || (host && ![src, this.ipOn(other!, caller.def.id)].includes(host)) || /\b(icmp|udp|arp)\b/.test(line))
      return res(`${head}^C\n0 packets captured\n(The simulator only has the traffic of machines that keep calling this one.)\n`);
    const me = this.ipOn(other!, caller.def.id);
    const open = this.roundTrip(caller.def.id, me, 'tcp', 80).ok;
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
    const seen = all.filter(([from, to]) => (!/\bsrc\b/.test(line) || !host || from.startsWith(`${host}.`)) && (!/\bdst\b/.test(line) || !host || to.startsWith(`${host}.`)));
    const ascii = /\s-\w*A/.test(line);
    let out = head;
    for (let i = 0; i < Math.min(count, 50); i++) {
      const [from, to, info, body] = seen[i % seen.length];
      out += `12:00:${String(Math.floor(i / seen.length) * 2).padStart(2, '0')}.10${i % 10}000 IP ${from} > ${to}: ${info}\n${ascii ? `E..<..@.@....${body ?? ''}\n` : ''}`;
    }
    return res(`${out}${count} packets captured\n`);
  }

  /** Shortcuts from ~/.ssh/config: `ssh wiki` can stand for a longer command. */
  private sshAlias(here: string, line: string): string {
    const p = parseCommand(line);
    const name = p?.host;
    let block: Record<string, string> | null = null;
    for (const l of (this.machines.get(here)!.files.get('/home/dev/.ssh/config') ?? '').split('\n')) {
      const [key, ...v] = l.trim().split(/\s+/);
      if (/^host$/i.test(key)) block = v.includes(name ?? '') ? {} : null;
      else if (block && key) block[key.toLowerCase()] = v.join(' ');
      if (block && Object.keys(block).length) this.alias = block;
    }
    const a = this.alias;
    this.alias = null;
    if (!a || !name) return line;
    const extra = `${a.proxyjump && !/\s-J/.test(line) ? `-J ${a.proxyjump} ` : ''}${a.port ? `-p ${a.port} ` : ''}${a.identityfile && !/\s-i\s/.test(line) ? `-i ${a.identityfile.replace('~', '/home/dev')} ` : ''}`;
    return line.replace(/^ssh\s+/, `ssh ${extra}`).replace(new RegExp(`(\\s|@)${name}(?=\\s|$)`), `$1${a.hostname ?? name}`);
  }
  private alias: Record<string, string> | null = null;

  /** Why the server doesn't accept the key, in ssh's words (null: it does). */
  private keyProblem(from: string, to: string, line: string): string | null {
    const file = line.match(/\s-i\s*(\S+)/)?.[1] ?? '/home/dev/.ssh/id_ed25519';
    const m = this.machines.get(from)!;
    const denied = 'dev@' + to + ': Permission denied (publickey).\n';
    const mode = m.modes.get(file) ?? '600';
    if (/[1-7]\d?$/.test(mode.slice(-2)) && mode.slice(-2) !== '00') return `@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@\n@         WARNING: UNPROTECTED PRIVATE KEY FILE!          @\n@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@\nPermissions 0${mode} for '${file}' are too open.\nIt is required that your private key files are NOT accessible by others.\nThis private key will be ignored.\n${denied}`;
    const text = m.files.get(file);
    if (!text) return denied;
    return (this.machines.get(to)!.files.get('/home/dev/.ssh/authorized_keys') ?? '').includes(keyBlob(secretIn(text))) ? null : denied;
  }

  /** With `StrictHostKeyChecking yes`, ssh only talks to machines whose key is in known_hosts. */
  private strangerProblem(from: string, to: string, name: string): string | null {
    const mine = this.machines.get(from)!.files;
    // The first setting that fits the name wins.
    let fits = true;
    let strict = '';
    for (const l of (mine.get('/home/dev/.ssh/config') ?? '').split('\n')) {
      const [key = '', ...v] = l.trim().split(/\s+/);
      if (/^host$/i.test(key)) fits = v.includes('*') || v.includes(name);
      else if (fits && /^stricthostkeychecking$/i.test(key)) strict ||= v[0];
    }
    if (strict !== 'yes') return null;
    const known = (mine.get(KNOWN_HOSTS) ?? '').split('\n').map((l) => l.split(' ')).filter((l) => l[0].split(',').includes(name));
    const blob = (this.machines.get(to)!.files.get(HOST_KEY) ?? '').split(' ')[1] ?? '';
    if (known.some((l) => l[2] === blob)) return null;
    if (!known.length) return `No ED25519 host key is known for ${name} and you have requested strict checking.\nHost key verification failed.\n`;
    const bar = '@'.repeat(59);
    return `${bar}\n@    WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED!     @\n${bar}\nIT IS POSSIBLE THAT SOMEONE IS DOING SOMETHING NASTY!\nSomeone could be eavesdropping on you right now (man-in-the-middle attack)!\nIt is also possible that a host key has just been changed.\nThe fingerprint for the ED25519 key sent by the remote host is\nSHA256:${createHash('sha256').update(blob).digest('base64').slice(0, 43)}.\nHost key verification failed.\n`;
  }

  /** `… | ssh host 'cat >> file'`: the text goes to a program on the other machine. */
  private pipeSsh(tabId: string, here: string, stage: string, input: string): { output: string; exitCode: number } {
    const line = this.sshAlias(here, stage);
    const p = parseCommand(line);
    const r = p && this.reach(here, p.host, p.port!);
    if (!r?.ok) return this.run(tabId, stage);
    const locked = this.strangerProblem(here, r.target, p!.host) ?? this.keyProblem(here, r.target, line);
    if (locked) return { output: locked, exitCode: 255 };
    const remote = parsePipeline((line.match(/(['"])(.*)\1\s*$/)?.[2] ?? 'cat').trim());
    const files = this.machines.get(r.target)!.files;
    let out = { output: input, exitCode: 0 };
    for (const s of remote.stages) out = s === 'cat' ? out : textTool(s, out.output, files);
    if (!remote.file) return out;
    files.set(remote.file, (remote.append ? files.get(remote.file) ?? '' : '') + out.output);
    return { output: '', exitCode: out.exitCode };
  }

  private runScp(here: string, args: string[], res: (o: string, c?: number) => RunResult): RunResult {
    const jump = args.indexOf('-J');
    const via = jump < 0 ? '' : `-J ${args.splice(jump, 2)[1]} `;
    const [from, to] = args.filter((a) => !a.startsWith('-'));
    const far = [from, to].map((x) => x?.match(/^(?:\S+@)?([^:/]+):(.*)$/));
    if (!to || far.filter(Boolean).length !== 1) return res('usage: scp host:/path/file /tmp/   or   scp /tmp/file host:/tmp/\n', 1);
    const [, name, path] = (far[0] ?? far[1])!;
    const line = this.sshAlias(here, `ssh ${via}${name}`);
    const j = line.match(/\s-J\s*(\S+)/)?.[1];
    const first = j ? this.reach(here, j, 22) : null;
    const host = line.trim().split(/\s+/).pop()!;
    const r = first ? (first.ok ? this.reach(first.target, host, 22) : first) : this.reach(here, host, 22);
    if (!r.ok) return res(`ssh: ${r.reason === 'unknown-host' ? `Could not resolve hostname ${host}: Name or service not known` : `connect to host ${host} port 22: Connection ${r.reason === 'refused' ? 'refused' : 'timed out'}`}\nscp: Connection closed\n`, 255);
    const locked = (first ? null : this.strangerProblem(here, r.target, host)) ?? this.keyProblem(here, r.target, line);
    if (locked) return res(`${locked}scp: Connection closed\n`, 255);
    const [mine, theirs] = [this.machines.get(here)!.files, this.machines.get(r.target)!.files];
    const [source, target, a, b] = far[0] ? [theirs, mine, path, to] : [mine, theirs, from, path];
    const text = source.get(a);
    if (text === undefined) return res(`scp: ${a}: No such file or directory\n`, 1);
    const file = a.split('/').pop()!;
    target.set(!b || b === '.' ? `/home/dev/${file}` : b.endsWith('/') || b === '/tmp' ? `${b.replace(/\/$/, '')}/${file}` : b, text);
    return res(`${file.padEnd(40)} 100% ${String(text.length).padStart(5)}   1.0MB/s   00:00\n`);
  }

  /** The one command that this key may run: command="…" in authorized_keys. */
  private forced(from: string, to: string, line: string): string | undefined {
    const key = this.machines.get(from)!.files.get(line.match(/\s-i\s*(\S+)/)?.[1] ?? '/home/dev/.ssh/id_ed25519') ?? '';
    const entry = (this.machines.get(to)!.files.get('/home/dev/.ssh/authorized_keys') ?? '').split('\n').find((l) => l.includes(keyBlob(secretIn(key))));
    return entry?.match(/command="([^"]+)"/)?.[1];
  }
  private runSsh(tab: Tab, here: string, line: string): RunResult {
    line = this.sshAlias(here, line);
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
    const locked = this.strangerProblem(here, r.target, p.host) ?? this.keyProblem(here, r.target, line);
    if (locked) return fail(locked);
    const user = userPart ?? tab.hops[tab.hops.length - 1].user;
    const conn = this.open(here, r.target, r.ip, p.port!, 'ssh', r.src);
    const remote = line.match(new RegExp(`^ssh\\s+(?:-[pi]\\s*\\S+\\s+)*(?:\\S+@)?${p.host.replace(/\./g, '\\.')}\\s+(.+)$`))?.[1];
    const forced = this.forced(here, r.target, line);
    if (forced || (remote && !remote.startsWith('-'))) {
      tab.hops.push({ machine: r.target, user, conn });
      const done = this.run(tab.id, forced ?? remote!.replace(/^(['"])(.*)\1$/, '$2'));
      tab.hops = tab.hops.slice(0, tab.hops.findIndex((h) => h.conn === conn));
      this.close(conn);
      return { machine: here, output: done.output, exitCode: done.exitCode, log: true };
    }
    const tunnel = line.match(/\s-\w*L\s*(\d+):([^:\s]+):(\d+)/);
    if (tunnel) this.machines.get(here)!.tunnels.set(Number(tunnel[1]), { via: r.target, host: tunnel[2], port: Number(tunnel[3]), conn });
    const back = line.match(/\s-\w*R\s*(\d+):([^:\s]+):(\d+)/);
    if (back) this.machines.get(r.target)!.tunnels.set(Number(back[1]), { via: here, host: back[2], port: Number(back[3]), conn });
    const socks = line.match(/\s-\w*D\s*(?:localhost:|127\.0\.0\.1:)?(\d+)/);
    if (socks) this.machines.get(here)!.tunnels.set(Number(socks[1]), { via: r.target, host: '', port: 0, conn, socks: true });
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
    const port = Number(line.match(/^ssh\s+(?:-\S+\s+(?!-)\S+\s+)*-p\s*(\d+)/)?.[1] ?? 22);
    const words = line.replace(/\s-J\s*\S+/, '').replace(/^(ssh)\s+-p\s*\d+/, '$1').split(/\s+/).slice(1);
    const host = words[0]?.split('@').pop();
    if (!host) return fail('usage: ssh -J bastion[:port] host [command]\n');
    const first = this.reach(here, via, viaPort);
    if (!first.ok) return fail(`ssh: connect to host ${via} port ${viaPort}: ${first.reason === 'timeout' ? 'Connection timed out' : 'Connection refused'}\nkex_exchange_identification: Connection closed by remote host\n`);
    const second = this.reach(first.target, host, port);
    if (!second.ok) return fail(`channel 0: open failed: connect failed: ${second.reason === 'unknown-host' ? 'Name or service not known' : 'Connection refused'}\n`);
    const cmd = words.slice(1).join(' ');
    const conn = this.open(here, first.target, first.ip, viaPort, 'ssh');
    tab.hops.push({ machine: second.target, user: tab.hops[tab.hops.length - 1].user, conn });
    if (cmd) {
      const done = this.run(tab.id, cmd.replace(/^(['"])(.*)\1$/, '$2'));
      tab.hops = tab.hops.slice(0, tab.hops.findIndex((h) => h.conn === conn));
      this.close(conn);
      return { machine: here, output: done.output, exitCode: done.exitCode, log: true };
    }
    return { machine: here, output: `Welcome to ${second.target} (Debian GNU/Linux)\n`, exitCode: 0, log: true };
  }

  /** haproxy: next backend in turn whose web server is up. */
  private turn = 0;
  private backend(proxy: string): string | null {
    const conf = this.machines.get(proxy)!.loaded.get('/etc/haproxy/haproxy.cfg') ?? '';
    const all = conf.split('\n').filter((l) => /^\s*server\s/.test(l) && !/\bdisabled\b/.test(l)).map((l) => ({ id: l.trim().split(/\s+/)[1], spare: /\bbackup\b/.test(l), weight: Number(l.match(/\bweight\s+(\d+)/)?.[1] ?? 1) }))
      .filter((b) => this.machines.has(b.id) && this.reach(proxy, b.id, 80).ok);
    const first = all.filter((b) => !b.spare);
    const up = (first.length ? first : all.slice(0, 1)).flatMap((b) => Array<string>(b.weight).fill(b.id));
    if (/^\s*balance\s+source/m.test(conf)) return up[0] ?? null; // always the same one for the same visitor
    return up.length ? up[this.turn++ % up.length] : null;
  }

  private runCurl(here: string, line: string, tool: string): RunResult {
    // curl counts through [1-5] in an address.
    line = line.replace(/(^|\s)(['"])(https?:\/\/[^\s'"&]+)\2/g, '$1$3'); // quotes around an address change nothing here
    const range = line.match(/\[(\d+)-(\d+)\]/);
    if (range) line = line.replace(/\S*\[\d+-\d+\]\S*/, (u) => Array.from({ length: Math.min(Number(range[2]) - Number(range[1]) + 1, 50) }, (_, i) => u.replace(range[0], String(Number(range[1]) + i))).join(' '));
    const socks = line.match(/--socks5(-hostname|h)?\s+(?:localhost|127\.0\.0\.1):(\d+)/);
    if (socks) {
      const via = this.machines.get(here)!.tunnels.get(Number(socks[2]));
      const plain = line.replace(socks[0], '');
      const host = parseCommand(plain)?.host ?? '';
      if (!via?.socks) return { machine: here, output: `curl: (7) Failed to connect to localhost port ${socks[2]}: Connection refused\n`, exitCode: 7, log: true };
      if (!socks[1] && !isIp(host) && !this.reach(here, host, null).ok) return { machine: here, output: `curl: (97) Failed to resolve "${host}" for SOCKS5 connect.\n`, exitCode: 97, log: true };
      return { ...this.runCurl(via.via, plain, tool), machine: here, log: true };
    }
    // -6: use the name's IPv6 address.
    if (/\s-6(\s|$)/.test(line)) {
      const name = parseCommand(line.replace(/\s-6(?=\s|$)/, ''))?.host ?? '';
      const six = name.includes(':') ? name : this.record6(name);
      const plain = line.replace(/\s-6(?=\s|$)/, '');
      if (!six) return { machine: here, output: `curl: (6) Could not resolve host: ${name}\n`, exitCode: 6, log: true };
      return this.runCurl(here, name.includes(':') ? plain : `${plain.replace(`//${name}`, `//[${six}]`)} -H 'Host: ${name}'`, tool);
    }
    // --resolve name:port:address: another address for a name, for this one request.
    const fixed = line.match(/\s--resolve\s+([^:\s]+):(\d+):([\d.]+)/);
    if (fixed) return this.runCurl(here, `${line.replace(fixed[0], '').replace(`//${fixed[1]}`, `//${fixed[3]}`)} -H 'Host: ${fixed[1]}'`, tool);
    // Several URLs: one request each, like the real curl.
    const parts = line.match(/(?:"[^"]*"|'[^']*'|[^\s"'])+/g) ?? []; // a quoted header stays in one piece
    const urls = parts.filter((w) => /^https?:\/\//.test(w));
    if (urls.length > 1) {
      const rest = parts.filter((w) => !urls.includes(w)).join(' ');
      const all = urls.map((u) => this.runCurl(here, `${rest} ${u}`, tool));
      // -v tells whether curl kept the line open for the next one.
      const to = parseCommand(`curl ${urls[0]}`)?.host ?? '';
      const target = this.reach(here, to, 80);
      const conf = target.ok ? this.siteConf(target.target) : null;
      const talk = /\s-\w*v/.test(line) && conf;
      return { ...all[all.length - 1], output: all.map((r, i) => (talk ? (i && !hangsUp(conf) ? `* Re-using existing connection #0 with host ${to}\n` : `* Connected to ${to} port 80 (#${i})\n`) : '') + r.output + (talk ? (hangsUp(conf) ? `* Closing connection ${i}\n` : `* Connection #0 to host ${to} left intact\n`) : '')).join('') };
    }
    const p = parseCommand(line);
    if (p && (p.host === 'localhost' || p.host === '127.0.0.1')) {
      const t = this.machines.get(here)!.tunnels.get(p.port!);
      const r = t && !t.socks && this.reach(t.via, t.host, t.port);
      if (r && r.ok) return { machine: here, output: this.page(r.target, t!.port), exitCode: 0, log: true };
    }
    if (!p) return { machine: here, output: `${tool}: try '${tool} http://web-01/'\n`, exitCode: 2, log: false };
    // A name with several addresses: take turns, and go on to the next if one doesn't work.
    const all = this.hostsFile(here, p.host) ? [] : this.addresses(p.host);
    const start = all.length > 1 ? this.turn++ : 0;
    const tries = all.length > 1 ? all.map((_, i) => this.reach(here, all[(start + i) % all.length], p.port!)) : [this.reach(here, p.host, p.port!)];
    const r = tries.find((x) => x.ok) ?? tries[tries.length - 1];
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
          return out(`curl: (28) Failed to connect to ${p.host} port ${p.port} after ${Number(line.match(/\s(?:-\w*m|--max-time|--connect-timeout)[\s=]*(\d+)/)?.[1] ?? 5) * 1000 + 1} ms: Timeout was reached\n`, 28);
        case 'refused':
          return out(`curl: (7) Failed to connect to ${p.host} port ${p.port} after ${t} ms: Connection refused\n`, 7);
      }
    }
    const at = r.served ?? { id: r.target, port: p.port! };
    const svc = this.machines.get(at.id)!.services.filter((s) => s.port === at.port).sort((a, b) => Number(b.running) - Number(a.running))[0];
    if (this.machines.get(at.id)!.def.site && svc.name === 'nginx' && tool === 'curl') return out(this.siteAnswer(line, at.id, here), 0);
    if (svc.name === 'nginx' && tool === 'curl' && this.siteConf(at.id)) return this.confCurl(here, line, at, r.src ?? '127.0.0.1');
    const guarded = svc.name === 'nginx' && tool === 'curl' ? this.guardAnswer(at.id, line) : null;
    if (guarded) return out(this.answer(line, guarded, at.id, here), 0);
    const proxied = this.machines.get(at.id)!.def.proxy && svc.name === 'nginx' ? this.proxyAnswer(at.id, httpRequest(line).path) : null;
    if (proxied) return out(this.answer(line, proxied, at.id, here), 0);
    const name = this.record(p.host) ? p.host : null;
    const flag = (f: string) => new RegExp(`\\s-[a-zA-Z]*${f}`).test(line.replace(/\s--\S+/g, ''));
    if (svc.name === 'haproxy') {
      const b = this.backend(r.target);
      if (b && tool === 'curl' && this.siteConf(b)) return this.confCurl(here, line, { id: b, port: 80 }, this.ipOn(r.target, b) ?? '127.0.0.1');
      return b ? out(tool === 'curl' ? this.answer(line, { status: 200, body: this.page(b, 80) }, b, r.target) : this.page(b, 80), 0) : out('<html><body><h1>503 Service Unavailable</h1>\nNo server is available to handle this request.\n</body></html>\n', 0);
    }
    if (p.port === 443) {
      const trusted = /--cacert\s+\/etc\/netgame\/ca\.crt/.test(line);
      const cert = certIn(this.machines.get(at.id)!.loaded.get('/etc/nginx/tls/site.crt') ?? '');
      if (!flag('k')) {
        if (trusted && cert?.expired) return out('curl: (60) SSL certificate problem: certificate has expired\nMore details here: https://curl.se/docs/sslcerts.html\n', 60);
        if (!trusted) return out('curl: (60) SSL certificate problem: unable to get local issuer certificate\nMore details here: https://curl.se/docs/sslcerts.html\n', 60);
        if (name !== 'shop.lab' && p.host !== 'shop.lab') return out(`curl: (60) SSL: no alternative certificate subject name matches target host name '${p.host}'\n`, 60);
      }
      const tls = '* SSL connection using TLSv1.3 / TLS_AES_256_GCM_SHA384\n* Server certificate:\n*  subject: CN=shop.lab\n*  start date: Jan  1 00:00:00 2026 GMT\n*  expire date: Jan  1 00:00:00 2036 GMT\n*  issuer: CN=netgame lab CA\n';
      return out((flag('v') ? tls : '') + this.page(r.target, 443), 0);
    }
    if (svc.name === 'nginx' && this.machines.get(r.target)!.services.some((s) => s.port === 443)) {
      const head = `HTTP/1.1 301 Moved Permanently\nServer: nginx\nLocation: https://${p.host}/\n\n`;
      if (/\s-\w*L/.test(line)) return this.runCurl(here, line.replace('http://', 'https://'), tool);
      return out(flag('I') ? head : '<html><head><title>301 Moved Permanently</title></head></html>\n', 0);
    }
    if (!['nginx', 'apache2', 'httpd', 'node'].includes(svc.name))
      return out(`curl: (52) Empty reply from server\n`, 52); // connected, but it doesn't speak HTTP
    const body = tool === 'wget' ? '' : this.answer(line, { status: 200, body: this.page(at.id, at.port) }, at.id, here);
    if (tool === 'wget') return out(`Connecting to ${p.host} (${r.ip}):${p.port}... connected.\nHTTP request sent, awaiting response... 200 OK\nSaving to: 'index.html'\n`, 0);
    return out(body, 0);
  }

  /** curl against a machine with its own site.conf. */
  private confCurl(here: string, line: string, at: { id: string; port: number }, src: string, turn = 0): RunResult {
    const o = curlOptions(words(line));
    const mine = this.machines.get(here)!.files;
    const url = new URL(o.url);
    const out = (output: string, exitCode = 0): RunResult => ({ machine: here, output, exitCode, log: true });
    const jar = (text: string) => [...text.matchAll(/^(?:#HttpOnly_)?\S+\t\S+\t\S+\t\S+\t\S+\t(\S+)\t(\S*)$/gm)].map((m) => `${m[1]}=${m[2]}`).join('; ');
    const headers = { ...o.headers };
    if (headers.cookie && !headers.cookie.includes('=')) headers.cookie = jar(mine.get(headers.cookie) ?? '');
    if (headers['if-none-match']?.startsWith('@')) headers['if-none-match'] = (mine.get(headers['if-none-match'].slice(1)) ?? '').trim();
    if (o.resume) headers.range = `bytes=${(mine.get(o.out) ?? '').length}-`;
    const host = headers.host ?? url.hostname;
    const setup = this.siteConf(at.id)!;
    const certPath = url.protocol === 'https:' ? certFile(setup, url.hostname) : undefined;
    if (certPath && !o.insecure) {
      const cert = certIn(this.machines.get(at.id)!.loaded.get(certPath) ?? '');
      const trusted = certIn(mine.get(o.cacert) ?? '');
      const bad = (why: string) => out(`curl: (60) ${why}\nMore details here: https://curl.se/docs/sslcerts.html\n`, 60);
      if (cert?.self ? JSON.stringify(cert) !== JSON.stringify(trusted) : cert?.by ? !signedUp(certsIn(this.machines.get(at.id)!.loaded.get(certPath) ?? ''), trusted ? [trusted] : []) : o.cacert !== '/etc/netgame/ca.crt') return bad(`SSL certificate problem: ${cert?.self ? 'self-signed certificate' : 'unable to get local issuer certificate'}`);
      if (cert?.expired) return bad('SSL certificate problem: certificate has expired');
      if (!(cert?.names ?? ['shop.lab']).some((n) => covers(n, url.hostname))) return bad(`SSL: no alternative certificate subject name matches target host name '${url.hostname}'`);
    }
    const tls = tlsVersions(setup).filter((v) => v <= `TLSv${o.tlsMax}`).sort().pop();
    if (certPath && !tls) return out('curl: (35) OpenSSL/3.0: error:0A00042E:SSL routines::tlsv1 alert protocol version\n', 35);
    const seen = this.roundTrip(here, this.ipOn(at.id, here), 'tcp', at.port);
    // A server that wants to see the visitor's certificate, too.
    const wanted = certPath ? badgeFile(setup, url.hostname) : undefined;
    const badge = certIn(mine.get(o.cert) ?? '');
    if (o.cert && !badge) return out(`curl: (58) could not load PEM client certificate from ${o.cert}, no such file\n`, 58);
    if (wanted) {
      const known = [...(this.machines.get(at.id)!.loaded.get(wanted) ?? '').matchAll(/-----BEGIN CERTIFICATE-----\n\S+/g)].map((m) => certIn(m[0]));
      const page = (why: string) => out(`<html>\n<head><title>400 ${why}</title></head>\n<body>\n<center><h1>400 Bad Request</h1></center>\n<center>${why}</center>\n<hr><center>nginx</center>\n</body>\n</html>\n`);
      if (!badge) return page('No required SSL certificate was sent');
      if (!known.some((k) => k?.key === badge.key || (badge.by && k?.key === badge.by))) return page('The SSL certificate error');
    }
    const a = this.confAnswer(at, { size: o.data?.startsWith('@') ? (mine.get(o.data.slice(1)) ?? '').length : o.data?.length ?? 0, badge: badge?.subject.replace(/ = /g, '='), host, path: url.pathname, query: o.url.split('#')[0].split('?').slice(1).join('?'), method: o.method, headers, client: here === at.id ? '127.0.0.1' : seen.ok && !src.includes(':') ? seen.seen : src, port: at.port, hostname: at.id });
    const get = (k: string) => a.headers.find(([n]) => n.toLowerCase() === k)?.[1];
    const REASONS: Record<number, string> = { 200: 'OK', 201: 'Created', 202: 'Accepted', 303: 'See Other', 412: 'Precondition Failed', 413: 'Request Entity Too Large', 421: 'Misdirected Request', 204: 'No Content', 206: 'Partial Content', 301: 'Moved Permanently', 302: 'Moved Temporarily', 304: 'Not Modified', 400: 'Bad Request', 401: 'Unauthorized', 403: 'Forbidden', 404: 'Not Found', 405: 'Not Allowed', 409: 'Conflict', 410: 'Gone', 415: 'Unsupported Media Type', 416: 'Requested Range Not Satisfiable', 429: 'Too Many Requests', 500: 'Internal Server Error', 502: 'Bad Gateway', 503: 'Service Temporarily Unavailable', 504: 'Gateway Time-out' };
    const head = `HTTP/1.1 ${a.status} ${REASONS[a.status] ?? ''}\nServer: nginx\n${a.status === 304 ? '' : `Content-Length: ${a.body.length}\n`}${a.headers.map(([k, v]) => `${k}: ${v}\n`).join('')}\n`;
    const cookie = a.headers.filter(([k]) => k.toLowerCase() === 'set-cookie').map(([, v]) => v);
    if (o.jar && cookie.length) mine.set(o.jar, `# Netscape HTTP Cookie File\n\n${cookie.map((c) => { const [k, v] = c.split(';')[0].split('='); return `${/httponly/i.test(c) ? '#HttpOnly_' : ''}${url.hostname}\tFALSE\t/\tFALSE\t0\t${k}\t${v}\n`; }).join('')}`);
    if (o.saveTag) mine.set(o.saveTag, `${get('etag') ?? ''}\n`);
    let text = o.verbose ? `${certPath ? `* SSL connection using ${tls} / ${tls === 'TLSv1.3' ? 'TLS_AES_256_GCM_SHA384' : 'ECDHE-RSA-AES256-GCM-SHA384'}\n` : ''}> ${o.method} ${url.pathname}${url.search} HTTP/1.1\n> Host: ${host}\n${Object.entries(headers).filter(([k]) => k !== 'host').map(([k, v]) => `> ${k}: ${v}\n`).join('')}>\n${head.trimEnd().split('\n').map((l) => `< ${l}\n`).join('')}<\n` : '';
    if (o.show || o.head) text += head;
    const location = get('location');
    if (o.follow && location) {
      if (turn >= o.maxRedirs) return out(`${text}curl: (47) Maximum (${o.maxRedirs}) redirects followed\n`, 47);
      const next = new URL(location);
      const r = this.reach(here, next.hostname, Number(next.port || (next.protocol === 'https:' ? 443 : 80)));
      if (!r.ok) return out(`${text}curl: (7) Failed to connect to ${next.host}\n`, 7);
      // After a 301, 302 or 303, curl asks with GET and leaves the content behind. 307 and 308 repeat the request as it was.
      if (a.status <= 303) line = line.replace(/\s(-d|--data\S*|--json)\s*('[^']*'|"[^"]*"|\S+)/g, '');
      const more = this.confCurl(here, line.replace(/(["']?)https?:\/\/[^\s"']+\1/, location), r.served ?? { id: r.target, port: Number(next.port || (next.protocol === 'https:' ? 443 : 80)) }, r.src ?? src, turn + 1);
      return { ...more, output: text + more.output };
    }
    if (o.fail && a.status >= 400) return out(`${text}curl: (22) The requested URL returned error: ${a.status}\n`, 22);
    if (o.out && o.out !== '/dev/null') mine.set(o.out, (o.resume && a.status === 206 ? mine.get(o.out) ?? '' : '') + a.body);
    if (!o.out && o.method !== 'HEAD') text += a.body;
    text += o.format.replace(/%\{(http_code|response_code)\}/g, String(a.status)).replace(/%\{num_redirects\}/g, String(turn)).replace(/%\{size_download\}/g, String(a.body.length)).replace(/%\{redirect_url\}/g, location ?? '').replace(/%\{time_(namelookup|connect|starttransfer|total)\}/g, (_, t: string) => ({ namelookup: 0.0008, connect: 0.0013 } as Record<string, number>)[t]?.toFixed(6) ?? ((a.wait ?? 0) + (t === 'total' ? 0.0031 : 0.003)).toFixed(6)).replace(/\\n/g, '\n');
    return out(text);
  }

  /** nginx's answer from its site.conf; proxy_pass asks the next machine in the same way. */
  private confAnswer(at: { id: string; port: number }, req: Req): Ans {
    const m = this.machines.get(at.id)!;
    const conf = this.siteConf(at.id);
    const a: Ans = !conf ? { status: 200, headers: [['Content-Type', 'text/html']], body: this.page(at.id, at.port) } : serve(conf, m.files, { ...req, port: at.port, hostname: at.id }, (address, r) => {
      const [host, port = '80'] = address.split(':');
      const to = this.reach(at.id, host, Number(port));
      if (to.ok) return this.confAnswer(to.served ?? { id: to.target, port: Number(port) }, { ...r, client: to.seen ?? to.src ?? '127.0.0.1' });
      const why = to.reason === 'refused' ? 'connect() failed (111: Connection refused)' : 'upstream timed out (110: Connection timed out)';
      m.files.set('/var/log/nginx/error.log', `${m.files.get('/var/log/nginx/error.log') ?? ''}2026/01/01 12:00:00 [error] 20#20: *1 ${why} while connecting to upstream, client: ${r.client}, request: "${r.method} ${r.path} HTTP/1.1", upstream: "http://${address}${r.path}"\n`);
      return { status: to.reason === 'refused' ? 502 : 504, headers: [], body: '' };
    }, m.seen);
    const log = '/var/log/nginx/access.log';
    m.files.set(log, `${m.files.get(log) ?? ''}${req.client} - - [01/Jan/2026:12:00:00 +0000] "${req.method} ${req.path}${req.query ? `?${req.query}` : ''} HTTP/1.1" ${a.status} ${a.body.length} "-" "${req.headers['user-agent'] ?? 'curl/7.88.1'}"\n`);
    return a;
  }

  /** Paths that want a login (401) or allow only a few requests per second (429). */
  private guardAnswer(id: string, line: string): { status: number; body: string; extra?: string } | null {
    const m = this.machines.get(id)!;
    const { path } = httpRequest(line);
    const { login, limit } = m.def;
    if (login && path.startsWith(login.path)) {
      const given = line.match(/\s-\w*u\s*['"]?([^'"\s]+)/)?.[1];
      if (given !== login.user) return { status: 401, body: errorPage(401), extra: 'WWW-Authenticate: Basic realm="staff"\n' };
      return { status: 200, body: '<h1>Staff only: the coffee code is 4711</h1>\n' };
    }
    if (limit && path.startsWith(limit)) {
      const now = Date.now();
      m.hits = [...m.hits.filter((t) => now - t < 1000), now];
      if (m.hits.length > 3) return { status: 429, body: errorPage(429) };
      return { status: 200, body: '{"price": 42}\n' };
    }
    return null;
  }

  /** Programs that read what a pipe gives them. */
  private pipeTool(here: string, stage: string, input: string | null): { output: string; exitCode: number } {
    const files = this.machines.get(here)!.files;
    if (stage.startsWith('nc')) {
      const p = parseCommand(stage);
      const r = p && this.reach(here, p.host, p.port!);
      // A web request typed by hand.
      const ask = input?.match(/^(GET|HEAD|POST) (\S+) HTTP\/1\.[01]\r?\n/);
      if (ask && p && r?.ok && this.machines.get(r.target)!.services.some((s) => s.name === 'nginx' && s.port === p.port)) {
        const headers = input!.split(/\r?\n/).slice(1).filter((l) => /^[\w-]+:/.test(l));
        if (!headers.some((h) => /^host:/i.test(h)) && /HTTP\/1\.1/.test(ask[0])) return { output: `HTTP/1.1 400 Bad Request\nServer: nginx\nConnection: close\n\n${errorPage(400)}`, exitCode: 0 };
        const a = this.runCurl(here, `curl -i -X ${ask[1]} ${headers.map((h) => `-H '${h}'`).join(' ')} http://${p.host}:${p.port}${ask[2]}`, 'curl');
        return { output: a.output, exitCode: 0 };
      }
      if (!input || !p || !r || !r.ok || !this.machines.get(r.target)!.services.some((s) => s.name === 'smtpd' && s.port === p.port)) {
        const plain = this.runNc(here, stage, 'nc');
        return { output: plain.output, exitCode: plain.exitCode };
      }
      const box = this.machines.get(r.target)!.files;
      let out = `220 ${r.target} ESMTP ready\n`;
      let data: string[] | null = null;
      for (const l of input.replace(/\r/g, '').replace(/\n$/, '').split('\n')) {
        if (data) {
          if (l === '.') {
            box.set('/var/mail/inbox', `${box.get('/var/mail/inbox') ?? ''}${data.join('\n')}\n\n`);
            data = null;
            out += '250 2.0.0 Ok: queued\n';
          } else data.push(l);
        } else if (/^(HELO|EHLO)\b/i.test(l)) out += `250 ${r.target}\n`;
        else if (/^(MAIL FROM|RCPT TO):/i.test(l)) out += '250 2.1.0 Ok\n';
        else if (/^DATA$/i.test(l)) { data = []; out += '354 End data with a dot on its own line\n'; }
        else if (/^QUIT$/i.test(l)) { out += '221 2.0.0 Bye\n'; break; }
        else out += '502 5.5.2 Command not recognized\n';
      }
      return { output: out, exitCode: 0 };
    }
    const [, sub] = stage.split(/\s+/);
    if (sub === 'dgst' && /\s-(sign|verify)\b/.test(stage)) {
      const w = words(stage);
      const opt = (o: string) => (w.includes(o) ? w[w.indexOf(o) + 1] : '');
      const text = files.get(w[w.length - 1]);
      const gone = [opt('-sign') || opt('-verify'), opt('-signature'), w[w.length - 1]].find((f) => f && !files.has(f));
      if (gone || text === undefined) return { output: `Can't open "${gone}" for reading, No such file or directory\n`, exitCode: 1 };
      const seal = (pub: string) => createHash('sha256').update(`${pub}${text}`).digest('hex');
      if (opt('-sign')) { files.set(opt('-out'), `signature ${seal(publicKey(keyIn(files.get(opt('-sign')))))}\n`); return { output: '', exitCode: 0 }; }
      const fine = files.get(opt('-signature')) === `signature ${seal(files.get(opt('-verify'))!)}\n`;
      return { output: fine ? 'Verified OK\n' : 'Verification failure\n', exitCode: fine ? 0 : 1 };
    }
    if (sub === 'rand') return { output: `${randomBytes(Number(stage.match(/\s(\d+)\s*$/)?.[1] ?? 16)).toString('hex')}\n`, exitCode: 0 };
    if (sub === 'genpkey') {
      const file = stage.match(/-out\s+(\S+)/)?.[1];
      if (!file) return { output: 'The simulator needs: openssl genpkey -algorithm RSA -out file\n', exitCode: 1 };
      files.set(file, `-----BEGIN PRIVATE KEY-----\n(secret ${createHash('sha256').update(String(Math.random())).digest('hex').slice(0, 12)})\n-----END PRIVATE KEY-----\n`);
      return { output: '', exitCode: 0 };
    }
    if (sub === 'enc') {
      const w = words(stage);
      const opt = (o: string) => (w.includes(o) ? w[w.indexOf(o) + 1] : '');
      const text = files.get(opt('-in'));
      if (text === undefined) return { output: `Can't open "${opt('-in')}" for reading, No such file or directory\n`, exitCode: 1 };
      const lock = createHash('sha256').update(opt('-k')).digest('hex').slice(0, 16);
      if (!w.includes('-d')) { files.set(opt('-out'), `Salted__${Buffer.from(`${lock}${text}`).toString('base64')}`); return { output: '', exitCode: 0 }; }
      const open = Buffer.from(text.replace('Salted__', ''), 'base64').toString();
      if (!open.startsWith(lock)) return { output: 'bad decrypt\n', exitCode: 1 };
      if (opt('-out')) { files.set(opt('-out'), open.slice(16)); return { output: '', exitCode: 0 }; }
      return { output: open.slice(16), exitCode: 0 };
    }
    if (sub === 'dgst') {
      const key = words(stage);
      const at = key.indexOf('-hmac');
      const h = at > 0 ? createHmac('sha256', key[at + 1] ?? '') : createHash('sha256');
      return { output: `SHA2-256(stdin)= ${h.update(input ?? '').digest('hex')}\n`, exitCode: 0 };
    }
    if (sub === 'req') {
      const w = words(stage);
      const opt = (o: string) => (w.includes(o) ? w[w.indexOf(o) + 1] : '');
      const cn = opt('-subj').match(/CN\s*=\s*([^/]+)/)?.[1];
      const id = createHash('sha256').update(String(Math.random())).digest('hex').slice(0, 12);
      const keyText = `-----BEGIN PRIVATE KEY-----\n(secret ${id})\n-----END PRIVATE KEY-----\n`;
      if (!w.includes('-x509') && opt('-keyout') && opt('-out') && cn) {
        const asked = [...opt('-addext').matchAll(/DNS:([^,\s]+)/g)].map((x) => x[1]);
        files.set(opt('-keyout'), keyText);
        files.set(opt('-out'), `-----BEGIN CERTIFICATE REQUEST-----\n${Buffer.from(JSON.stringify({ cn, names: asked, key: id })).toString('base64')}\n-----END CERTIFICATE REQUEST-----\n`);
        return { output: '-----\n', exitCode: 0 };
      }
      if (!w.includes('-x509') || !opt('-keyout') || !opt('-out') || !cn) return { output: 'The simulator only knows: openssl req -x509 -newkey rsa:2048 -nodes -days 365 -subj /CN=name -addext subjectAltName=DNS:name -keyout file -out file\n', exitCode: 1 };
      const day = (d: number) => new Date(Date.now() + d * 86400e3).toUTCString().replace(/^\w+, (\d+) (\w+) (\d+) (\S+) GMT$/, (_, a, b, c, t) => `${b} ${String(Number(a)).padStart(2)} ${t} ${c} GMT`);
      const names = [...opt('-addext').matchAll(/DNS:([^,\s]+)/g)].map((x) => x[1]);
      files.set(opt('-keyout'), keyText);
      files.set(opt('-out'), pem(JSON.stringify({ subject: `CN = ${cn}`, from: day(0), to: day(Number(opt('-days')) || 30), expired: false, self: true, key: id, names: names.length ? names : [cn] })));
      return { output: '-----\n', exitCode: 0 };
    }
    if (sub === 's_client') {
      const sni = stage.match(/-servername\s+(\S+)/)?.[1];
      const [, host, port] = stage.match(/-connect\s+([^:\s]+):(\d+)/) ?? [];
      const r = host ? this.reach(here, host, Number(port)) : null;
      if (!r?.ok) return { output: `connect:errno=${r?.reason === 'refused' ? 111 : 110}\n`, exitCode: 1 };
      const setup = this.siteConf(r.target);
      const text = this.machines.get(r.target)!.loaded.get((setup && certFile(setup, sni ?? host!)) || '/etc/nginx/tls/site.crt');
      const cert = certIn(text ?? '');
      const issuer = cert?.self ? cert.subject : cert?.issuer ?? 'CN = netgame lab CA';
      return cert ? { output: `CONNECTED(00000003)\n---\nCertificate chain\n${certsIn(text ?? '').map((c, i) => ` ${i} s:${c.subject}\n   i:${c.self ? c.subject : c.issuer ?? 'CN = netgame lab CA'}\n`).join('')}---\nServer certificate\n${text}subject=${cert.subject}\nissuer=${issuer}\n---\n`, exitCode: 0 } : { output: 'no peer certificate available\n', exitCode: 1 };
    }
    if (sub === 'verify') {
      const w = words(stage);
      const file = w[w.length - 1];
      const inside = (f?: string) => certsIn(files.get(f ?? '') ?? '');
      const roots = inside(w[w.indexOf('-CAfile') + 1]);
      const helpers = w.includes('-untrusted') ? inside(w[w.indexOf('-untrusted') + 1]) : [];
      const cert = inside(file)[0];
      if (!cert) return { output: `Could not open file or uri for loading certificate file from ${file}\n`, exitCode: 1 };
      if (signedUp([cert, ...helpers], roots)) return { output: `${file}: OK\n`, exitCode: 0 };
      return { output: `${cert.subject}\nerror 20 at 0 depth lookup: unable to get local issuer certificate\nerror ${file}: verification failed\n`, exitCode: 2 };
    }
    if (sub === 'x509') {
      const file = stage.match(/-in\s+(\S+)/)?.[1];
      if (/\s-req\b/.test(stage)) return this.signCert(stage, files);
      const cert = certIn(file ? files.get(file) ?? '' : input ?? '');
      if (!cert) return { output: file && !files.has(file) ? `Can't open "${file}" for reading, No such file or directory\n` : 'Could not read certificate\n', exitCode: 1 };
      const w = (o: string) => stage.includes(` -${o}`);
      const soon = stage.match(/-checkend\s+(\d+)/)?.[1];
      if (soon) return Date.parse(cert.to) < Date.now() + Number(soon) * 1000 ? { output: 'Certificate will expire\n', exitCode: 1 } : { output: 'Certificate will not expire\n', exitCode: 0 };
      if (w('pubkey')) return { output: publicKey(cert.key ?? 'lab'), exitCode: 0 };
      if (w('ext')) return { output: `X509v3 Subject Alternative Name: \n    ${(cert.names ?? ['shop.lab']).map((n) => `DNS:${n}`).join(', ')}\n`, exitCode: 0 };
      return { output: (w('subject') || w('text') ? `subject=${cert.subject}\n` : '') + (w('issuer') || w('text') ? `issuer=${cert.self ? cert.subject : cert.issuer ?? 'CN = netgame lab CA'}\n` : '') + (w('dates') || w('startdate') || w('text') ? `notBefore=${cert.from}\n` : '') + (w('dates') || w('enddate') || w('text') ? `notAfter=${cert.to}\n` : ''), exitCode: 0 };
    }
    if (sub === 'pkey') {
      const file = stage.match(/-in\s+(\S+)/)?.[1] ?? '';
      if (!files.has(file) && file !== '/etc/netgame/shop.key') return { output: `Can't open "${file}" for reading, No such file or directory\n`, exitCode: 1 };
      const to = stage.match(/-out\s+(\S+)/)?.[1];
      if (to) files.set(to, publicKey(keyIn(files.get(file))));
      return { output: to ? '' : publicKey(keyIn(files.get(file))), exitCode: 0 };
    }
    return { output: 'The simulator only knows openssl s_client and openssl x509\n', exitCode: 1 };
  }

  /** openssl x509 -req: an authority signs a request. */
  private signCert(stage: string, files: Map<string, string>): { output: string; exitCode: number } {
    const w = words(stage);
    const opt = (o: string) => (w.includes(o) ? w[w.indexOf(o) + 1] : '');
    const inside = files.get(opt('-in'))?.match(/REQUEST-----\n(\S+)/)?.[1];
    const ca = certIn(files.get(opt('-CA')) ?? '');
    if (!inside || !ca || !files.has(opt('-CAkey')) || !opt('-out')) return { output: `Could not open ${!inside ? opt('-in') || 'the request (-in)' : !ca ? opt('-CA') || 'the authority (-CA)' : opt('-CAkey') || 'its key (-CAkey)'}\n`, exitCode: 1 };
    if (keyIn(files.get(opt('-CAkey'))) !== ca.key) return { output: 'CA certificate and CA private key do not match\n', exitCode: 1 };
    const ask = JSON.parse(Buffer.from(inside, 'base64').toString()) as { cn: string; names: string[]; key: string };
    const day = (d: number) => new Date(Date.now() + d * 86400e3).toUTCString().replace(/^\w+, (\d+) (\w+) (\d+) (\S+) GMT$/, (_, a, b, c, t) => `${b} ${String(Number(a)).padStart(2)} ${t} ${c} GMT`);
    files.set(opt('-out'), pem(JSON.stringify({ subject: `CN = ${ask.cn}`, issuer: ca.subject, by: ca.key, from: day(0), to: day(Number(opt('-days')) || 30), expired: false, key: ask.key, names: ask.names.length && opt('-copy_extensions') ? ask.names : [ask.cn] })));
    return { output: `Certificate request self-signature ok\nsubject=CN = ${ask.cn}\n`, exitCode: 0 };
  }

  /** nginx passing a path on to another server: 502 when that refuses, 504 when it stays silent. */
  private proxyAnswer(proxy: string, path: string): { status: number; body: string } | null {
    const m = this.machines.get(proxy)!;
    const rule = m.def.proxy!.find((x) => path.startsWith(x.path));
    if (!rule) return null;
    const r = this.reach(proxy, rule.to, rule.port);
    if (r.ok) return { status: 200, body: this.page(r.target, rule.port) };
    const status = r.reason === 'refused' ? 502 : 504;
    const why = status === 502 ? 'connect() failed (111: Connection refused)' : 'upstream timed out (110: Connection timed out)';
    m.files.set('/var/log/nginx/error.log', `${m.files.get('/var/log/nginx/error.log') ?? ''}2026/01/01 12:00:00 [error] 20#20: *1 ${why} while connecting to upstream, request: "GET ${path} HTTP/1.1", upstream: "http://${r.ip}:${rule.port}${path}"\n`);
    return { status, body: errorPage(status) };
  }

  private siteAnswer(line: string, server: string, client: string): string {
    const q = httpRequest(line);
    const a = sitePage(q.host, q.path, q.method);
    if (!q.follow || !a.location) return this.answer(line, a, server, client);
    const first = /\s-\w*i/.test(line) ? httpHead(a.status, a.location) : '';
    return first + this.answer(line, sitePage(q.host, a.location, q.method), server, client);
  }

  /** What curl shows of a response, and the line nginx writes to its log. */
  private answer(line: string, a: { status: number; body: string; location?: string; extra?: string }, server: string, client: string): string {
    const q = httpRequest(line);
    const m = this.machines.get(server)!;
    const log = '/var/log/nginx/access.log';
    // A router on the way may have replaced the address.
    const asked = this.reach(client, parseCommand(line)?.host ?? server, 80);
    const trip = this.roundTrip(client, this.ipOn(server, client), 'tcp', 80);
    const seen = (asked.ok && asked.served?.id === server ? asked.seen : undefined) ?? (trip.ok ? trip.seen : this.ipOn(client, server));
    m.files.set(log, `${m.files.get(log) ?? ''}${client === server ? '127.0.0.1' : seen} - - [01/Jan/2026:12:00:00 +0000] "${q.method} ${q.path} HTTP/1.1" ${a.status} ${a.body.length} "-" "curl/7.88.1"\n`);
    return (/\s-[a-zA-Z]*[iI]/.test(line) ? httpHead(a.status, a.location, a.extra) : '') + (/\s-[a-zA-Z]*v/.test(line) ? `> ${q.method} ${q.path} HTTP/1.1\n> Host: ${q.host}\n${/\s-\w*u\s/.test(line) ? `> Authorization: Basic ${Buffer.from(line.match(/\s-\w*u\s*['"]?([^'"\s]+)/)![1]).toString('base64')}\n` : ''}>\n< HTTP/1.1 ${a.status}\n<\n` : '') + (q.method === 'HEAD' || q.hidden ? '' : a.body) +
      (q.format ?? '').replace(/%\{http_code\}/g, String(a.status)).replace(/%\{time_total\}/g, `0.00${1000 + Math.floor(Math.random() * 8000)}`).replace(/\\n/g, '\n');
  }

  private runNmap(here: string, args: string[], res: (o: string, c?: number) => RunResult) {
    const i = args.findIndex((a) => a.startsWith('-p'));
    const spec = i < 0 ? '' : args[i].slice(2) || args[i + 1];
    const hosts = args.filter((a, k) => !a.startsWith('-') && !(k === i + 1 && i >= 0 && args[i] === '-p'));
    if (!hosts.length) return res('usage: nmap [-p ports] host\n', 1);
    const known = [21, 22, 23, 25, 53, 80, 110, 143, 443, 3000, 3306, 5432, 8080, 8443, 9000]; // of nmap's 1000 usual ports
    const wanted = (p: number) => (!spec ? known.includes(p) : spec === '-' || spec.split(',').some((s) => { const [a, b] = s.split('-').map(Number); return p >= a && p <= (b || a); }));
    const total = !spec ? 1000 : spec === '-' ? 65535 : spec.split(',').reduce((n, s) => { const [a, b] = s.split('-').map(Number); return n + ((b || a) - a + 1); }, 0);
    let out = 'Starting Nmap 7.93 ( https://nmap.org )\n';
    for (const h of hosts) {
      const r0 = this.reach(here, h, null);
      if (!r0.ok && r0.reason === 'unknown-host') { out += `Failed to resolve "${h}".\n`; continue; }
      const m = r0.target && this.machines.get(r0.target)!;
      if (!m) { out += 'Note: Host seems down. If it is really up, but blocking our ping probes, try -Pn\n'; continue; }
      const ports = [...new Set([...m.services.filter((s) => s.transport === 'tcp').map((s) => s.port), ...m.fw.rules.filter((x) => x.table === 'filter' && x.port).map((x) => x.port!)])].filter(wanted).sort((a, b) => a - b);
      const rows = ports.map((p) => [p, this.reach(here, h, p)] as const).filter(([, r]) => r.ok || r.reason === 'timeout')
        .map(([p, r]) => `${`${p}/tcp`.padEnd(9)}${(r.ok ? 'open' : 'filtered').padEnd(9)}${({ 22: 'ssh', 23: 'telnet', 53: 'domain', 80: 'http', 443: 'https', 3000: 'ppp', 5432: 'postgresql', 6379: 'redis', 8080: 'http-proxy' } as Record<number, string>)[p] ?? 'unknown'}\n`);
      out += `Nmap scan report for ${h} (${r0.ip})\nHost is up (0.00010s latency).\nNot shown: ${total - rows.length} closed tcp ports (conn-refused)\n${rows.length ? `PORT     STATE    SERVICE\n${rows.join('')}` : ''}\n`;
    }
    return res(`${out}Nmap done: ${hosts.length} IP address${hosts.length > 1 ? 'es' : ''} scanned\n`);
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
    const size = Number(line.match(/-s\s*(\d+)/)?.[1] ?? 56);
    let o = `PING ${p.host} (${ip}) ${size}(${size + 28}) bytes of data.\n`;
    const { mtu } = ip.includes(':') ? { mtu: { size: 1500, at: '' } } : this.roundTrip(here, ip, 'icmp');
    if (/-M\s*do\b/.test(line) && size + 28 > mtu.size) {
      for (let i = 1; i <= count; i++) o += mtu.at ? `From ${mtu.at} icmp_seq=${i} Frag needed and DF set (mtu = ${mtu.size})\n` : `ping: local error: message too long, mtu=${mtu.size}\n`;
      return out(`${o}\n--- ${p.host} ping statistics ---\n${count} packets transmitted, 0 received, +${count} errors, 100% packet loss\n`, 1);
    }
    // Each router takes one off the packet's life (TTL). At zero it is thrown away.
    const trip = ip.includes(':') || ip.startsWith('127.') ? null : this.roundTrip(here, ip, 'icmp');
    const life = Number(line.match(/\s-t\s*(\d+)/)?.[1] ?? 64);
    const loop = trip && !trip.ok && trip.hops.length >= 12;
    if (trip && (loop || trip.hops.length > life)) {
      const end = trip.hops[Math.min(life, 12) - 1].ip;
      for (let i = 1; i <= count; i++) o += `From ${end} icmp_seq=${i} Time to live exceeded\n`;
      return out(`${o}\n--- ${p.host} ping statistics ---\n${count} packets transmitted, 0 received, +${count} errors, 100% packet loss\n`, 1);
    }
    const left = 64 - Math.max(0, (trip?.hops.length ?? 1) - 1);
    if (!r.ok) {
      const myIp = this.ipsOf(here)[0][1];
      // A machine that is there but drops pings stays silent. Only a missing one is "unreachable".
      const silent = r.reason === 'timeout' && [...this.machines.keys()].some((id) => this.ipsOf(id).some(([, x]) => x === ip));
      if (!silent) for (let i = 1; i <= count; i++) o += `From ${myIp} icmp_seq=${i} Destination Host Unreachable\n`;
      o += `\n--- ${p.host} ping statistics ---\n${count} packets transmitted, 0 received,${silent ? '' : ` +${count} errors,`} 100% packet loss\n`;
      return out(o, 1);
    }
    for (let i = 1; i <= count; i++) o += `${size + 8} bytes from ${ip}: icmp_seq=${i} ttl=${left} time=0.0${4 + Math.floor(Math.random() * 6)} ms\n`;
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
    if (r.ok && !/\s-\w*z/.test(line) && this.machines.get(r.target)!.services.some((s) => s.name === 'smtpd' && s.port === p.port)) return out(`220 ${r.target} ESMTP ready\n`, 0);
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
    const command = line.match(/\s-c\s*(?:"([^"]*)"|'([^']*)'|(\S+))/);
    const pg = this.machines.get(r.target)!.pg;
    if (command) {
      const a = sql(pg, command[1] ?? command[2] ?? command[3], true);
      return out(a.output, a.exitCode);
    }
    const script = line.match(/\s-f\s*(\S+)/)?.[1];
    if (script) {
      const text = this.machines.get(here)!.files.get(script);
      return text === undefined ? out(`psql: error: ${script}: No such file or directory\n`, 1) : out(sql(pg, text).output, 0);
    }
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
    if (/;\s*$/.test(line)) return res(sql(this.machines.get(app.conn.server)!.pg, line).output);
    if (line === '\\conninfo')
      return res(`You are connected to database "${app.db}" as user "${app.user}" on host "${app.conn.server}" (address "${app.conn.serverIp}") at port "${app.conn.serverPort}".\n`);
    if (line === 'help') return res('Try: SELECT 1;  \\conninfo  \\q\n');
    return res(`ERROR:  syntax error at or near "${line.split(/\s+/)[0]}"\n`);
  }
}
