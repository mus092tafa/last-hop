// Address arithmetic, firewall rules and small tools for the simulator.

const toInt = (ip: string) => ip.split('.').reduce((n, p) => n * 256 + Number(p), 0);
const toIp = (n: number) => [24, 16, 8, 0].map((s) => Math.floor(n / 2 ** s) % 256).join('.');
export const isIp = (s: string) => /^\d{1,3}(\.\d{1,3}){3}$/.test(s) && s.split('.').every((p) => Number(p) < 256);

/** "10.10.0.0/24" (or a bare address) contains this address? */
export function inSubnet(ip: string, cidr: string): boolean {
  const [net, bits = '32'] = cidr.split('/');
  const size = 2 ** (32 - Number(bits));
  return Math.floor(toInt(ip) / size) === Math.floor(toInt(net) / size);
}

export function ipcalc(arg: string | undefined): { output: string; exitCode: number } {
  const m = arg?.match(/^([\d.]+)\/(\d{1,2})$/);
  if (!m || !isIp(m[1]) || Number(m[2]) > 32) return { output: 'usage: ipcalc address/bits, e.g. ipcalc 10.10.0.10/24\n', exitCode: 1 };
  const bits = Number(m[2]);
  const size = 2 ** (32 - bits);
  const net = Math.floor(toInt(m[1]) / size) * size;
  const mask = toIp(2 ** 32 - size);
  const wild = toIp(size - 1);
  const rows = bits > 30
    ? [['Hostroute', toIp(net)], ['Hosts/Net', String(size)]]
    : [['Network', `${toIp(net)}/${bits}`], ['HostMin', toIp(net + 1)], ['HostMax', toIp(net + size - 2)], ['Broadcast', toIp(net + size - 1)], ['Hosts/Net', String(size - 2)]];
  return { output: [['Address', m[1]], ['Netmask', `${mask} = ${bits}`], ['Wildcard', wild], ['=>', ''], ...rows].map(([k, v]) => (k === '=>' ? '=>\n' : `${`${k}:`.padEnd(11)}${v}\n`)).join(''), exitCode: 0 };
}

export interface Rule {
  table: 'filter' | 'nat';
  chain: string;
  proto?: string;
  src?: string;
  dst?: string;
  port?: number;
  sport?: number;
  /** Interface it came in on (only `lo` is told apart). */
  inIf?: string;
  outIf?: string;
  /** Connection states, e.g. ESTABLISHED,RELATED. */
  state?: string;
  target: string;
  /** DNAT: "ip:port". */
  to?: string;
  /** How many packets it matched. */
  hits?: number;
}

export interface Firewall {
  rules: Rule[];
  /** What happens to packets that no rule matches (default ACCEPT). */
  policy: Record<string, string>;
  /** Chains the player made with -N. */
  own?: string[];
}

export interface Packet {
  src: string;
  dst: string;
  proto: 'tcp' | 'udp' | 'icmp';
  dport?: number;
  sport?: number;
  state: 'NEW' | 'ESTABLISHED';
}

const CHAINS: Record<Rule['table'], string[]> = { filter: ['INPUT', 'FORWARD', 'OUTPUT'], nat: ['PREROUTING', 'INPUT', 'OUTPUT', 'POSTROUTING'] };
const TARGETS: Record<Rule['table'], string[]> = { filter: ['ACCEPT', 'DROP', 'REJECT'], nat: ['ACCEPT', 'REDIRECT', 'DNAT', 'MASQUERADE'] };

const same = (a: Rule, b: Rule) =>
  a.table === b.table && a.chain === b.chain && a.proto === b.proto && a.src === b.src && a.dst === b.dst && a.port === b.port && a.sport === b.sport && a.inIf === b.inIf && a.outIf === b.outIf && a.state === b.state && a.target === b.target && a.to === b.to;

/** What a chain does with a packet: the first matching rule wins, then the policy. */
export function verdict(fw: Firewall, chain: string, p: Packet, loopback = false): string {
  // A target can be a chain of one's own: go there, and come back if nothing matched.
  const walk = (c: string): string | undefined => {
    for (const r of fw.rules) {
      if (r.table !== 'filter' || r.chain !== c || !matches(r, p, loopback)) continue;
      r.hits = (r.hits ?? 0) + 1;
      if (r.target === 'RETURN') return undefined;
      const what = fw.own?.includes(r.target) ? walk(r.target) : r.target;
      if (what) return what;
    }
    return undefined;
  };
  return walk(chain) ?? fw.policy[chain] ?? 'ACCEPT';
}

