// A very small nginx and a very small curl for the simulator, so that a level's real nginx settings
// (a file /etc/nginx/conf.d/site.conf) give the same answers here as in Docker.
import { createHash } from 'node:crypto';
import { posix } from 'node:path';
import { gzipSync } from 'node:zlib';
import { inSubnet } from './simNet.ts';
import { errorPage } from './simNet.ts';

export const SITE_CONF = '/etc/nginx/conf.d/site.conf';

interface Directive { name: string; args: string[]; block?: Directive[]; line: number }
export interface Conf { servers: Directive[]; zones: Record<string, number>; upstreams: Record<string, { address: string; backup: boolean }[]> }

const KNOWN = new Set(['server', 'location', 'if', 'listen', 'server_name', 'return', 'add_header', 'default_type', 'root', 'proxy_pass', 'proxy_set_header', 'proxy_http_version', 'proxy_redirect', 'proxy_next_upstream', 'proxy_connect_timeout', 'proxy_read_timeout', 'try_files', 'index', 'ssl_certificate', 'ssl_certificate_key', 'ssl_protocols', 'autoindex', 'set', 'charset', 'client_max_body_size', 'keepalive_timeout', 'ssl_client_certificate', 'ssl_verify_client', 'upstream', 'limit_req_zone', 'limit_req_status', 'limit_req', 'server_tokens', 'alias', 'proxy_cache_path', 'proxy_cache', 'proxy_cache_valid', 'proxy_cache_use_stale', 'proxy_cache_bypass', 'proxy_no_cache', 'allow', 'deny', 'error_page', 'proxy_intercept_errors', 'internal', 'gzip', 'gzip_types', 'gzip_min_length', 'expires', 'etag']);

/** Reads the settings, or says what's wrong with them in nginx's words. */
export function parseConf(text: string): Conf | string {
  const fail = (msg: string, line: number) => `nginx: [emerg] ${msg} in ${SITE_CONF}:${line}\n`;
  const tokens: { t: string; line: number; quoted?: boolean }[] = [];
  let line = 1;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '\n') line++;
    else if (/\s/.test(c)) continue;
    else if (c === '#') while (i + 1 < text.length && text[i + 1] !== '\n') i++;
    else if ('{};'.includes(c)) tokens.push({ t: c, line });
    else if (c === '"' || c === "'") {
      let s = '';
      const from = line;
      for (i++; i < text.length && text[i] !== c; i++) {
        if (text[i] === '\n') line++;
        if (text[i] === '\\' && i + 1 < text.length) {
          i++;
          s += text[i] === 'n' ? '\n' : text[i] === 't' ? '\t' : text[i] === '"' || text[i] === "'" || text[i] === '\\' ? text[i] : `\\${text[i]}`;
        } else s += text[i];
      }
      if (i >= text.length) return fail(`unexpected end of file, expecting ";" or "}"`, from);
      tokens.push({ t: s, line, quoted: true });
    } else {
      let s = '';
      while (i < text.length && !/[\s;{]/.test(text[i])) s += text[i++];
      i--;
      tokens.push({ t: s, line });
    }
  }
  let at = 0;
  let problem = '';
  const read = (deep: boolean): Directive[] => {
    const out: Directive[] = [];
    while (at < tokens.length && !problem) {
      if (tokens[at].t === '}' && !tokens[at].quoted) {
        if (!deep) problem = fail('unexpected "}"', tokens[at].line);
        else at++;
        return out;
      }
      const d: Directive = { name: tokens[at].t, args: [], line: tokens[at].line };
      at++;
      while (at < tokens.length && (tokens[at].quoted || !'{};'.includes(tokens[at].t))) d.args.push(tokens[at++].t);
      const end = tokens[at++];
      if (!end) problem = fail('unexpected end of file, expecting ";" or "}"', line);
      else if (end.t === '}') problem = fail('unexpected "}"', end.line);
      else if (!KNOWN.has(d.name)) problem = fail(`unknown directive "${d.name}"`, d.line);
      else if (d.name === 'listen' && d.args.slice(1).some((a) => !/^(default_server|ssl|http2)$/.test(a))) problem = fail(`invalid parameter "${d.args.slice(1).find((a) => !/^(default_server|ssl|http2)$/.test(a))}"`, end.line);
      else if ((d.name === 'return' && (d.args.length < 1 || d.args.length > 2)) || (['proxy_pass', 'root', 'default_type', 'proxy_connect_timeout', 'proxy_read_timeout'].includes(d.name) && d.args.length !== 1)) problem = fail(`invalid number of arguments in "${d.name}" directive`, end.line);
      if (problem) return out;
      d.line = end.line;
      if (end.t === '{') d.block = read(true);
      out.push(d);
    }
    if (deep && !problem) problem = fail('unexpected end of file, expecting "}"', line);
    return out;
  };
  const all = read(false);
  if (problem) return problem;
  // limit_req_zone $binary_remote_addr zone=login:1m rate=6r/m;
  const zones: Record<string, number> = {};
  for (const d of all.filter((x) => x.name === 'limit_req_zone')) {
    const rate = d.args.join(' ').match(/rate=(\d+)r\/([sm])/);
    const name = d.args.join(' ').match(/zone=(\w+)/)?.[1];
    if (rate && name) zones[name] = (rate[2] === 'm' ? 60_000 : 1000) / Number(rate[1]);
  }
  const upstreams = Object.fromEntries(all.filter((d) => d.name === 'upstream').map((d) => [d.args[0], d.block!.filter((x) => x.name === 'server' && !x.args.includes('down')).flatMap((x) => Array.from({ length: Number(x.args.join(' ').match(/weight=(\d+)/)?.[1] ?? 1) }, () => ({ address: x.args[0], backup: x.args.includes('backup') })))]));
  return { servers: all.filter((d) => d.name === 'server'), zones, upstreams };
}

