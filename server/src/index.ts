// Usage:
//   npm run dev -w server                 → simulator (no Docker needed)
//   NETGAME_MODE=docker npm run dev -w server → real containers (docker/machine must be built, `netgame` does it)
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage } from 'node:http';
import { extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, type WebSocket } from 'ws';
import type { ClientMsg, ServerMsg } from '../../shared/protocol.ts';
import { Game } from './game.ts';
import { Guide } from './guide.ts';
import { describeGame } from './guideState.ts';
import { loadLevels } from './level.ts';

const root = resolve(fileURLToPath(import.meta.url), '../../..');
const dataDir = resolve(root, '.netgame');
const mode = process.env.NETGAME_MODE === 'docker' || process.argv.includes('--docker') ? 'docker' : 'sim';
const port = Number(process.env.NETGAME_PORT ?? 8787);
// Whoever reaches the game gets a shell and the player's guide, so it only listens on this computer.
const host = process.env.NETGAME_HOST ?? '127.0.0.1';

const clients = new Set<WebSocket>();
const send = (ws: WebSocket, msg: ServerMsg) => ws.readyState === ws.OPEN && ws.send(JSON.stringify(msg));
const broadcast = (msg: ServerMsg) => clients.forEach((c) => send(c, msg));

const guide = new Guide(root, dataDir, broadcast);
if (process.argv.includes('--prepare-guide')) {
  await guide.prepare();
  process.exit(0);
}

const game = new Game(loadLevels(resolve(root, 'levels')), mode, dataDir, broadcast, process.env.NETGAME_LEVEL);
let progress = { level: '', done: [] as number[], task: 0 };
const writeState = () => {
  const mine = progress.level === game.level.id ? progress : { done: [], task: 0 };
  guide.writeState(describeGame(game.level, game.engine, mine));
};
writeState();
setInterval(() => guide.status.state === 'running' && writeState(), 500).unref();

let stopping = false;
const stop = async () => {
  if (stopping) return;
  stopping = true;
  game.stop();
  await guide.stop();
  process.exit(0);
};
process.on('SIGINT', () => void stop());
process.on('SIGTERM', () => void stop());

// Serves the built web app (web/dist) so `netgame` needs only this one process and port.
const dist = resolve(root, 'web/dist');
const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json',
};
const http = createServer((req, res) => {
  const urlPath = decodeURIComponent((req.url ?? '/').split('?')[0]);
  let file = resolve(dist, '.' + urlPath);
  if (!file.startsWith(dist) || !existsSync(file) || statSync(file).isDirectory()) file = resolve(dist, 'index.html');
  if (!existsSync(file)) {
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end('netgame server is running, but the web app isn\'t built. Run `netgame` (or `npm run build -w web`).\n');
    return;
  }
  res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream' });
  createReadStream(file).pipe(res);
});

/** Any website can try to open ws://localhost:8787 from the player's browser; only the game's own page may. */
function allowedOrigin(req: IncomingMessage): boolean {
  const origin = req.headers.origin;
  if (!origin) return true; // not a browser
  try {
    const name = new URL(origin).hostname;
    return ['localhost', '127.0.0.1', '[::1]'].includes(name) || (!!process.env.NETGAME_HOST && name === process.env.NETGAME_HOST);
  } catch {
    return false;
  }
}
const wss = new WebSocketServer({ server: http, path: '/ws', verifyClient: ({ req }: { req: IncomingMessage }) => allowedOrigin(req) });

wss.on('connection', (ws) => {
  clients.add(ws);
  [...game.greet(), ...guide.greet()].forEach((m) => send(ws, m));
  ws.on('message', (data) => {
    let msg: ClientMsg;
    try {
      msg = JSON.parse(String(data));
    } catch {
      return;
    }
    switch (msg.type) {
      case 'level':
        return void game.play(msg.id);
      case 'progress':
        progress = { level: msg.level, done: msg.done, task: msg.task };
        return;
      case 'guide-open':
        writeState();
        return void guide.open();
      case 'guide-input':
        return guide.input(msg.data);
      case 'guide-resize':
        return guide.resize(msg.cols, msg.rows);
      default:
        void game.engine.handle(msg, (m) => send(ws, m));
    }
  });
  ws.on('close', () => clients.delete(ws));
});

http.on('error', (err: NodeJS.ErrnoException) => {
  console.error(err.code === 'EADDRINUSE' ? `Port ${port} is already in use (is netgame already running?)` : err.message);
  process.exit(1);
});

http.listen(port, host, () => {
  console.log(`netgame server on :${port} · mode=${mode} · level=${game.level.id}`);
  void game.start();
});
