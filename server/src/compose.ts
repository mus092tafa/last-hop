// Turns a level into a Docker Compose project (one container per machine) and starts it.
// Every level uses the project name "netgame", so only one level's machines exist at a time.
import { execFile } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { promisify } from 'node:util';
import { resolveRecord, sshPort, type Level, type LevelMachine } from './level.ts';

const run = promisify(execFile);
export const IMAGE = 'netgame/machine:latest';
const isIp = (s: string) => /^\d+(\.\d+){3}$/.test(s);

/** Settings read by docker/machine/entrypoint.sh. */
function environment(level: Level, m: LevelMachine): Record<string, string> {
  const services = m.services ?? [];
  const names = [...new Set(services.map((s) => s.name))];
  const env: Record<string, string> = {
    SERVICES: names.filter((n) => services.some((s) => s.name === n && s.running !== false)).join(' '),
    INSTALLED: names.join(' '),
    SSH_PORT: String(sshPort(level, m.id)),
  };
  const nginx = services.filter((s) => s.name === 'nginx');
  if (nginx.length) env.NGINX_LISTEN = nginx.map((s) => (s.bind ? `${s.bind}:${s.port}` : s.port)).join(' ');
  if (m.firewall?.drop?.length) env.DROP_PORTS = m.firewall.drop.join(' ');
  if (m.backends?.length) {
    const nets = Object.keys(m.networks);
    env.HAPROXY_BACKENDS = m.backends.map((id) => {
      const b = level.machines.find((x) => x.id === id);
      const net = b && Object.keys(b.networks).find((n) => nets.includes(n));
      if (!b || !net) throw new Error(`Level ${level.id}: ${m.id} shares no network with its backend ${id}`);
      return `${id}=${b.networks[net]}:80`;
    }).join(' ');
  }
  if (names.includes('dnsmasq') && (level.dns_records || level.dns_extra))
    env.DNS_RECORDS = Object.entries(level.dns_records ?? {}).map(([n, v]) => `${n}=${v}`).join(' ') || ' ';
  const ipOf = (id: string) => {
    const other = level.machines.find((x) => x.id === id);
    const net = other && Object.keys(other.networks).find((n) => n in m.networks);
    if (!net) throw new Error(`Level ${level.id}: ${m.id} shares no network with ${id}`);
    return other.networks[net];
  };
  const b64 = (s: string) => Buffer.from(s).toString('base64');
  if (m.firewall?.rules) env.FW_RULES = b64(m.firewall.rules.join('\n') + '\n');
  if (m.firewall?.policy) env.FW_POLICY = Object.entries(m.firewall.policy).map(([c, p]) => `${c}=${p}`).join(' ');
  if (m.routes) env.ROUTES = Object.entries(m.routes).map(([net, via]) => `${net}=${via}`).join(' ');
  if (m.hosts) env.HOSTS = Object.entries(m.hosts).map(([n, ip]) => `${n}=${ip}`).join(' ');
  if (m.files) env.FILES = Object.entries(m.files).map(([path, text]) => `${path}=${b64(text)}`).join(' ');
  if (m.mtu) env.MTU = Object.entries(m.mtu).map(([net, size]) => `${m.networks[net]}=${size}`).join(' ');
  if (m.tls) env.TLS_CERT = m.tls;
  if (m.login) {
    env.LOGIN_PATH = m.login.path;
    env.LOGIN_USER = m.login.user;
  }
  if (m.limit) env.LIMIT_PATH = m.limit;
  if (m.proxy) env.PROXY = m.proxy.map((p) => `${p.path}=${ipOf(p.to)}:${p.port}`).join(' ');
  if (names.includes('dnsmasq') && level.dns_extra)
    env.DNS_EXTRA = b64(level.dns_extra.map((r) => (r.type === 'MX' ? `mx-host=${r.name},${r.value.split(' ')[1]},${r.value.split(' ')[0]}\n` : r.type === 'AAAA' || r.type === 'A' ? `host-record=${r.name},${r.value}\n` : `txt-record=${r.name},"${r.value}"\n`)).join(''));
  if (m.site) env.SITE = '1';
  if (m.nat) env.NAT = m.nat.map((n) => `${n.port}=${ipOf(n.to)}:${n.to_port}`).join(' ');
  if (m.chatter) {
    env.CHATTER_URL = `http://${ipOf(m.chatter.to)}${m.chatter.path}`;
    env.CHATTER_AUTH = m.chatter.auth;
  }
  return env;
}