/** The addresses nginx will listen on. */
export const listens = (conf: Conf): { port: number; bind?: string }[] =>
  conf.servers.flatMap((s) => s.block!.filter((d) => d.name === 'listen')).map((d) => {
    const m = d.args[0].match(/^(?:([\d.]+|\[[^\]]*\]):)?(\d+)$/);
    return { port: Number(m?.[2] ?? 80), bind: m?.[1] };
  }).filter((x) => !x.bind?.startsWith('[')).filter((x, i, a) => a.findIndex((y) => y.port === x.port) === i);

/** Does it listen on this port for IPv6? That needs its own line: listen [::]:80; */
export const listens6 = (conf: Conf, port: number) => conf.servers.some((s) => s.block!.some((d) => d.name === 'listen' && d.args[0] === `[::]:${port}`));

/** Every certificate with the key that nginx loads for it. */
export const certPairs = (conf: Conf) => conf.servers.map((s) => ({ cert: args(s.block!, 'ssl_certificate')[0]?.[0], key: args(s.block!, 'ssl_certificate_key')[0]?.[0] })).filter((x) => x.cert && x.key);

/** The certificate file that a server uses for a name. */
export function certFile(conf: Conf, host: string): string | undefined {
  const tls = conf.servers.filter((s) => s.block!.some((d) => d.name === 'listen' && d.args.includes('ssl')));
  const s = tls.find((x) => x.block!.some((d) => d.name === 'server_name' && d.args.includes(host))) ?? tls[0];
  return s?.block!.find((d) => d.name === 'ssl_certificate')?.args[0];
}

/** The file with the client certificates that a server asks for, if it does. */
export const badgeFile = (conf: Conf, host: string): string | undefined => {
  const tls = conf.servers.filter((s) => s.block!.some((d) => d.name === 'listen' && d.args.includes('ssl')));
  const s = tls.find((x) => args(x.block!, 'server_name').flat().includes(host)) ?? tls[0];
  return s && args(s.block!, 'ssl_verify_client')[0]?.[0] === 'on' ? args(s.block!, 'ssl_client_certificate')[0]?.[0] : undefined;
};

export interface Req { /** Bytes sent along. */ size?: number; badge?: string; host: string; path: string; query: string; method: string; headers: Record<string, string>; client: string; port: number; hostname: string }
export interface Ans { /** Seconds spent waiting for a machine that never answered. */ wait?: number; status: number; headers: [string, string][]; body: string }

const MIME: Record<string, string> = { html: 'text/html', txt: 'text/plain', json: 'application/json', css: 'text/css', js: 'application/javascript' };
const args = (block: Directive[], name: string) => block.filter((d) => d.name === name).map((d) => d.args);

