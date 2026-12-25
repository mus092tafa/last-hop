#!/usr/bin/env node
// lasthop — start Last Hop, the networking game, from a terminal (Linux, macOS, Windows).
// Uses only Node built-ins so it runs before `npm install`.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readdirSync, statSync, symlinkSync, unlinkSync, utimesSync } from 'node:fs';
import { get } from 'node:http';
import { homedir, platform, userInfo } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const IS_WIN = platform() === 'win32';
const IMAGE = 'netgame/machine:latest';
/** The server exits with this after downloading an update (see server/src/update.ts). */
const RESTART = 75;

// A terminal opened before Docker Desktop was installed doesn't have it on its PATH yet.
if (IS_WIN) {
  const bin = join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Docker', 'Docker', 'resources', 'bin');
  if (existsSync(bin)) process.env.PATH += delimiter + bin;
}

// ---------- output helpers ----------
const color = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code) => (s) => (color ? `\x1b[${code}m${s}\x1b[0m` : s);
const cyan = paint('36'), green = paint('32'), yellow = paint('33'), red = paint('31'), dim = paint('2'), bold = paint('1');
const step = (msg) => console.log(`${cyan('›')} ${msg}`);
const ok = (msg) => console.log(`${green('✔')} ${msg}`);
const warn = (msg) => console.log(`${yellow('!')} ${msg}`);
const fail = (msg, hint) => {
  console.error(`${red('✖')} ${msg}`);
  if (hint) console.error(dim(hint.replace(/^/gm, '  ')));
  process.exit(1);
};

const HELP = `${bold('Last Hop')} — learn networking by playing

${bold('Usage')}
  lasthop start [options]     start everything (Docker, machines, browser) and play
  lasthop stop                remove the game's Docker containers and networks
                              (the guide's sign-in is kept)
  lasthop status              show whether Docker and the containers are ready
  lasthop install             put \`lasthop\` on your PATH (\`netgame\` works too) and prepare everything
  lasthop help

${bold('Options')}
  --docker        real machines in Docker containers, or fail (default: Docker, else simulator)
  --sim           built-in simulator, no Docker needed
  --port <n>      port for the game (default 8787)
  --no-open       don't open a browser
  --rebuild       rebuild the web app and the Docker image

The game looks for a new version each time it is opened. NETGAME_NO_UPDATE_CHECK=1 turns that off.
`;

// ---------- small process helpers ----------
/** On Windows npm is a .cmd file, which only a shell can start. Its arguments here are fixed words, so joining them is safe. */
const spawnIt = (cmd, args, opts) =>
  IS_WIN && cmd === 'npm' ? spawnSync([cmd, ...args].join(' '), { ...opts, shell: true }) : spawnSync(cmd, args, opts);
function run(cmd, args, opts = {}) {
  return spawnIt(cmd, args, { cwd: ROOT, encoding: 'utf8', ...opts });
}
function runVisible(cmd, args, opts = {}) {
  const r = spawnIt(cmd, args, { cwd: ROOT, stdio: 'inherit', ...opts });
  return r.status === 0;
}
/** Is this program on the PATH? (Not with `which`: a minimal Arch doesn't have it.) */
const has = (cmd) => {
  if (IS_WIN) return spawnSync('where', [cmd]).status === 0;
  return (process.env.PATH ?? '').split(delimiter).some((dir) => dir && existsSync(join(dir, cmd)));
};

// ---------- checks ----------
function checkNode() {
  const major = Number(process.versions.node.split('.')[0]);
  if (major < 20)
    fail(`Node.js ${process.versions.node} is too old (need 20 or newer).`,
      IS_WIN ? 'Install the LTS from https://nodejs.org' : 'Arch/Omarchy:  sudo pacman -S nodejs npm   (or: mise use -g node@lts)');
}

