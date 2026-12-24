# netgame

Learn networking by playing. You type real commands (`ssh`, `curl`, `ping`, `psql`…) and a live map
shows every connection you make: two machines, a line between them, and the port flagged on it.
Failed attempts show up too (refused, blocked by a firewall, unknown host), so you can see *why*.

The machines run as **Docker containers**. Without Docker, the game uses a built-in **simulator**.

## Install

One command installs everything the game needs (Git, Node.js, Docker) and the game itself. What you already have is left alone.
Run it again later to update.

**Windows** (PowerShell):

```powershell
irm https://raw.githubusercontent.com/mus092tafa/Netgame/main/install.ps1 | iex
```

**Linux** (Omarchy / Arch, Ubuntu / Debian, Fedora) and **macOS**:

```bash
curl -fsSL https://raw.githubusercontent.com/mus092tafa/Netgame/main/install.sh | bash
```

Good to know:

- It asks for your password (or Windows permission) to install programs.
- On Windows, a new Docker Desktop may need one restart, and it asks you to accept its terms the first time.
- On Linux it adds you to the `docker` group. Members of that group can control the whole computer through Docker.
- The game goes to `~/.netgame` (Windows: `%LOCALAPPDATA%\Programs\netgame`). Set `NETGAME_DIR` to change that, or
  `NETGAME_SKIP_DOCKER=1` to install without Docker and play in the simulator.

From a copy you cloned yourself, `./netgame install` (Windows: `.\netgame.cmd install`) sets up the command. It needs Node.js 20+.

## Play

```bash
netgame start
```

This starts Docker if it isn't running, sets up the level's machines, and opens **http://localhost:8787**.
`net-game start` does the same.