/** What nginx answers. `upstream` asks another machine (proxy_pass). */
export function serve(conf: Conf, files: Map<string, string>, r: Req, upstream: (address: string, r: Req) => Ans, seen: Map<string, number> = new Map()): Ans {
  const here = conf.servers.filter((s) => args(s.block!, 'listen').some((a) => Number(a[0].split(':').pop()) === r.port));
  const server = here.find((s) => args(s.block!, 'server_name').flat().includes(r.host)) ?? here.find((s) => args(s.block!, 'listen').some((a) => a.includes('default_server'))) ?? here[0];
  let shelf = ''; // $upstream_cache_status
  const own = new Map<string, string>(); // variables made with `set`
  const vars = (s: string) => s.replace(/\$(\w+)/g, (_, v: string) => {
    if (own.has(v)) return own.get(v)!;
    if (v.startsWith('http_')) return r.headers[v.slice(5).replace(/_/g, '-')] ?? '';
    if (v.startsWith('cookie_')) return (r.headers.cookie ?? '').split(/;\s*/).map((c) => c.split('=')).find(([k]) => k === v.slice(7))?.[1] ?? '';
    if (v.startsWith('arg_')) return r.query.split('&').find((x) => x.startsWith(`${v.slice(4)}=`))?.slice(v.length - 3) ?? ''; // as sent: nginx doesn't decode it
    return ({ upstream_cache_status: shelf, remote_port: String(32768 + Math.floor(Math.random() * 28000)), ssl_client_s_dn: r.badge ?? '', host: r.host, hostname: r.hostname, remote_addr: r.client, request_method: r.method, uri: r.path, request_uri: r.path + (r.query ? `?${r.query}` : ''), scheme: r.port === 443 ? 'https' : 'http', server_port: String(r.port), content_type: r.headers['content-type'] ?? '',
      proxy_add_x_forwarded_for: [r.headers['x-forwarded-for'], r.client].filter(Boolean).join(', ') } as Record<string, string>)[v] ?? '';
  });
  const locations = server.block!.filter((d) => d.name === 'location');
  // nginx's order: exactly (=), then the longest beginning if it says ^~, then patterns in file order, then the longest beginning.
  const longest = locations.filter((l) => (l.args.length === 1 || l.args[0] === '^~') && r.path.startsWith(l.args[l.args.length - 1])).sort((a, b) => b.args[b.args.length - 1].length - a.args[a.args.length - 1].length)[0];
  const loc = locations.find((l) => l.args[0] === '=' && l.args[1] === r.path)
    ?? (longest?.args[0] === '^~' ? longest : undefined)
    ?? locations.find((l) => /^~\*?$/.test(l.args[0]) && new RegExp(l.args[1], l.args[0] === '~*' ? 'i' : '').test(r.path))
    ?? longest;
  const block = loc?.block ?? [];
  const setting = (name: string) => args(block, name)[0] ?? args(server.block!, name)[0];
  const type = setting('default_type')?.[0] ?? 'application/octet-stream';
  const finish = (status: number, headers: [string, string][], body: string): Ans => {
    const extra = block.some((d) => d.name === 'add_header') ? args(block, 'add_header') : args(server.block!, 'add_header');
    for (const [k, v, always] of extra) if (always || [200, 201, 204, 206, 301, 302, 303, 304, 307, 308].includes(status)) headers.push([k, vars(v)]);
    const alphabet = setting('charset')?.[0];
    if (alphabet) headers = headers.map(([k, v]) => [k, k.toLowerCase() === 'content-type' && /^text\/[\w+-]+$/.test(v) ? `${v}; charset=${alphabet}` : v]);
    return { status, headers, body };
  };
  /** `error_page 502 504 /sorry.html;`: another page, with the same status. */
  const special = (status: number): Ans | null => {
    const all = [...args(block, 'error_page'), ...(args(block, 'error_page').length ? [] : args(server.block!, 'error_page'))];
    const line = all.find((a) => a.includes(String(status)));
    const page = line?.slice(-1)[0];
    const as = line?.find((x) => /^=\d+$/.test(x));
    if (!page?.startsWith('/') || page === r.path) return null;
    return { ...serve(conf, files, { ...r, path: page, method: 'GET', headers: {} }, upstream, new Map()), status: as ? Number(as.slice(1)) : status };
  };
  const error = (status: number): Ans => special(status) ?? finish(status, [['Content-Type', 'text/html']], errorPage(status));
  const giveBack = (a: string[]): Ans => {
    const status = Number(a[0]);
    const text = a[1] === undefined ? undefined : vars(a[1]);
    if (status >= 300 && status < 400 && text) return finish(status, [['Content-Type', 'text/html'], ['Location', text.startsWith('/') ? `http://${r.host}${text}` : text]], errorPage(status));
    return text === undefined ? (status < 300 ? finish(status, [['Content-Type', type]], '') : error(status)) : finish(status, [['Content-Type', type]], text);
  };
  const room = setting('client_max_body_size')?.[0].match(/^(\d+)([km]?)$/i);
  const most = room ? Number(room[1]) * ({ k: 1024, m: 1048576 } as Record<string, number>)[room[2].toLowerCase()] || Number(room[1]) : 1048576;
  if (most && (r.size ?? 0) > most) return error(413);
  for (const part of [server.block!, block]) {
    for (const d of part) {
      if (d.name === 'return') return giveBack(d.args);
      if (d.name === 'set') own.set(d.args[0].slice(1), vars(d.args[1] ?? ''));
      if (d.name === 'if' && holds(d.args, vars)) {
        for (const x of d.block!) if (x.name === 'set') own.set(x.args[0].slice(1), vars(x.args[1] ?? ''));
        const ret = d.block!.find((x) => x.name === 'return');
        if (ret) {
          const a = giveBack(ret.args);
          return { ...a, headers: [...a.headers, ...args(d.block!, 'add_header').map(([k, v]) => [k, vars(v)] as [string, string])] };
        }
      }
    }
  }
  // allow and deny: the first that fits decides.
  const access = (b: Directive[]) => b.filter((d) => d.name === 'allow' || d.name === 'deny');
  const rule = (access(block).length ? access(block) : access(server.block!)).find((d) => d.args[0] === 'all' || inSubnet(r.client, d.args[0]));
  if (rule?.name === 'deny') return error(403);
  // limit_req: too soon after the last request that got through?
  const zone = setting('limit_req')?.join(' ').match(/zone=(\w+)/)?.[1];
  if (zone && conf.zones[zone]) {
    const key = `${zone} ${r.client}`;
    if (Date.now() - (seen.get(key) ?? -Infinity) < conf.zones[zone]) return error(Number(setting('limit_req_status')?.[0] ?? 503));
    seen.set(key, Date.now());
  }
  const target = args(block, 'proxy_pass')[0]?.[0];
  const pass = target && vars(target);
  if (pass) {
    const m = pass.match(/^http:\/\/([^/]+)(\/.*)?$/)!;
    const headers: Record<string, string> = { ...r.headers };
    for (const k of ['upgrade', 'connection', 'te', 'expect']) delete headers[k]; // these only count from one machine to the next
    for (const [k, v] of args(block, 'proxy_set_header').length ? args(block, 'proxy_set_header') : args(server.block!, 'proxy_set_header')) headers[k.toLowerCase()] = vars(v);
    const path = m[2] ? m[2] + r.path.slice(loc!.args[loc!.args.length - 1].length) : r.path;
    // proxy_cache: keep good answers, and use old ones while the program behind is down.
    const cached = setting('proxy_cache') ? stored(files) : null;
    const id = `${setting('proxy_cache')} ${m[1]}${r.path}?${r.query}`;
    const life = args(block, 'proxy_cache_valid').map((v) => v[v.length - 1].match(/^(\d+)(s|m|h)?$/)).map((v) => (v ? Number(v[1]) * ({ s: 1, m: 60, h: 3600 } as Record<string, number>)[v[2] ?? 's'] * 1000 : 0))[0] ?? 0;
    const yes = (name: string) => args(block, name).flat().some((v) => !['', '0'].includes(vars(v)));
    const old = yes('proxy_cache_bypass') ? undefined : cached?.get(id);
    shelf = !cached ? '' : yes('proxy_cache_bypass') ? 'BYPASS' : !old ? 'MISS' : Date.now() < old.until ? 'HIT' : 'EXPIRED';
    if (old && Date.now() < old.until) return finish(old.a.status, [...old.a.headers], old.a.body);
    const group = conf.upstreams[m[1].split(':')[0]];
    const turn = seen.get('turn') ?? 0;
    if (group) seen.set('turn', turn + 1);
    const main = group?.filter((s) => !s.backup) ?? [];
    const tries = group ? [...main.map((_, i) => main[(turn + i) % main.length]), ...group.filter((s) => s.backup)].map((s) => s.address) : [m[1]];
    let a: Ans = { status: 502, headers: [], body: '' };
    let waited = 0;
    for (const to of tries) {
      const patience = parseFloat(setting('proxy_connect_timeout')?.[0] ?? '60');
      a = upstream(to, { ...r, headers, path, host: headers.host ?? m[1].split(':')[0] });
      if (a.status === 504 && !a.headers.length) waited += patience;
      if (a.status < 502 || a.headers.length || setting('proxy_next_upstream')?.[0] === 'off') break; // the next one, if this one doesn't answer
    }
    if (a.status >= 502 && old && args(block, 'proxy_cache_use_stale').flat().includes(a.status === 504 ? 'timeout' : 'error') && (shelf = 'STALE')) return finish(old.a.status, [...old.a.headers], old.a.body);
    if (cached && life && a.status === 200 && !yes('proxy_no_cache') && !a.headers.some(([k, v]) => k.toLowerCase() === 'set-cookie' || (k.toLowerCase() === 'cache-control' && /private|no-store|no-cache/.test(v)))) cached.set(id, { a: { ...a, headers: [...a.headers] }, until: Date.now() + life });
    return { ...(a.status >= 502 && !a.headers.length ? error(a.status) : finish(a.status, [...a.headers], a.body)), wait: waited + (a.wait ?? 0) };
  }
  // A file from the disk.
  const root = setting('root')?.[0] ?? '/usr/share/nginx/html';
  const alias = args(block, 'alias')[0]?.[0];
  // `alias` puts another folder in place of the location's path, exactly as written: hence the missing-slash trap.
  const file = alias ? posix.normalize(alias + r.path.slice(loc!.args[loc!.args.length - 1].length)) : root + r.path;
  const starts = setting('index') ?? ['index.html'];
  let name = file.endsWith('/') ? `${file}${starts.find((f) => files.has(file + f)) ?? starts[0]}` : file;
  // try_files: the first that exists; the last one is what happens otherwise.
  const tries = setting('try_files');
  if (tries && !alias) {
    const hit = tries.slice(0, -1).map((t) => root + vars(t)).find((f) => files.has(f));
    const last = tries[tries.length - 1];
    if (!hit && last.startsWith('=')) return error(Number(last.slice(1)));
    name = hit ?? root + vars(last);
  }
  const body = files.get(name);
  // autoindex: a list of the folder, if it has no index.html.
  if (body === undefined && file.endsWith('/') && [...files.keys()].some((f) => f.startsWith(file))) {
    if (setting('autoindex')?.[0] !== 'on') return error(403);
    const inside = [...new Set([...files.keys()].filter((f) => f.startsWith(file)).map((f) => f.slice(file.length).replace(/\/.*/, '/')))].sort();
    return finish(200, [['Content-Type', 'text/html']], `<html>\n<head><title>Index of ${r.path}</title></head>\n<body>\n<h1>Index of ${r.path}</h1><hr><pre><a href="../">../</a>\n${inside.map((f) => `<a href="${f}">${f}</a>\n`).join('')}</pre><hr></body>\n</html>\n`);
  }
  if (body === undefined) return error(404);
  if (!['GET', 'HEAD'].includes(r.method)) return error(405);
  const tag = `"${createHash('md5').update(body).digest('hex').slice(0, 8)}-${body.length.toString(16)}"`;
  const base: [string, string][] = [['Last-Modified', 'Thu, 01 Jan 2026 12:00:00 GMT'], ['ETag', tag]];
  if (r.headers['if-match'] && r.headers['if-match'].replace(/"/g, '') !== tag?.replace(/"/g, '')) return error(412);
  if (r.headers['if-none-match'] === tag) return finish(304, base, '');
  const range = r.headers.range?.match(/^bytes=(\d+)-(\d*)$/);
  const kind: [string, string] = ['Content-Type', MIME[name.split('.').pop()!] ?? type];
  if (range) {
    const from = Number(range[1]);
    const to = range[2] ? Math.min(Number(range[2]), body.length - 1) : body.length - 1;
    if (from >= body.length) return error(416);
    return finish(206, [kind, ...base, ['Content-Range', `bytes ${from}-${to}/${body.length}`]], body.slice(from, to + 1));
  }
  const small = setting('gzip')?.[0] === 'on' && /\bgzip\b/.test(r.headers['accept-encoding'] ?? '') && ['text/html', ...(setting('gzip_types') ?? [])].includes(kind[1]);
  if (small) return finish(200, [kind, ...base.slice(0, 1), ['Content-Encoding', 'gzip']], gzipSync(body).toString('latin1'));
  return finish(200, [kind, ...base, ['Accept-Ranges', 'bytes']], body);
}