export function composeFor(level: Level) {
  const dns = level.dns_records || level.dns_extra ? level.machines.find((m) => m.kind === 'dns') : undefined;
  return {
    name: 'netgame',
    services: Object.fromEntries(level.machines.map((m) => [m.id, {
      image: IMAGE,
      pull_policy: 'never', // built here by `netgame`, not published anywhere
      init: true,
      container_name: m.id,
      hostname: m.id,
      labels: { 'netgame.level': level.id, 'netgame.kind': m.kind },
      environment: environment(level, m),
      cap_add: ['NET_ADMIN'],
      sysctls: { 'net.ipv4.ip_forward': '1' }, // routers pass packets on
      ...(dns && dns.id !== m.id && Object.keys(m.networks).some((n) => n in dns.networks)
        ? { dns: [Object.entries(dns.networks).find(([n]) => n in m.networks)![1]] } : {}),
      networks: Object.fromEntries(Object.entries(m.networks).map(([n, ip]) => [n, { ipv4_address: ip, ...(m.networks6?.[n] ? { ipv6_address: m.networks6[n] } : {}) }])),
    }])),
    networks: Object.fromEntries(level.networks.map((n) => [n.id, {
      name: `netgame-${n.id}`,
      // The machines route between networks themselves; Docker must not rewrite their addresses on the way.
      driver_opts: { 'com.docker.network.bridge.enable_ip_masquerade': 'false' },
      ...(n.subnet6 ? { enable_ipv6: true } : {}),
      ipam: { config: [{ subnet: n.subnet }, ...(n.subnet6 ? [{ subnet: n.subnet6 }] : [])] },
    }])),
  };
}

async function compose(args: string[]) {
  const opts = { maxBuffer: 16 << 20, timeout: 180_000 };
  try {
    return await run('docker', ['compose', ...args], opts);
  } catch (err) {
    const e = err as Error & { stderr?: string };
    // Older setups have the standalone docker-compose instead of the plugin.
    if (/not a docker command|unknown shorthand flag|unknown command/i.test(e.stderr ?? '')) return run('docker-compose', args, opts);
    throw new Error((e.stderr ?? '').trim().split('\n').slice(-3).join('\n') || e.message);
  }
}

/** Is this level already running (all its machines up)? Then a server restart can keep it. */
async function isUp(level: Level): Promise<boolean> {
  const { stdout } = await run('docker', ['ps', '--filter', `label=netgame.level=${level.id}`, '--format', '{{.Names}}|{{.Image}}']);
  const up = stdout.trim().split('\n').filter(Boolean).map((l) => l.split('|'));
  // After an image rebuild, containers of the old image show an image id instead of the tag.
  return up.every(([, image]) => image === IMAGE) && level.machines.every((m) => up.some(([n]) => n === m.id));
}

/** Creates the level's machines, replacing those of any other level. `fresh` resets a running level. */
export async function startLevel(level: Level, file: string, fresh: boolean) {
  for (const [name, value] of Object.entries(level.dns_records ?? {}))
    if (!isIp(value) && !resolveRecord(level, name)) throw new Error(`Level ${level.id}: DNS record ${name} leads nowhere`);
  if (!fresh && (await isUp(level))) return;
  const spec = composeFor(level);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(spec, null, 2));
  await compose(['-p', 'netgame', '-f', file, 'down', '--remove-orphans', '-t', '1']);
  // `down` only knows the networks of the new level. The previous level's own ones would stay, and may use the same addresses.
  const { stdout } = await run('docker', ['network', 'ls', '-q', '--filter', 'label=com.docker.compose.project=netgame']);
  const old = stdout.split(/\s+/).filter(Boolean);
  if (old.length) await run('docker', ['network', 'rm', ...old]);
  await compose(['-p', 'netgame', '-f', file, 'up', '-d']);
}