export function matches(r: Rule, p: Packet, loopback = false): boolean {
  return (!r.src || (r.src[0] === '!' ? !inSubnet(p.src, r.src.slice(1)) : inSubnet(p.src, r.src))) && (!r.dst || inSubnet(p.dst, r.dst)) &&
    (!r.proto || r.proto === 'all' || r.proto === p.proto) && (r.port == null || r.port === p.dport) && (r.sport == null || r.sport === p.sport) &&
    (!r.inIf || (r.inIf === 'lo') === loopback) && (!r.outIf || (r.outIf === 'lo') === loopback) && (!r.state || r.state.split(',').includes(p.state));
}

/** Changes `rules` like iptables would, or lists them. */
export function iptables(fw: Firewall, args: string[]): { output: string; exitCode: number } {
  const { rules, policy } = fw;
  const bad = (msg: string, exitCode = 2) => ({ output: `iptables: ${msg}\n`, exitCode });
  const val = (...names: string[]) => {
    const i = args.findIndex((a) => names.includes(a));
    return i < 0 ? undefined : args[i + 1];
  };
  const table = (val('-t', '--table') ?? 'filter') as Rule['table'];
  if (!CHAINS[table]) return bad(`can't initialize iptables table '${table}': Table does not exist`, 3);
  const action = args.map((a) => a.match(/^-([LSAIDRFPZNX])(\w*)$|^--(policy|list|append|insert|delete|replace|flush|list-rules)$/)).find(Boolean);
  if (!action) return bad('no command specified');
  const LONG: Record<string, string> = { policy: 'P', list: 'L', append: 'A', insert: 'I', delete: 'D', replace: 'R', flush: 'F', 'list-rules': 'S' };
  const act = action[1] ?? LONG[action[3]];
  const at = args.indexOf(action[0]);
  const chain = args[at + 1]?.startsWith('-') ? undefined : args[at + 1];
  const own = table === 'filter' ? fw.own ?? [] : [];
  if (act === 'N') {
    if (!chain) return bad('option "-N" requires an argument');
    if ([...CHAINS[table], ...own].includes(chain)) return bad('Chain already exists.', 1);
    (fw.own ??= []).push(chain);
    return { output: '', exitCode: 0 };
  }
  if (act === 'X') {
    if (chain && rules.some((r) => r.chain === chain || r.target === chain)) return bad('CHAIN_DEL failed (Device or resource busy)', 4);
    fw.own = chain ? own.filter((c) => c !== chain) : [];
    return { output: '', exitCode: 0 };
  }
  if (chain && ![...CHAINS[table], ...own].includes(chain)) return bad('No chain/target/match by that name.', 1);
  const mine = (c: string) => rules.filter((r) => r.table === table && r.chain === c);
  const chains = chain ? [chain] : [...CHAINS[table], ...own];

  if (act === 'L') {
    const num = args.some((a) => a.startsWith('--line'));
    const count = args.some((a) => /^-\w*v/.test(a));
    return {
      exitCode: 0,
      output: chains.map((c) =>
        `Chain ${c} (${own.includes(c) ? `${rules.filter((r) => r.target === c).length} references` : `policy ${(table === 'filter' && policy[c]) || 'ACCEPT'}`})\n${num ? 'num  ' : ''}${count ? ' pkts bytes ' : ''}target     prot opt source               destination\n` +
        mine(c).map((r, i) =>
          `${num ? String(i + 1).padEnd(5) : ''}${count ? `${String(r.hits ?? 0).padStart(5)} ${String((r.hits ?? 0) * 60).padStart(5)} ` : ''}${r.target.padEnd(10)} ${(r.proto ?? 'all').padEnd(4)} --  ${(r.src ?? '0.0.0.0/0').padEnd(20)} ${(r.dst ?? '0.0.0.0/0').padEnd(20)}` +
          `${r.sport ? ` ${r.proto} spt:${r.sport}` : ''}${r.port ? ` ${r.proto} dpt:${r.port}` : ''}${r.state ? ` ctstate ${r.state}` : ''}${r.to ? (r.target === 'REDIRECT' ? ` redir ports ${r.to}` : ` to:${r.to}`) : ''}${r.target === 'REJECT' ? ' reject-with icmp-port-unreachable' : ''}\n`).join('')).join('\n'),
    };
  }
  if (act === 'S') {
    return {
      exitCode: 0,
      output: chains.map((c) => own.includes(c) ? `-N ${c}\n` : `-P ${c} ${(table === 'filter' && policy[c]) || 'ACCEPT'}\n`).join('') + chains.flatMap(mine).map((r) =>
        `-A ${r.chain}${r.src ? `${r.src[0] === '!' ? ' !' : ''} -s ${r.src.replace('!', '')}` : ''}${r.dst ? ` -d ${r.dst}` : ''}${r.inIf ? `${r.inIf[0] === '!' ? ' !' : ''} -i ${r.inIf.replace('!', '')}` : ''}${r.outIf ? ` -o ${r.outIf}` : ''}${r.proto ? ` -p ${r.proto}` : ''}${r.port ? ` -m ${r.proto} --dport ${r.port}` : ''}${r.state ? ` -m conntrack --ctstate ${r.state}` : ''} -j ${r.target}${r.to ? ` --to-${r.target === 'REDIRECT' ? 'ports' : 'destination'} ${r.to}` : ''}\n`).join(''),
    };
  }
  if (act === 'Z') {
    for (const r of chains.flatMap(mine)) r.hits = 0;
    return { output: '', exitCode: 0 };
  }
  if (act === 'F') {
    for (const r of chains.flatMap(mine)) rules.splice(rules.indexOf(r), 1);
    return { output: '', exitCode: 0 };
  }
  if (act === 'P') {
    const to = args[at + 2];
    if (!chain || !['ACCEPT', 'DROP'].includes(to)) return bad('Bad policy name. Use e.g. iptables -P INPUT DROP');
    policy[chain] = to;
    return { output: '', exitCode: 0 };
  }
  if (!chain) return bad(`option "-${act}" requires an argument`);
  const nth = /^\d+$/.test(args[at + 2] ?? '') ? Number(args[at + 2]) : null;
  if (act === 'D' && nth) {
    const r = mine(chain)[nth - 1];
    if (!r) return bad('Index of deletion too big.', 1);
    rules.splice(rules.indexOf(r), 1);
    return { output: '', exitCode: 0 };
  }

  const target = val('-j', '--jump');
  const port = val('--dport', '--destination-port');
  const rule: Rule = { table, chain, proto: val('-p', '--protocol'), src: `${args[args.indexOf('-s') - 1] === '!' ? '!' : ''}${val('-s', '--source') ?? ''}` || undefined, dst: val('-d', '--destination'), port: port ? Number(port) : undefined,
    sport: val('--sport') ? Number(val('--sport')) : undefined, inIf: `${args[args.indexOf('-i') - 1] === '!' ? '!' : ''}${val('-i', '--in-interface') ?? ''}` || undefined, outIf: val('-o', '--out-interface'), state: val('--ctstate', '--state')?.split(',').sort().reverse().join(','), target: target ?? '', to: val('--to-destination') ?? val('--to-ports', '--to-port') };
  if (![...TARGETS[table], ...own, ...(own.length ? ['RETURN'] : [])].includes(rule.target)) return bad(target ? 'No chain/target/match by that name.' : 'the simulator needs a target: -j ACCEPT, DROP or REJECT', target ? 1 : 2);
  if (port && !rule.proto) return bad('unknown option "--dport" (it needs -p tcp in front of it)');
  if (rule.target === 'REDIRECT' && !rule.to) return bad('REDIRECT needs --to-ports here');
  if (rule.target === 'DNAT' && !rule.to) return bad('DNAT needs --to-destination address:port');
  if (act === 'D') {
    const i = rules.findIndex((r) => same(r, rule));
    if (i < 0) return bad('Bad rule (does a matching rule exist in that chain?).', 1);
    rules.splice(i, 1);
  } else if (act === 'R') {
    const old = nth ? mine(chain)[nth - 1] : undefined;
    if (!old) return bad('Index of replacement too big.', 1);
    rules[rules.indexOf(old)] = rule;
  } else if (act === 'I') {
    const before = mine(chain)[(nth ?? 1) - 1];
    rules.splice(before ? rules.indexOf(before) : rules.length, 0, rule);
  } else rules.push(rule);
  return { output: '', exitCode: 0 };
}