function holds(raw: string[], vars: (s: string) => string): boolean {
  const a = [...raw];
  a[0] = a[0].replace(/^\(/, '');
  a[a.length - 1] = a[a.length - 1].replace(/\)$/, '');
  const w = a.filter(Boolean);
  const left = vars(w[0]);
  if (w.length === 1) return left !== '' && left !== '0';
  const right = vars(w[2] ?? '');
  switch (w[1]) {
    case '=': return left === right;
    case '!=': return left !== right;
    case '~': return new RegExp(right).test(left);
    case '~*': return new RegExp(right, 'i').test(left);
    case '!~': return !new RegExp(right).test(left);
    default: return false;
  }
}

/** The answers a machine has kept, by its files. */
const caches = new WeakMap<Map<string, string>, Map<string, { a: Ans; until: number }>>();
/** Somebody deleted the kept answers. */
export const dropCache = (files: Map<string, string>) => caches.delete(files);
const stored = (files: Map<string, string>) => {
  if (!caches.has(files)) caches.set(files, new Map());
  return caches.get(files)!;
};

/** Does this server hang up after each answer? */
export const hangsUp = (conf: Conf) => conf.servers.some((s) => args(s.block!, 'keepalive_timeout')[0]?.[0] === '0');

/** The TLS versions this server speaks. */
export const tlsVersions = (conf: Conf): string[] => conf.servers.flatMap((s) => args(s.block!, 'ssl_protocols')).flat().length ? conf.servers.flatMap((s) => args(s.block!, 'ssl_protocols')).flat() : ['TLSv1.2', 'TLSv1.3'];