/** node_modules must exist and match this OS (e.g. a copy made on Windows won't run on Linux). */
function ensureDeps(force) {
  const esbuildNative = join(ROOT, 'node_modules', '@esbuild', `${platform()}-${process.arch}`);
  const ready = existsSync(join(ROOT, 'node_modules', 'tsx')) && existsSync(join(ROOT, 'node_modules', 'vite')) && existsSync(esbuildNative);
  // npm's own note of what it installed. Older than the list of what's needed: an update brought something new.
  const installed = join(ROOT, 'node_modules', '.package-lock.json');
  const outdated = ready && existsSync(installed) && statSync(installed).mtimeMs < statSync(join(ROOT, 'package-lock.json')).mtimeMs;
  if (ready && !outdated && !force) return;
  if (!has('npm')) fail('npm was not found.', 'Arch/Omarchy:  sudo pacman -S npm');
  step(ready ? 'Updating dependencies…' : 'Installing dependencies (first run, takes a minute)…');
  // --loglevel=error hides npm's "install scripts blocked" notices; esbuild works without them.
  if (!runVisible('npm', ['install', '--no-fund', '--no-audit', '--loglevel=error'])) fail('npm install failed (see the output above).');
  if (existsSync(installed)) utimesSync(installed, new Date(), new Date());
  ok('Dependencies installed');
}

function newestMtime(path) {
  if (!existsSync(path)) return 0;
  const st = statSync(path);
  if (!st.isDirectory()) return st.mtimeMs;
  let max = 0;
  for (const name of readdirSync(path)) max = Math.max(max, newestMtime(join(path, name)));
  return max;
}

function ensureWebBuild(force) {
  const built = join(ROOT, 'web', 'dist', 'index.html');
  const sources = Math.max(newestMtime(join(ROOT, 'web', 'src')), newestMtime(join(ROOT, 'shared')), newestMtime(join(ROOT, 'web', 'index.html')));
  if (!force && existsSync(built) && statSync(built).mtimeMs >= sources) return;
  step('Building the web app…');
  const vite = join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
  const r = run(process.execPath, [vite, 'build', '--logLevel', 'error'], { cwd: join(ROOT, 'web') });
  if (r.status !== 0) fail('Building the web app failed.', `${r.stdout}${r.stderr}`);
  ok('Web app built');
}

/** Returns { ok, compose, problem, hint }. */
function dockerState() {
  if (!has('docker')) {
    return { ok: false, reason: 'missing', problem: 'Docker is not installed.',
      hint: IS_WIN ? 'Install Docker Desktop: https://www.docker.com/products/docker-desktop/'
        : 'Arch/Omarchy:  sudo pacman -S docker docker-compose && sudo systemctl enable --now docker.service\n              sudo usermod -aG docker $USER   (then log out and back in)' };
  }
  const info = run('docker', ['info', '--format', '{{.ServerVersion}}']);
  if (info.status !== 0) {
    const err = `${info.stderr}`.toLowerCase();
    if (err.includes('permission denied'))
      return { ok: false, reason: 'permission', problem: 'Your user is not allowed to use Docker.',
        hint: 'sudo usermod -aG docker $USER   then log out and back in (or run: newgrp docker)' };
    return { ok: false, reason: 'stopped', problem: 'Docker is installed but not running.',
      hint: IS_WIN || platform() === 'darwin' ? 'Start Docker Desktop and try again.' : 'sudo systemctl enable --now docker.service' };
  }
  if (run('docker', ['compose', 'version']).status === 0) return { ok: true };
  if (has('docker-compose')) return { ok: true };
  return { ok: false, reason: 'compose', problem: 'Docker Compose is missing.', hint: 'Arch/Omarchy:  sudo pacman -S docker-compose' };
}

/** Starts Docker when it's installed but not running. True once it answers. */
async function startDocker() {
  const up = () => run('docker', ['info']).status === 0;
  if (IS_WIN || platform() === 'darwin') {
    step('Starting Docker Desktop (this can take a minute)…');
    // Newer versions have a command for it; older ones are opened like any app.
    if (run('docker', ['desktop', 'start'], { timeout: 180_000 }).status !== 0) {
      const exe = join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Docker', 'Docker', 'Docker Desktop.exe');
      if (!IS_WIN) run('open', ['-a', 'Docker']);
      else if (existsSync(exe)) spawn(exe, [], { detached: true, stdio: 'ignore' }).unref();
      else return false;
    }
  } else {
    if (!has('systemctl')) return false;
    step('Starting Docker (it may ask for your password)…');
    if (!runVisible('sudo', ['systemctl', 'start', 'docker'])) return false;
  }
  for (const end = Date.now() + 180_000; Date.now() < end; await new Promise((r) => setTimeout(r, 1500))) if (up()) return true;
  return false;
}