/** One HTTP request as a server would see it, from a curl command line. */
export function httpRequest(line: string) {
  const words = [...line.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3]);
  const url = words.find((w, i) => /^https?:\/\//.test(w) || (i > 0 && !w.startsWith('-') && !/^(-\w*[HXomdwu]|--socks5\S*|--cacert)$/.test(words[i - 1]) && w.includes('.')));
  const after = (short: string) => {
    const i = words.findIndex((w) => w === `-${short}`);
    return i < 0 ? undefined : words[i + 1];
  };
  const u = new URL(url && /^https?:/.test(url) ? url : `http://${url ?? 'x'}`);
  const hostHeader = words.map((w, i) => (words[i - 1] === '-H' ? w.match(/^host:\s*(\S+)/i)?.[1] : undefined)).find(Boolean);
  return {
    host: hostHeader ?? u.hostname, path: u.pathname,
    method: after('X') ?? (words.includes('-d') ? 'POST' : /\s-\w*I/.test(line) ? 'HEAD' : 'GET'),
    follow: /\s-[a-zA-Z]*L/.test(line), format: after('w'), hidden: after('o') === '/dev/null',
  };
}

const REASON: Record<number, string> = { 401: 'Unauthorized', 429: 'Too Many Requests', 502: 'Bad Gateway', 503: 'Service Unavailable', 504: 'Gateway Time-out', 200: 'OK', 202: 'Accepted', 303: 'See Other', 412: 'Precondition Failed', 413: 'Request Entity Too Large', 201: 'Created', 301: 'Moved Permanently', 403: 'Forbidden', 404: 'Not Found', 405: 'Not Allowed', 500: 'Internal Server Error' };