| Command | What it does |
|---|---|
| `netgame start` | Start everything (Docker if it works, otherwise the simulator) and open the browser |
| `netgame start --sim` | Use the simulator, no Docker needed |
| `netgame start --docker` | Require real Docker machines (fails with a fix if Docker isn't ready) |
| `netgame start --port 9000` | Use another port |
| `netgame start --no-open` | Don't open the browser |
| `netgame start --rebuild` | Rebuild the web app and the Docker image |
| `netgame status` | Check Node, Docker, the machines and the guide |
| `netgame stop` | Remove the game's Docker containers and networks |
| `netgame help` | Show all commands |

Press **Ctrl+C** to stop the game. The Docker machines keep running until `netgame stop`.

In Docker mode the terminal panel is a real bash shell on the `laptop` machine: interactive programs, Ctrl+C, tab
completion and history all work. Copy and paste with Ctrl+Shift+C / Ctrl+Shift+V. In the simulator, type `help` to see
what you can try.

### Levels

| | Level | You learn |
|---|---|---|
| 1 | First hops | ping, ports, refused vs blocked, SSH |
| 2 | What's in a name | DNS records, aliases, reverse lookups, stale entries |
| 3 | Nobody home | stopped services, listening ports, bind addresses |
| 4 | The guarded door | bastion hosts, SSH jumps and tunnels |
| 5 | Sharing the load | load balancing and health checks |
| 6 | The padlock | HTTPS, redirects, certificates |
| 7 | Where the data lives | Redis and PostgreSQL on an isolated network |
| 8 | Everything is on fire | finding several faults, layer by layer |

Pick one with **LEVELS** at the top, in any order. **Restart** gives you fresh machines.

### Guide

**✦ GUIDE** opens a window with an assistant that knows the game, your current level, your tasks and your latest commands.
It runs [Claude Code](https://code.claude.com) in its own container, so it needs Docker and a Claude account.

- You sign in inside that window, through Anthropic's own sign-in. Your questions count toward your own plan. The sign-in is
  kept in the Docker volume `netgame-guide-home`; the game doesn't read it. Remove it with
  `docker volume rm netgame-guide-home` (after `netgame stop`), or type `/logout` in the window.
- With each question, Claude gets the state of the game, including the output of your latest commands in the game's terminal.
- The guide can read the level files and the game's state. It can't type in your terminal or touch your own files.

The game only accepts connections from your own computer, because whoever opens it gets a shell and your guide.
`NETGAME_HOST=0.0.0.0` changes that; use it only on a network you trust.

## Develop

```bash
npm install
npm run dev        # server on :8787 (simulator) + Vite with hot reload on http://localhost:5173
npm test           # unit tests, and every level played in the simulator
npm run test:docker   # plays every level on real containers, through a running `netgame start`
```

## Layout

| Path | What it does |
|---|---|
| `shared/protocol.ts` | WebSocket messages: `snapshot`, then diffs (`node`, `edge-open/update/close`, `event`) |
| `shared/services.ts` | Port → service table (22 SSH, 80 HTTP, 5432 PostgreSQL…) + process-name fallback |
| `server/src/ssParser.ts` | Parses `ss -tunapi` (handles `[::ffff:…]`, `%eth0`, `-i` byte counters) |
| `server/src/correlate.ts` | Matches IP:port pairs to machines; one edge per socket pair; the listener is the server |
| `server/src/commandLog.ts` | Failed and one-shot connections from `ssh/curl/wget/nc/telnet/ping/psql/mysql/redis-cli` + output |
| `server/src/mapState.ts` | Diffing, byte rate → dot speed, short-lived one-shot edges |
| `server/src/sources/docker.ts` | Real mode: `docker inspect` + `docker exec <c> ss -tunapiH` every second |
| `server/src/sources/dockerTerminal.ts` | Real mode terminal: interactive bash in the container over the Docker Engine API |
| `server/src/shellTap.ts` | Reads the shell hook's markers: finished commands (→ command log) and prompts (→ ssh chain) |
| `server/src/sources/sim.ts` | Simulator: fake machines that print real `ss` text and realistic tool output |
| `server/src/tutor.ts` | Placeholder rule-based tutor; replace `explain()` with the real tutor |
| `server/src/game.ts` | The current level: starting, switching and restarting it |
| `server/src/compose.ts` | Turns a level into Docker containers (written to `.netgame/compose.json`) |
| `server/src/guide.ts`, `guideState.ts` | The guide's container and terminal, and the live state it gets with each question |
| `docker/guide/` | The guide's image, its instructions (`GUIDE.md`) and settings |
| `web/src/map/*` | The map: zones, cards, lines, port flags, tooltips, ghosts, goals, pan/zoom |
| `shared/commandHelp.ts` | Explains a command part by part (options, arguments, why they're there) for the tutor and goals |
| `shared/goals.ts` | Which goals a connection, ping or failed attempt reaches |
| `levels/*.yaml` | One file per level: networks, machines, DNS records and tasks |
| `install.sh`, `install.ps1` | The one-command installers |

## Adding a level

Add a YAML file to `levels/`; the number in its name sets the order. Each task in `target_connections` has a `kind`:
`connect` (default), `ping`, `refused`, `timeout`, `unknown-host`, `service` (a port opens on `to`) or `command` (a command
matching `match` runs on `from`, with output matching `expect`). `go` lists the hops to get to `from`. `npm test` plays the
level in the simulator and checks that every task's `command` completes it, and none is done early.

## Docker mode

`npm run dev:docker` runs the server on real containers with hot reload on http://localhost:5173. Build the machine image first
(`netgame start` does it, and rebuilds it when `docker/machine/` changes).

- `docker/machine/` is one Debian image for every machine; `server/src/compose.ts` passes each machine its services, ports,
  DNS records and firewall rules through environment variables.
  All machines share one SSH key for user `dev`, so hops need no password. This is fine for a sandbox, never for real servers.
- Containers are found by the label `netgame.level=<level id>` (+ optional `netgame.kind`); container
  names must match the level's machine ids. Docker network `netgame-office` becomes zone `office`.
- The terminal panel is a real `bash -l` with a TTY in the `laptop` container, opened through the Docker
  Engine API (`server/src/sources/dockerTerminal.ts`) and drawn with xterm.js. All browsers share it.
- `docker/machine/netgame-shell.sh` (sourced by every interactive bash) prints invisible OSC markers before
  and after each command and at each prompt, with the hostname. They pass through `ssh`, so the server
  (`server/src/shellTap.ts`) strips them and knows which command ran on which machine, its output and exit
  code. That's how failed attempts and one-shot connections (curl, ping) reach the map.