/**
 * Linux: right after installation the user is in the "docker" group, but this login doesn't know it yet.
 * `sg docker` (or `newgrp docker -c`) runs the command with the new group, so nobody has to log out first.
 */
function retryWithDockerGroup() {
  if (platform() !== 'linux' || process.env.NETGAME_SG) return;
  // Debian, Ubuntu and Fedora have `sg`. Arch only has `newgrp`, which can run a command there.
  const [tool, flags] = has('sg') ? ['sg', ['docker', '-c']] : ['newgrp', ['docker', '-c']];
  if (!has(tool)) return;
  const line = run('getent', ['group', 'docker']).stdout ?? '';
  if (!line.trim().split(':').pop().split(',').includes(userInfo().username)) return;
  const quote = (a) => `'${a.replace(/'/g, "'\\''")}'`;
  const r = spawnSync(tool, [...flags, [process.execPath, ...process.argv.slice(1)].map(quote).join(' ')], {
    stdio: 'inherit', env: { ...process.env, NETGAME_SG: '1' },
  });
  process.exit(r.status ?? 1);
}

/** Docker's state after trying to fix what can be fixed. */
async function readyDocker() {
  let d = dockerState();
  if (d.reason === 'permission') retryWithDockerGroup();
  if (d.reason === 'stopped' && (await startDocker())) {
    d = dockerState();
    if (d.reason === 'permission') retryWithDockerGroup();
  }
  return d;
}

function ensureImage(force) {
  const missing = run('docker', ['image', 'inspect', IMAGE]).status !== 0;
  if (!missing && !force && !imageOutdated()) return;
  step(missing ? 'Building the game\'s machine image (first time only, a few minutes)…' : 'Rebuilding the machine image…');
  if (!runVisible('docker', ['build', '-t', IMAGE, join(ROOT, 'docker', 'machine')])) fail('Building the machine image failed (see the output above).');
  ok('Machine image ready');
}

const tsx = () => join(ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');

/** True when docker/machine/ changed after the image was built (e.g. after `git pull`). */
function imageOutdated() {
  const r = run('docker', ['image', 'inspect', '--format', '{{.Created}}', 'netgame/machine:latest']);
  if (r.status !== 0) return false; // not built yet: compose builds it anyway
  return newestMtime(join(ROOT, 'docker', 'machine')) > Date.parse(r.stdout.trim());
}

function containersUp() {
  const r = run('docker', ['ps', '--filter', 'label=netgame.level', '--format', '{{.Names}}']);
  return r.status === 0 ? r.stdout.split(/\s+/).filter(Boolean) : [];
}

// ---------- browser ----------
function openBrowser(url) {
  let cmd, args;
  if (IS_WIN) [cmd, args] = ['cmd', ['/c', 'start', '', url]]; // '' = window title argument
  else if (platform() === 'darwin') [cmd, args] = ['open', [url]];
  else {
    if (!process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) return false; // headless / ssh session
    cmd = has('xdg-open') ? 'xdg-open' : has('gio') ? 'gio' : null;
    args = cmd === 'gio' ? ['open', url] : [url];
    if (!cmd) return false;
  }
  try {
    const p = spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: true });
    p.on('error', () => {});
    p.unref();
    return true;
  } catch {
    return false;
  }
}

function waitForServer(url, ms) {
  const until = Date.now() + ms;
  return new Promise((done) => {
    const tryOnce = () => {
      const req = get(url, (res) => {
        res.resume();
        done(true);
      });
      req.on('error', () => (Date.now() > until ? done(false) : setTimeout(tryOnce, 300)));
      req.setTimeout(1000, () => req.destroy());
    };
    tryOnce();
  });
}