/** The options of a curl command, as far as levels use them. */
export function curlOptions(words: string[]) {
  const o = { url: '', headers: {} as Record<string, string>, method: '', data: undefined as string | undefined, head: false, show: false, verbose: false, follow: false, format: '', out: '', jar: '', maxRedirs: 50, cacert: '', cert: '', key: '', insecure: false, tlsMax: '1.3', saveTag: '', resume: false, fail: false };
  const value: Record<string, (v: string) => void> = {
    H: (v) => { const m = v.match(/^([^:]+):\s*(.*)$/); if (m) o.headers[m[1].toLowerCase()] = m[2]; },
    X: (v) => { o.method = v; }, d: (v) => { o.data = o.data === undefined ? v : `${o.data}&${v}`; }, w: (v) => { o.format = v; }, o: (v) => { o.out = v; },
    b: (v) => { o.headers.cookie = v; }, c: (v) => { o.jar = v; }, r: (v) => { o.headers.range = `bytes=${v}`; }, C: () => { o.resume = true; }, A: (v) => { o.headers['user-agent'] = v; },
    u: (v) => { o.headers.authorization = `Basic ${Buffer.from(v).toString('base64')}`; }, m: () => {}, e: (v) => { o.headers.referer = v; },
  };
  const long: Record<string, (v: string) => void> = {
    header: value.H, request: value.X, data: value.d, 'write-out': value.w, output: value.o, cookie: value.b, 'cookie-jar': value.c, range: value.r, 'continue-at': value.C, 'user-agent': value.A, user: value.u, 'max-time': value.m,
    'max-redirs': (v) => { o.maxRedirs = Number(v); }, 'etag-save': (v) => { o.saveTag = v; }, 'etag-compare': (v) => { o.headers['if-none-match'] = `@${v}`; }, cacert: (v) => { o.cacert = v; }, cert: (v) => { o.cert = v; }, key: (v) => { o.key = v; }, 'tls-max': (v) => { o.tlsMax = v; },
  };
  const flags: Record<string, () => void> = { k: () => { o.insecure = true; }, I: () => { o.head = true; }, i: () => { o.show = true; }, v: () => { o.verbose = true; }, L: () => { o.follow = true; }, f: () => { o.fail = true; }, O: () => { o.out = '*'; } };
  for (let i = 1; i < words.length; i++) {
    const w = words[i];
    if (w.startsWith('--')) long[w.slice(2)]?.(words[++i] ?? '');
    else if (w.startsWith('-') && w.length > 1) {
      for (let j = 1; j < w.length; j++) {
        if (value[w[j]]) {
          value[w[j]](w.slice(j + 1) || (words[++i] ?? ''));
          break;
        }
        flags[w[j]]?.();
      }
    } else if (!o.url) o.url = /^https?:\/\//.test(w) ? w : `http://${w}`;
  }
  if (o.data !== undefined) o.headers['content-type'] ??= 'application/x-www-form-urlencoded';
  if (o.out === '*') o.out = new URL(o.url).pathname.split('/').pop()!;
  return { ...o, method: o.method || (o.head ? 'HEAD' : o.data !== undefined ? 'POST' : 'GET') };
}