/** The site of the HTTP level (its real version is in docker/machine/entrypoint.sh). */
export function sitePage(host: string, path: string, method: string): { status: number; body: string; location?: string } {
  const error = (status: number, location?: string) => ({ status, location, body: errorPage(status) });
  if (host === 'blog.lab') return { status: 200, body: '<h1>Welcome to the blog</h1>\n' };
  switch (path) {
    case '/': return { status: 200, body: '<h1>Welcome to site.lab</h1>\n' };
    case '/old': return error(301, '/new');
    case '/new': return { status: 200, body: '<h1>This is the new page</h1>\n' };
    case '/admin': return error(403);
    case '/report': return error(500);
    case '/orders': return method === 'POST' ? { status: 201, body: 'Order received\n' } : error(405);
    default: return error(404);
  }
}
export const CERTS: Record<string, { subject: string; from: string; to: string; expired: boolean }> = {
  shop: { subject: 'CN = shop.lab', from: 'Jan  1 00:00:00 2026 GMT', to: 'Dec 30 00:00:00 2035 GMT', expired: false },
  expired: { subject: 'CN = shop.lab', from: 'Jan  1 00:00:00 2024 GMT', to: 'Jan  1 00:00:00 2025 GMT', expired: true },
};
export const pem = (cert: string) => `-----BEGIN CERTIFICATE-----\n${Buffer.from(`netgame:${cert}`).toString('base64')}\n-----END CERTIFICATE-----\n`;
export interface Cert { subject: string; from: string; to: string; expired: boolean; self?: boolean; names?: string[]; key?: string; by?: string; issuer?: string }
/** An IPv6 address written out in full, so that two spellings can be compared. */
export const long6 = (ip: string) => {
  const [a, b] = ip.toLowerCase().split('::');
  const left = a ? a.split(':') : [];
  const right = b ? b.split(':') : [];
  const gap = b === undefined ? [] : Array<string>(Math.max(0, 8 - left.length - right.length)).fill('0');
  return [...left, ...gap, ...right].map((x) => x.padStart(4, '0')).join(':');
};
/** Which key a key file holds. The lab's own key has no number of its own. */
export const keyIn = (text: string | undefined) => text?.match(/\(secret (\w+)\)/)?.[1] ?? 'lab';
/** Does a certificate name cover this host? A star stands for exactly one part. */
export const covers = (name: string, host: string) => name === host || (name.startsWith('*.') && host.replace(/^[^.]+/, '*') === name);
/** The certificate in a file. Ones that the player made carry their own details. */
export const certIn = (text: string): Cert | undefined => {
  const inside = Buffer.from(text.match(/CERTIFICATE-----\n(\S+)/)?.[1] ?? '', 'base64').toString().replace('netgame:', '');
  return inside.startsWith('{') ? JSON.parse(inside) : CERTS[inside];
};

export const httpHead = (status: number, location?: string, extra = '') =>
  `HTTP/1.1 ${status} ${REASON[status]}\nServer: nginx\nContent-Type: text/html\n${location ? `Location: ${location}\n` : ''}${extra}\n`;

export const errorPage = (status: number) =>
  `<html>\n<head><title>${status} ${REASON[status]}</title></head>\n<body>\n<center><h1>${status} ${REASON[status]}</h1></center>\n<hr><center>nginx</center>\n</body>\n</html>\n`;