// ---------- commands ----------
async function start(opts) {
  checkNode();
  ensureDeps(false);
  ensureWebBuild(opts.rebuild || !!process.env.NETGAME_UPDATED);

  let mode = opts.mode;
  const docker = mode === 'sim' ? null : await readyDocker();
  if (mode === 'docker' && !docker.ok) fail(docker.problem, `${docker.hint}\n\nOr play without Docker:  lasthop --sim`);
  if (!mode) {
    mode = docker.ok ? 'docker' : 'sim';
    if (!docker.ok) warn(`${docker.problem} Using the built-in simulator instead.\n  ${dim(`To use real machines: ${docker.hint.split('\n')[0]}`)}`);
  }

  if (mode === 'docker') ensureImage(opts.rebuild);

  const url = `http://localhost:${opts.port}`;
  step(`Starting the game server (${mode === 'docker' ? 'real Docker machines' : 'simulator'})…`);
  const serverArgs = [tsx(), join(ROOT, 'server', 'src', 'index.ts')];
  if (mode === 'docker') serverArgs.push('--docker');
  const server = spawn(process.execPath, serverArgs, {
    cwd: ROOT,
    stdio: ['ignore', 'pipe', 'inherit'],
    env: { ...process.env, NETGAME_PORT: String(opts.port), NETGAME_LAUNCHER: '1' },
  });
  server.stdout.on('data', (d) => {
    for (const line of String(d).split('\n')) if (line.trim() && !line.startsWith('netgame server on')) console.log(dim(`  ${line}`));
  });
  server.on('exit', (code) => {
    if (code === RESTART) return relaunch();
    if (code) fail(`The game server stopped (exit code ${code}).`);
    process.exit(0);
  });

  const stop = () => {
    console.log('');
    step('Stopping…');
    server.kill('SIGINT');
    setTimeout(() => process.exit(0), 3000).unref();
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);

  if (!(await waitForServer(url, 30000))) {
    server.kill();
    fail(`The game server didn't answer on ${url}.`);
  }
  console.log('');
  console.log(`  ${bold(green('Last Hop is running'))}  →  ${bold(cyan(url))}`);
  console.log(`  ${dim('Press Ctrl+C to stop.')}${mode === 'docker' ? dim(' The machines keep running; `lasthop stop` removes them.') : ''}`);
  console.log('');
  if (opts.open && !openBrowser(url)) warn(`Couldn't open a browser. Open ${url} yourself.`);
}

/** After an update: this file may be new too, so a fresh launcher takes over. The open page reconnects by itself. */
function relaunch() {
  console.log('');
  step('Installing the new version…');
  const next = spawn(process.execPath, [fileURLToPath(import.meta.url), ...process.argv.slice(2), '--no-open'], {
    stdio: 'inherit', env: { ...process.env, NETGAME_UPDATED: '1' },
  });
  // Ctrl+C reaches the new launcher as well: let it finish first.
  process.removeAllListeners('SIGINT');
  process.removeAllListeners('SIGTERM');
  process.on('SIGINT', () => {});
  process.on('SIGTERM', () => next.kill());
  next.on('exit', (code) => process.exit(code ?? 0));
}

function stopCmd() {
  const docker = dockerState();
  if (!docker.ok) fail(docker.problem, docker.hint);
  step('Removing the game machines…');
  const ids = (args) => (run('docker', args).stdout ?? '').split(/\s+/).filter(Boolean);
  const boxes = [...ids(['ps', '-aq', '--filter', 'label=netgame.level']), ...ids(['ps', '-aq', '--filter', 'label=netgame.guide'])];
  if (boxes.length && run('docker', ['rm', '-f', ...boxes]).status !== 0) fail('Removing the containers failed.');
  const nets = ids(['network', 'ls', '-q', '--filter', 'label=com.docker.compose.project=netgame']);
  if (nets.length) run('docker', ['network', 'rm', ...nets]);
  ok('Stopped');
}

