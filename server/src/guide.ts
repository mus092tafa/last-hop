// The guide window: Claude Code in its own container, shown through a terminal in the browser.
//
// The game runs the published Claude Code program unchanged. The player signs in inside it, through
// Anthropic's own sign-in, and their account is used by that program only. The game passes keystrokes
// and screen output along; it never reads the sign-in, and it doesn't send requests to Claude itself.
// What the game adds: instructions (docker/guide/GUIDE.md) and a file with the live state of the game,
// which Claude Code attaches to each question (a hook in docker/guide/settings.json).
import { execFile } from 'node:child_process';
import { mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import type { Socket } from 'node:net';
import { join } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { promisify } from 'node:util';
import type { GuideStatus, ServerMsg } from '../../shared/protocol.ts';
import { api, attach, dockerEndpoint } from './sources/dockerTerminal.ts';

const run = promisify(execFile);
const IMAGE = 'netgame/guide:latest';
const CONTAINER = 'netgame-guide';
const SCROLLBACK = 128 * 1024;
const CLAUDE = ['claude', '--append-system-prompt-file', '/opt/guide/GUIDE.md', '--settings', '/opt/guide/settings.json', '--tools', 'Read'];

export class Guide {
  status: GuideStatus = { state: 'off' };
  private socket: Socket | null = null;
  private execId: string | null = null;
  private size = { cols: 80, rows: 30 };
  private screen = '';
  private opening = false;
  private lastState = '';
  private readonly liveDir: string;

  constructor(
    private root: string,
    dataDir: string,
    private broadcast: (msg: ServerMsg) => void,
  ) {
    this.liveDir = join(dataDir, 'live');
    mkdirSync(this.liveDir, { recursive: true });
  }

  greet(): ServerMsg[] {
    const out: ServerMsg[] = [{ type: 'guide-status', status: this.status }];
    if (this.socket) out.push({ type: 'guide-term', text: this.screen, replay: true });
    return out;
  }

  /** Text that Claude Code adds to the player's next question. */
  writeState(text: string) {
    if (text === this.lastState) return;
    this.lastState = text;
    writeFileSync(join(this.liveDir, 'state.md'), text);
  }

  input(data: string) {
    this.socket?.write(data);
  }

  resize(cols: number, rows: number) {
    if (!(cols > 0 && rows > 0)) return;
    this.size = { cols: Math.min(500, Math.floor(cols)), rows: Math.min(200, Math.floor(rows)) };
    if (this.execId) api(dockerEndpoint(), 'POST', `/exec/${this.execId}/resize?h=${this.size.rows}&w=${this.size.cols}`).catch(() => {});
  }

  private set(status: GuideStatus) {
    this.status = status;
    this.broadcast({ type: 'guide-status', status });
  }

  /** Builds the image when it's missing or older than docker/guide. Also used by `netgame install`. */
  async prepare() {
    const dir = join(this.root, 'docker', 'guide');
    const built = await run('docker', ['image', 'inspect', '--format', '{{.Created}}', IMAGE]).then((r) => Date.parse(r.stdout.trim()), () => 0);
    const changed = Math.max(...readdirSync(dir).map((f) => statSync(join(dir, f)).mtimeMs));
    if (built > changed) return;
    this.set({ state: 'preparing', text: 'Setting up the guide. This happens once and takes a minute or two.' });
    await run('docker', ['build', '-t', IMAGE, dir], { maxBuffer: 16 << 20, timeout: 900_000 });
  }

  private async container() {
    const wanted = (await run('docker', ['image', 'inspect', '--format', '{{.Id}}', IMAGE])).stdout.trim();
    const current = await run('docker', ['inspect', '--format', '{{.Image}} {{.State.Running}}', CONTAINER]).then((r) => r.stdout.trim(), () => '');
    if (current === `${wanted} true`) return;
    if (current) await run('docker', ['rm', '-f', CONTAINER]);
    await run('docker', [
      'run', '-d', '--init', '--name', CONTAINER, '--hostname', 'guide', '--label', 'netgame.guide=1',
      '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
      '--mount', 'type=volume,src=netgame-guide-home,dst=/home/player/.claude',
      '--mount', `type=bind,src=${this.liveDir},dst=/game/live,readonly`,
      '--mount', `type=bind,src=${join(this.root, 'levels')},dst=/game/levels,readonly`,
      IMAGE,
    ]);
  }

  async open() {
    if (this.socket || this.opening) return;
    this.opening = true;
    try {
      await run('docker', ['info', '--format', '{{.ID}}'], { timeout: 15_000 }).catch(() => {
        throw new Error('The guide needs Docker, and Docker isn\'t running. Start Docker and try again.');
      });
      await this.prepare();
      this.set({ state: 'preparing', text: 'Starting the guide…' });
      await this.container();
      await this.kill(); // one left over from an earlier server
      const ep = dockerEndpoint();
      const exec = await api<{ Id: string }>(ep, 'POST', `/containers/${CONTAINER}/exec`, {
        AttachStdin: true, AttachStdout: true, AttachStderr: true, Tty: true, WorkingDir: '/game',
        Env: ['TERM=xterm-256color', 'COLORTERM=truecolor', 'LANG=C.UTF-8'],
        Cmd: CLAUDE,
      });
      const socket = await attach(ep, exec.Id, this.size.cols, this.size.rows);
      this.socket = socket;
      this.execId = exec.Id;
      this.screen = '';
      this.broadcast({ type: 'guide-term', text: '', replay: true });
      this.set({ state: 'running' });
      const decoder = new StringDecoder('utf8');
      socket.on('data', (d: Buffer) => {
        const text = decoder.write(d);
        this.screen = (this.screen + text).slice(-SCROLLBACK);
        this.broadcast({ type: 'guide-term', text });
      });
      socket.on('error', () => socket.destroy());
      socket.on('close', () => {
        if (this.socket !== socket) return;
        this.socket = null;
        this.execId = null;
        this.set({ state: 'off' });
      });
    } catch (err) {
      const e = err as Error & { stderr?: string };
      this.set({ state: 'error', text: (e.stderr ?? '').trim().split('\n').slice(-3).join('\n') || e.message });
    } finally {
      this.opening = false;
    }
  }

  private async kill() {
    await run('docker', ['exec', CONTAINER, 'pkill', '-HUP', '-x', 'claude'], { timeout: 5000 }).catch(() => {});
  }

  async stop() {
    if (!this.socket) return;
    const s = this.socket;
    this.socket = null;
    s.destroy();
    await this.kill();
  }
}
