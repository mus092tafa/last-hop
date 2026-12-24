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
  target: string;
  /** DNAT: "ip:port". */
  to?: string;
}

const CHAINS: Record<Rule['table'], string[]> = { filter: ['INPUT', 'FORWARD', 'OUTPUT'], nat: ['PREROUTING', 'INPUT', 'OUTPUT', 'POSTROUTING'] };
const TARGETS: Record<Rule['table'], string[]> = { filter: ['ACCEPT', 'DROP', 'REJECT'], nat: ['ACCEPT', 'DNAT', 'MASQUERADE'] };

const same = (a: Rule, b: Rule) =>
  a.table === b.table && a.chain === b.chain && a.proto === b.proto && a.src === b.src && a.dst === b.dst && a.port === b.port && a.target === b.target && a.to === b.to;

/** What the firewall says about a packet coming in: the first matching rule wins. */
export function verdict(rules: Rule[], src: string, port: number | null): string {
  const hit = rules.find((r) =>
    r.table === 'filter' && r.chain === 'INPUT' && (!r.src || inSubnet(src, r.src)) &&
    (port == null ? !r.proto || r.proto === 'icmp' : (!r.proto || r.proto === 'tcp') && (r.port == null || r.port === port)));
  return hit?.target ?? 'ACCEPT';
}

/** Changes `rules` like iptables would, or lists them. */
export function iptables(rules: Rule[], args: string[]): { output: string; exitCode: number } {
  const bad = (msg: string, exitCode = 2) => ({ output: `iptables: ${msg}\n`, exitCode });
  const val = (...names: string[]) => {
    const i = args.findIndex((a) => names.includes(a));
    return i < 0 ? undefined : args[i + 1];
  };
  const table = (val('-t', '--table') ?? 'filter') as Rule['table'];
  if (!CHAINS[table]) return bad(`can't initialize iptables table '${table}': Table does not exist`, 3);
  const action = args.map((a) => a.match(/^-([LSAIDRF])(\w*)$|^--(list|append|insert|delete|replace|flush|list-rules)$/)).find(Boolean);
  if (!action) return bad('no command specified');
  const LONG: Record<string, string> = { list: 'L', append: 'A', insert: 'I', delete: 'D', replace: 'R', flush: 'F', 'list-rules': 'S' };
  const act = action[1] ?? LONG[action[3]];
  const at = args.indexOf(action[0]);
  const chain = args[at + 1]?.startsWith('-') ? undefined : args[at + 1];
  if (chain && !CHAINS[table].includes(chain)) return bad('No chain/target/match by that name.', 1);
  const mine = (c: string) => rules.filter((r) => r.table === table && r.chain === c);
  const chains = chain ? [chain] : CHAINS[table];

  if (act === 'L') {
    const num = args.some((a) => a.startsWith('--line'));
    return {
      exitCode: 0,
      output: chains.map((c) =>
        `Chain ${c} (policy ACCEPT)\n${num ? 'num  ' : ''}target     prot opt source               destination\n` +
        mine(c).map((r, i) =>
          `${num ? String(i + 1).padEnd(5) : ''}${r.target.padEnd(10)} ${(r.proto ?? 'all').padEnd(4)} --  ${(r.src ?? '0.0.0.0/0').padEnd(20)} ${(r.dst ?? '0.0.0.0/0').padEnd(20)}` +
          `${r.port ? ` ${r.proto} dpt:${r.port}` : ''}${r.to ? ` to:${r.to}` : ''}${r.target === 'REJECT' ? ' reject-with icmp-port-unreachable' : ''}\n`).join('')).join('\n'),
    };
  }
  if (act === 'S') {
    return {
      exitCode: 0,
      output: chains.map((c) => `-P ${c} ACCEPT\n`).join('') + chains.flatMap(mine).map((r) =>
        `-A ${r.chain}${r.src ? ` -s ${r.src}` : ''}${r.dst ? ` -d ${r.dst}` : ''}${r.proto ? ` -p ${r.proto}` : ''}${r.port ? ` -m tcp --dport ${r.port}` : ''} -j ${r.target}${r.to ? ` --to-destination ${r.to}` : ''}\n`).join(''),
    };
  }
  if (act === 'F') {
    for (const r of chains.flatMap(mine)) rules.splice(rules.indexOf(r), 1);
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
  const rule: Rule = { table, chain, proto: val('-p', '--protocol'), src: val('-s', '--source'), dst: val('-d', '--destination'), port: port ? Number(port) : undefined, target: target ?? '', to: val('--to-destination') };
  if (!TARGETS[table].includes(rule.target)) return bad(target ? 'No chain/target/match by that name.' : 'the simulator needs a target: -j ACCEPT, DROP or REJECT', target ? 1 : 2);
  if (port && !rule.proto) return bad('unknown option "--dport" (it needs -p tcp in front of it)');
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
  const url = words.find((w, i) => /^https?:\/\//.test(w) || (i > 0 && !w.startsWith('-') && !/^-\w*[HXomdwu]$/.test(words[i - 1]) && w.includes('.')));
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

const REASON: Record<number, string> = { 200: 'OK', 201: 'Created', 301: 'Moved Permanently', 403: 'Forbidden', 404: 'Not Found', 405: 'Not Allowed', 500: 'Internal Server Error' };

/** The site of the HTTP level (its real version is in docker/machine/entrypoint.sh). */
export function sitePage(host: string, path: string, method: string): { status: number; body: string; location?: string } {
  const error = (status: number, location?: string) => ({ status, location, body: `<html>\n<head><title>${status} ${REASON[status]}</title></head>\n<body>\n<center><h1>${status} ${REASON[status]}</h1></center>\n<hr><center>nginx</center>\n</body>\n</html>\n` });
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
export const httpHead = (status: number, location?: string) =>
  `HTTP/1.1 ${status} ${REASON[status]}\nServer: nginx\nContent-Type: text/html\n${location ? `Location: ${location}\n` : ''}\n`;