function status() {
  console.log(`node     ${process.versions.node}`);
  const deps = existsSync(join(ROOT, 'node_modules', '@esbuild', `${platform()}-${process.arch}`));
  console.log(`deps     ${deps ? green('installed') : yellow('not installed (lasthop installs them)')}`);
  const d = dockerState();
  console.log(`docker   ${d.ok ? green('ready') : yellow(d.problem)}`);
  if (!d.ok) console.log(dim(d.hint.replace(/^/gm, '         ')));
  else {
    const up = containersUp();
    console.log(`machines ${up.length ? green(up.join(', ')) : dim('not running')}`);
    console.log(`guide    ${run('docker', ['image', 'inspect', 'netgame/guide:latest']).status === 0 ? green('built') : dim('not built yet')}`);
  }
}

/** Everything the first `lasthop start` would otherwise have to do. */
async function prepare() {
  ensureDeps(false);
  ensureWebBuild(false);
  const docker = await readyDocker();
  if (!docker.ok) return warn(`${docker.problem}\n  ${dim(docker.hint)}\n  ${dim('Until then the game uses its built-in simulator.')}`);
  ensureImage(false);
  step('Building the guide (Claude Code in its own container)…');
  const r = run(process.execPath, [tsx(), join(ROOT, 'server', 'src', 'index.ts'), '--prepare-guide']);
  if (r.status === 0) ok('Guide ready');
  else warn('The guide could not be built. The game works without it and tries again when you open the guide.');
}

function link() {
  if (IS_WIN) {
    step('Linking `lasthop` with npm…');
    if (!runVisible('npm', ['link'])) fail('npm link failed.');
    ok('Command installed: lasthop start');
    return;
  }
  const binDir = join(homedir(), '.local', 'bin');
  mkdirSync(binDir, { recursive: true });
  // The last two are the game's old name.
  for (const name of ['lasthop', 'last-hop', 'netgame', 'net-game']) {
    const target = join(binDir, name);
    try {
      if (lstatSync(target)) unlinkSync(target);
    } catch {
      /* nothing there */
    }
    symlinkSync(join(ROOT, 'lasthop'), target);
  }
  ok(`Commands installed in ${binDir}: lasthop (the old name, netgame, works too)`);
  const onPath = (process.env.PATH ?? '').split(':').some((p) => resolve(p) === binDir);
  if (process.env.NETGAME_INSTALLER) return; // the installer sorts out the PATH
  if (onPath) ok('Run it from anywhere: lasthop start');
  else warn(`${binDir} is not on your PATH. Add this to ~/.bashrc (or your shell's rc file):\n  export PATH="$HOME/.local/bin:$PATH"`);
}

// ---------- argument parsing ----------
function parse(argv) {
  const opts = { cmd: 'start', mode: null, port: 8787, open: true, rebuild: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (['start', 'stop', 'status', 'install', 'help'].includes(a)) opts.cmd = a;
    else if (a === '-h' || a === '--help') opts.cmd = 'help';
    else if (a === '--docker') opts.mode = 'docker';
    else if (a === '--sim') opts.mode = 'sim';
    else if (a === '--no-open') opts.open = false;
    else if (a === '--rebuild') opts.rebuild = true;
    else if (a === '--port') opts.port = Number(argv[++i]);
    else if (a.startsWith('--port=')) opts.port = Number(a.slice(7));
    else fail(`Unknown option: ${a}`, 'Run `lasthop help` for the list of options.');
  }
  if (!Number.isInteger(opts.port) || opts.port < 1 || opts.port > 65535) fail('--port needs a number between 1 and 65535.');
  return opts;
}

const opts = parse(process.argv.slice(2));
switch (opts.cmd) {
  case 'help':
    console.log(HELP);
    break;
  case 'stop':
    stopCmd();
    break;
  case 'status':
    status();
    break;
  case 'install':
    checkNode();
    link(); // first, because preparing can hand over to a new process (see retryWithDockerGroup)
    await prepare();
    break;
  default:
    await start(opts);
}
