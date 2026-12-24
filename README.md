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

### Roadmap

**ROADMAP** shows the levels in stages. The order is a suggestion: every level is open from the start.
With this many levels, use the **search box** at the top (try `dns` or `certificate`) or the buttons that jump to a stage:

- **Foundations** to **Troubleshooting** teach one idea per level.
- **The toolbox** practises one command at a time. Go there first if `grep` or `curl` are new to you.
- **Networks at home** looks at wifi, printers and fridges in your own living room.
- **The workshop** has you build things from an empty file.
- **Help desk** gives you a complaint, and you find the cause. **Case files** are investigations.
- **Exams** and **Masterpieces** give no hints and use everything.

<details>
<summary>All 432 levels</summary>

| Stage | | Level | You learn |
|---|---|---|---|
| Foundations | 1 | First hops | ping, ports, refused vs blocked, SSH |
| | 2 | Who am I? | IP addresses, subnets, neighbours, default gateway |
| | 3 | Private streets | private address ranges, public addresses |
| | 4 | Neighbour or stranger? | subnet masks in binary, the AND operation |
| | 5 | Nobody home | services, listening ports, bind addresses |
| | 6 | No handshake | UDP vs TCP, silent failures, DNS over TCP |
| | 7 | The number on your own door | source ports, what makes a connection unique |
| | 8 | This seat is taken | port conflicts, finding the owner of a port |
| | 9 | Talking to itself | listening addresses, 127.0.0.1 and 0.0.0.0 |
| | 10 | The false door plate | port numbers are only a habit, checking what really answers |
| | 11 | Knock, knock | ARP, MAC addresses, the neighbour table |
| | 12 | An address, please | DHCP, leases, address pools |
| | 13 | Crowded air | wifi channels, signal strength, interference |
| | 14 | The porter | privileged ports, REDIRECT |
| | 15 | Envelopes in envelopes | layers, encapsulation, headers |
| | 16 | Bits and bytes | bandwidth, megabit and megabyte, latency |
| | 17 | Sydney is far away | speed of light, distance, content delivery networks |
| | 18 | One address, many places | anycast, nearest route, moving traffic away |
| | 19 | Calling yourself by your outside name | hairpin NAT, answers that take a shortcut |
| | 20 | Coloured doors | VLANs, access ports and trunks |
| | 21 | The uninvited host | rogue DHCP servers, DHCP snooping |
| | 22 | The router runs out of doors | NAT port exhaustion, TIME_WAIT |
| | 23 | The tired cable | interface errors, CRC, half duplex |
| | 24 | Two cables, one speed | link aggregation, hashing, single streams |
| | 25 | The line goes dead when nobody speaks | idle timeouts, keepalive, forgotten connections |
| | 26 | Start slowly, then faster | TCP slow start, congestion control |
| | 27 | The sum at the bottom | checksums in packets, error detection |
| | 28 | Hello everybody! | unicast, broadcast and multicast |
| | 29 | Why 1460? | MSS, headers and how a page is cut into segments |
| | 30 | Two roads at the same time | equal-cost multipath, flows and packet order |
| | 31 | Who asks the sun? | NTP, strata, measuring the delay to set a clock |
| | 32 | Two phone books | split-horizon DNS: different answers inside and outside |
| | 33 | The no that sticks | negative DNS caching, order of adding a record |
| | 34 | What belongs in the tunnel? | VPN, full tunnel and split tunnel |
| | 35 | Lane for the ambulance | quality of service, prioritising voice over downloads |
| | 36 | Counting with sixteen fingers | hexadecimal numbers in networks |
| | 37 | The clogged drain | bufferbloat, queues, latency under load |
| The toolbox | 38 | Toolbox: the needle | grep: finding lines |
| | 39 | Toolbox: columns | cut and awk: taking out parts of a line |
| | 40 | Toolbox: the top ten | sort, uniq and head: making a ranking |
| | 41 | Toolbox: search and replace | sed: changing files without an editor |
| | 42 | Toolbox: pipes and boxes | redirects: >, >>, | and tee |
| | 43 | Toolbox: did it work? | exit codes, && and || |
| | 44 | Toolbox: the pocket knife for the web | the ten most important options of curl |
| | 45 | Toolbox: asking the phone book | dig: record types, short answers, reading the full one |
| | 46 | Toolbox: who is listening? | ss and nc: checking doors from both sides |
| | 47 | Toolbox: the long arm | ssh and scp: working on other machines |
| | 48 | Toolbox: roads and addresses | the ip command: addr, route, neigh |
| | 49 | Toolbox: reading an nginx file | server, listen, location, and testing changes |
| | 50 | Toolbox: the doorman’s list | iptables: list, add, insert, delete, count |
| | 51 | Toolbox: the quick notebook | redis-cli: set, get, ex, ttl, incr, lists |
| | 52 | Toolbox: talking to the database | SQL: select, where, order, count, insert, update |
| | 53 | Toolbox: the locksmith’s case | openssl: random numbers, fingerprints, certificates |
| Names and the web | 54 | What's in a name | DNS records, reverse lookups, stale entries |
| | 55 | What the server said | HTTP status codes, redirects, methods, virtual hosts |
| | 56 | A browser of flesh and blood | HTTP requests by hand, the Host header |
| | 57 | A space in the address | URL encoding, special characters, query strings |
| | 58 | CrÃ¨me brÃ»lÃ©e | character sets, UTF-8, Content-Type |
| | 59 | Please don't list me | robots.txt, noindex, X-Robots-Tag |
| | 60 | The swallowed path | proxy_pass with and without a slash |
| | 61 | Which rule wins? | nginx location priority: exact, prefix, pattern |
| | 62 | One page for everything | single-page apps, try_files, deep links |
| | 63 | The robot that deleted everything | safe methods, GET and POST, 405 |
| | 64 | Only the cover, please | HEAD requests, Content-Length, Range support |
| | 65 | Two keys for one day | rotating secrets without downtime |
| | 66 | A new name for new clothes | cache busting, versioned file names, immutable |
| | 67 | Where shall I ping? | command injection, checking input against an allow list |
| | 68 | The note on your desk | /etc/hosts, getent, name lookup order |
| | 69 | Where does the mail go? | MX and TXT records, SMTP, priorities |
| | 70 | The forged letter | SPF, DMARC, reading mail headers |
| | 71 | Who are you, and how often? | 401, basic auth, 429 rate limits |
| | 72 | Keeper of the names | dnsmasq settings, new records, wildcards |
| | 73 | The family tree of names | DNS hierarchy, root servers, delegation |
| | 74 | Two addresses | several A records, DNS round robin |
| | 75 | Moving house | aliases, moving a service with DNS |
| | 76 | The yellow pages | SRV records, finding services by name |
| | 77 | The forgotten signpost | dangling CNAME records, subdomain takeover |
| | 78 | Do name and number match? | forward-confirmed reverse DNS, PTR records |
| | 79 | Return to sender | SMTP reply codes, bounces, greylisting |
| | 80 | Old answers | DNS TTL, planning a move |
| Web craft | 81 | One missing character | nginx -t, reading error messages |
| | 82 | The way back | safe changes: copy, compare, test, roll back |
| | 83 | Remember me | cookies, sessions, stolen sessions |
| | 84 | Anything new? | caching, ETag, 304, Cache-Control |
| | 85 | Don't hang up | keep-alive, reusing connections |
| | 86 | Are we there yet? | polling, push, server load |
| | 87 | The slow truck | head-of-line blocking, HTTP/2 and HTTP/3 |
| | 88 | Machines talking | REST APIs, JSON, content types, status codes |
| | 89 | In your language | Accept-Language, content negotiation, Vary |
| | 90 | Saying goodbye | API versions, deprecation, 410 Gone |
| | 91 | Too big for the letterbox | upload limits, 413 |
| | 92 | We'll call you back | 202 Accepted, long jobs, asking for the status |
| | 93 | Two pens, one document | lost updates, If-Match, 412 |
| | 94 | The valet key | OAuth, scopes, authorization codes |
| | 95 | The borrowed script | third-party scripts, subresource integrity |
| | 96 | Pack it small | gzip compression, Accept-Encoding |
| | 97 | Room for one more | virtual hosts, adding a second website |
| | 98 | Going in circles | redirect loops, one main address |
| | 99 | Whole and unchanged | checksums, partial downloads, resuming |
| | 100 | The picture thief | Referer, hotlinking, what a header can prove |
| | 101 | The browser says no | CORS, origins, preflight requests |
| | 102 | Published by accident | exposed files, web roots, leaked secrets |
| | 103 | Notes to the browser | security headers, clickjacking, nosniff |
| | 104 | The uninvited name | default server, unknown host names |
| | 105 | Staff entrance | allow and deny in nginx, 403 |
| Access and protection | 106 | The guarded door | bastion hosts, other SSH ports, jumps, tunnels |
| | 107 | Build a wall | iptables rules, rule order, DROP and REJECT |
| | 108 | The padlock | HTTPS, redirects, certificates and who signs them |
| | 109 | Count the doors | port scanning, open and filtered, reducing exposure |
| | 110 | First come, first served | rule order, iptables -I, line numbers |
| | 111 | Counting the knocks | packet counters in iptables, unused rules |
| | 112 | After the restart | saving firewall rules, restoring them |
| | 113 | Less typing | ~/.ssh/config, ProxyJump, scp, remote commands |
| | 114 | Through the keyhole | pipes over SSH, moving data without temporary files |
| | 115 | Change the locks | SSH key pairs, authorized_keys, key rotation |
| | 116 | A key for one job | restricted SSH keys, authorized_keys options |
| Think like an attacker | 117 | The friendly signpost | open redirects, phishing links |
| | 118 | One missing slash | path traversal, alias in nginx |
| | 119 | The obedient messenger | server-side request forgery, allow lists |
| | 120 | The sealed ticket | signed tokens, JWT, HMAC |
| | 121 | The next number | guessable addresses, missing permission checks |
| | 122 | A very clever name | SQL injection, prepared statements |
| | 123 | The talking mirror | cross-site scripting (XSS), content security policy |
| | 124 | A letter from a stranger | CSRF, the Origin header, SameSite cookies |
| | 125 | Telltale answers | user enumeration, careful error messages |
| | 126 | The wrong return address | trusting the Host header, password reset links |
| | 127 | The chatty notebook | secrets in addresses and logs |
| | 128 | Never write it down | password hashes, salt, rainbow tables |
| | 129 | Where do I report this? | security.txt, .well-known addresses |
| | 130 | As it came out of the box | default passwords, devices nobody set up |
| | 131 | The open drawer | directory listings, autoindex |
| | 132 | The door that opened itself | UPnP, devices that open ports on the router |
| | 133 | Two letters in one envelope | HTTP request smuggling, Content-Length against chunked |
| | 134 | Calling back a ticket | revoking signed tokens, short lifetimes and refresh |
| | 135 | Being inside proves nothing | zero trust: checking every request, even from inside |
| | 136 | Pages in a chain | hash chains, tamper-evident logs |
| | 137 | Forget a little | privacy, personal data in logs, retention |
| Trust | 138 | Best before | certificate dates, openssl, reload |
| | 139 | Signed by yourself | making certificates, self-signed, names |
| | 140 | No way around it | redirect to HTTPS, HSTS, secure cookies |
| | 141 | The wrong key | certificate and key must match |
| | 142 | Two passports | SNI, several certificates on one address |
| | 143 | What the star covers | wildcard certificates and their limits |
| | 144 | Hotel wifi | captive portals, DNS answers that lie, HTTPS as protection |
| | 145 | A disguise is not a lock | encoding, hashing and encrypting |
| | 146 | A stolen passport is still genuine | revoking certificates, short lifetimes |
| | 147 | A secret, agreed in public | Diffie-Hellman key exchange |
| | 148 | Recorded today, read tomorrow | forward secrecy, stolen keys, old recordings |
| | 149 | Signed, not sealed | digital signatures, public and private keys |
| | 150 | Long beats complicated | password strength, guessing speed |
| | 151 | A key that fits only one door | passkeys, challenges bound to a site |
| | 152 | The onion | layered encryption, how Tor hides who talks to whom |
| | 153 | The thief with the stopwatch | timing attacks, constant-time comparison |
| | 154 | A seal on every mail | DKIM, signed mails and public keys in DNS |
| | 155 | The whispered question | DNS over HTTPS, who sees your DNS questions |
| | 156 | The evil twin | fake access points with a familiar name |
| | 157 | Half a secret is none | secret sharing, the two-person rule |
| | 158 | A phone book with a seal | DNSSEC, signed records, chain of trust |
| | 159 | Be the authority | your own certificate authority, signing requests |
| | 160 | Who may sign for you? | CAA records, choosing certificate authorities |
| | 161 | What the sealed envelope tells | metadata, SNI, what HTTPS does not hide |
| | 162 | The public register | certificate transparency, unexpected certificates |
| | 163 | Six digits | one-time codes, TOTP, second factors |
| | 164 | Show me your badge | mutual TLS, client certificates |
| | 165 | Retire the old lock | TLS versions, old clients |
| Defence in depth | 166 | Closed unless opened | default deny, loopback, connection tracking |
| | 167 | One stolen key | lateral movement, limiting the damage |
| | 168 | Drawers for the rules | custom iptables chains, readable firewalls |
| | 169 | The night visitor | SSH logs, password guessing, restricting access |
| | 170 | The door that opens outwards | ssh -R, reverse tunnels, loopback services |
| | 171 | Through their eyes | ssh -D, SOCKS proxy, where names are looked up |
| | 172 | The open safe | Redis without a password, secrets in a cache |
| | 173 | The greedy robot | user agents, robots, 403 |
| | 174 | A jar of honey | honeypots, bait in robots.txt |
| | 175 | A small question, a huge answer | amplification attacks, open resolvers, spoofed senders |
| | 176 | The first answer wins | DNS cache poisoning, random ports, transaction numbers |
| | 177 | A thousand neighbours, one front door | carrier-grade NAT, blocking by address |
| | 178 | The guessing game | rate limits you write yourself, brute force |
| | 179 | Low and slow | password spraying, patterns in logs |
| | 180 | Two faces | ARP spoofing, the man in the middle |
| | 181 | Half a handshake | SYN floods, half-open connections, SYN cookies |
| | 182 | Listening in | tcpdump, TCP handshakes, passwords in plain text |
| | 183 | Three short stories | reading packet captures, SYN, RST, retransmissions |
| | 184 | The missing seconds | latency, server time, lost packets in captures |
| | 185 | Please wait, my hands are full | TCP window, flow control, slow receivers |
| | 186 | Talkative names | DNS tunnelling, DNS logs, sinkholes |
| | 187 | The heavy bag | flow logs, data volume, exfiltration |
| | 188 | Calling home | outgoing traffic, OUTPUT rules, egress filtering |
| Between networks | 189 | Smaller slices | subnet masks, /26 networks, who is my neighbour |
| | 190 | Room for thirty | planning subnets, choosing a mask |
| | 191 | There and back again | static routes, routers, return paths, traceroute |
| | 192 | A short life | TTL, hop counts, how traceroute works |
| | 193 | Round and round | routing loops, TTL as a safety net |
| | 194 | One address for everyone | NAT for outgoing traffic, masquerade |
| | 195 | One door, many rooms | NAT, port forwarding, masquerading |
| | 196 | The exception to the rule | longest prefix match, host routes |
| | 197 | One line for many | summary routes, supernets |
| | 198 | Three networks deep | default gateway, several routers, reading a path |
| | 199 | Plan B | redundant gateways, failover in both directions |
| | 200 | Too big for the tunnel | MTU, packet size, fragmentation |
| | 201 | The front yard | network zones, FORWARD rules, DMZ |
| | 202 | Guests welcome | guest networks, isolation, FORWARD rules |
| | 203 | The stolen road | BGP, route hijacking, who may announce what |
| Data that must not get lost | 204 | Fresh until noon | caches with an expiry time, stale data |
| | 205 | The understudy | replication, failover, promoting a replica |
| | 206 | The copy in the drawer | database backups over the network, restoring |
| | 207 | The waiting line | message queues, workers |
| | 208 | Only one of us | locks, double work, SET NX |
| | 209 | All or nothing | transactions, BEGIN and COMMIT |
| | 210 | The last cake | race conditions, checking and changing in one step |
| | 211 | Forty little questions | N+1 queries, round trips add up |
| | 212 | The telephone book | database indexes, EXPLAIN |
| | 213 | Taxis at the station | database connections, connection pools |
| | 214 | There can be only one | unique constraints, letting the database guard the rules |
| | 215 | Moving furniture while people live there | database migrations without downtime |
| | 216 | The locked suitcase | encrypting backups, where the key lives |
| | 217 | The missing number | parity, RAID 5, surviving a dead disk |
| | 218 | Page two of the results | pagination, OFFSET and keyset paging |
| | 219 | The postman rings twice | webhooks, repeated deliveries, idempotency |
| | 220 | All at midnight | cache expiry, avalanches, jitter |
| | 221 | The letter that nobody can read | poison messages, dead letter queues |
| | 222 | Which drawer? | sharding, modulo, slots |
| | 223 | One more drawer, and all is moved | consistent hashing, resharding |
| | 224 | The cake that everybody wants | hot keys, uneven load, copies of one entry |
| | 225 | Where is my comment? | replication lag, reading your own writes |
| | 226 | First the diary, then the shelf | write-ahead log, crash recovery |
| | 227 | The account book | event sourcing: storing changes instead of results |
| | 228 | Back from the dead | tombstones, deleting in replicated data |
| | 229 | The tree of fingerprints | Merkle trees, comparing large data with few hashes |
| | 230 | Then cancel the hotel, too | sagas, compensating steps across services |
| | 231 | Who knew what? | vector clocks, concurrent changes |
| | 232 | The answer is already in the drawer | materialised views, calculating ahead of time |
| | 233 | The cake that doesn’t exist | cache penetration, caching a “no” |
| | 234 | Cancelled before it was ordered | messages out of order, sequence numbers |
| | 235 | The same photo, a thousand times | deduplication, addressing by content |
| | 236 | The counter is full | integer limits, running out of numbers |
| | 237 | After you! No, after you! | deadlocks, taking locks in a fixed order |
| | 238 | The forgetful doorman | Bloom filters, false positives, saving lookups |
| | 239 | Two captains | split brain, majority, quorum |
| The bigger internet | 240 | A longer address | IPv6 addresses, AAAA records, brackets |
| | 241 | The other door | IPv6 firewalls, ip6tables, forgotten access |
| | 242 | Half a website | IPv6 troubleshooting, listening on both |
| | 243 | Many spellings | writing IPv6 addresses, shortening, zeros |
| | 244 | The address that knows you | SLAAC, EUI-64, privacy addresses |
| | 245 | Sand on the beach | IPv6 prefixes, /48 and /64, planning without scarcity |
| | 246 | Old letters in new envelopes | NAT64, DNS64, IPv6-only networks |
| Networks at home | 247 | Have you tried turning it off and on again? | why restarts help, and what they hide |
| | 248 | Far or fast | 2.4 and 5 GHz wifi, range against speed |
| | 249 | The speed test says 500 | finding the real bottleneck between you and a server |
| | 250 | The robot voice | jitter, buffers in calls and films |
| | 251 | I’m the printer! | mDNS, .local names, finding devices without a server |
| | 252 | Quiet, please | blocking adverts for a whole home with DNS |
| | 253 | The phone on the train | changing networks, connections tied to addresses, QUIC |
| | 254 | The fridge phones home | traffic of smart devices, allowing only what is needed |
| The workshop | 255 | A website from nothing | writing an nginx server block from an empty file |
| | 256 | IPv6 from nothing | adding IPv6 to an existing website: address, listen, firewall |
| | 257 | A zone from nothing | building a DNS zone: addresses, alias, mail, text, service |
| | 258 | A reception from nothing | building a reverse proxy with two servers, headers and a spare page |
| | 259 | A wall from nothing | writing a complete default-deny firewall |
| | 260 | A bridge from nothing | connecting two networks: routes there and back, and a rule in between |
| | 261 | Short links from nothing | building a link shortener: redirects, a default, a private corner |
| | 262 | An API from nothing | building an API: version, JSON, honest errors, methods |
| | 263 | A guest network from nothing | building an isolated guest network: masquerade and FORWARD rules |
| | 264 | A gatehouse from nothing | building a bastion: one way in, config, firewall |
| | 265 | A watchtower from nothing | building a small monitoring: check, remember, alarm only on change |
| | 266 | A members’ area from nothing | building a protected area: login, IP exception, no caching |
| | 267 | A spare from nothing | building failover: main server, backup, and a test |
| | 268 | A copy shop from nothing | building a caching proxy that hides a slow server |
| | 269 | All the diaries in one place, from nothing | collecting logs from several machines and searching them |
| | 270 | A status page from nothing | building an honest status page on a machine of its own |
| | 271 | A padlock from nothing | own authority, certificate, HTTPS, redirect and HSTS |
| | 272 | A memory from nothing | cache-aside, expiry and clearing, by hand |
| | 273 | Moving house with the database | migrating a database: copy, stop writing, check, switch the name |
| | 274 | The grand opening | building a complete service: network, database, app, front, name and wall |
| Behind the site | 275 | Sharing the load | load balancing, health checks, backends |
| | 276 | Where the data lives | Redis, PostgreSQL, isolated data networks |
| | 277 | Read the diary | access logs, grep, awk, counting |
| | 278 | "It feels slow" | response times, sorting and filtering logs |
| | 279 | Bad gateway | reverse proxy, 502 and 504, error logs |
| | 280 | A friendly sorry | error pages, 502, honest status codes |
| | 281 | Better a no than never | timeouts, failing fast |
| | 282 | Where does the time go? | timing a request step by step |
| | 283 | The impatient boss | timeout chains, retries that multiply, deadlines |
| | 284 | A second job | nginx as a load balancer, upstream |
| | 285 | Yesterday's paper | proxy cache, stale answers during a failure |
| | 286 | Somebody else's page | private pages in a shared cache |
| | 287 | Change the wheel while driving | draining servers, haproxy settings, rolling updates |
| | 288 | The spare tyre | backup servers, health checks |
| | 289 | Back at eight | planned maintenance, 503 and Retry-After |
| | 290 | The canary | weighted load balancing, canary releases |
| | 291 | Two shops, one switch | blue-green deployment, rollback |
| | 292 | The lost basket | sticky sessions, balance source, shared state |
| | 293 | Piece by piece | replacing an old system, routing by path |
| | 294 | Who is it really? | X-Forwarded-For, trusting headers behind a proxy |
| | 295 | The light is green | health checks: alive or ready |
| | 296 | Three nines | availability, error budgets, what a promise costs |
| | 297 | Crying wolf | alert fatigue, useful alarms |
| | 298 | The emergency switch | feature flags, kill switches, gradual release |
| | 299 | Twice does no harm | idempotent scripts, checking before changing |
| | 300 | The thermostat | desired state, reconciliation loops |
| | 301 | Only a test | separating test and production environments |
| | 302 | 1.9 is older than 1.10 | version numbers, semantic versioning |
| | 303 | How much may be lost? | RPO and RTO: planning for disaster |
| | 304 | What does a gigabyte cost? | cloud costs, outgoing traffic |
| | 305 | Watertight compartments | bulkheads: separating resources so one fault stays small |
| | 306 | Better to send some home | load shedding, protecting the important requests |
| | 307 | The last ten percent | utilisation and waiting time, why 95 percent is too full |
| | 308 | The dress rehearsal | load tests, finding the limit before the customers do |
| | 309 | Break it yourself | chaos engineering, testing failure on purpose |
| | 310 | One letter in a hundred | sampling logs and traces without losing the errors |
| | 311 | The diary that never ends | log rotation, keeping disks from filling up |
| | 312 | A thousand suspects, ten questions | binary search in troubleshooting, bisecting changes |
| | 313 | A page for three in the morning | runbooks: writing instructions that work under stress |
| | 314 | Explain it to grandma | communicating technical problems in plain words |
| | 315 | Better without stars than without a shop | graceful degradation, optional parts |
| | 316 | A queue needs an end | backpressure, bounded queues |
| | 317 | When silence is the alarm | heartbeats, dead man’s switches for jobs |
| | 318 | The fuse | circuit breakers, failing fast, half-open |
| | 319 | 403: I know you, but no | 401, 403 and 404, and what each one gives away |
| | 320 | 404: this level can’t be found | good error pages, soft 404, moved pages |
| | 321 | 414: a novel on the envelope | long addresses, GET and POST, what belongs in the body |
| | 322 | 415: soup in the letterbox | Content-Type of requests, what an API accepts |
| | 323 | 416: page 900 of 300 | range requests beyond the end, resuming downloads |
| | 324 | 418: I’m a teapot | status code classes, reading codes you do not know |
| | 325 | 422: minus three cakes | validating input, 400 and 422, useful error messages |
| | 326 | 428: first tell me what you saw | required preconditions against lost updates |
| | 327 | 451: not in this country | legal blocks, honest refusals, geoblocking |
| | 328 | A bucket full of tokens | token buckets, bursts and steady rates |
| | 329 | The mileage counter | metrics, counters, rates and resets |
| | 330 | How many waiters? | capacity, Little’s law, headroom |
| | 331 | The shortest queue | least connections, uneven work, head counts |
| | 332 | The night watch | monitoring, exit codes, checks that lie |
| | 333 | Dear server | SMTP commands, text protocols, forged senders |
| Troubleshooting | 334 | Ping is not the truth | ICMP, TCP checks, false alarms |
| | 335 | Two clocks | comparing logs, time zones, wrong clocks |
| | 336 | The average lies | median, percentiles, outliers in response times |
| | 337 | The stampede | retry storms, backoff, Retry-After |
| | 338 | The torn-out page | edited logs, comparing two witnesses |
| | 339 | One cable too many | switching loops, broadcast storms, STP |
| | 340 | Follow the parcel | request IDs, tracing a request through several machines |
| | 341 | What came first? | timelines, cause and effect, post-mortems |
| | 342 | One in three | configuration drift, intermittent errors |
| | 343 | Everything is on fire | finding faults layer by layer, firewall rules |
| | 344 | It's always DNS | hosts file, firewall and records, all at once |
| | 345 | The day after the move | DNS, routes, firewall and certificate in one chain |
| | 346 | The final exam | DNS, NAT, firewall, database and packets in one outage |
| | 347 | Grand opening | nginx settings, listening addresses, DNS and firewall together |
| | 348 | The inspection | checking a server before it goes online |
| | 349 | Somebody was here | incident response: evidence, containment, clean-up |
| | 350 | Monday morning | following a phishing attack across four logs |
| | 351 | Inspection day | a complete security check of one server |
| | 352 | Three copies | ransomware, the 3-2-1 rule, untouchable backups |
| | 353 | Almost the right name | software supply chain, typosquatting, pinned checksums |
| | 354 | The poisoned visiting card | log injection, virtual patches, old libraries |
| | 355 | Yes, yes, alright! | MFA fatigue, push bombing, number matching |
| | 356 | The letter that only looks the same | look-alike domain names, punycode |
| | 357 | The same letter once more | replay attacks, nonces and timestamps |
| | 358 | The spy in the picture | tracking pixels in mails and pages |
| | 359 | Followed from shop to shop | third-party cookies, profiles |
| | 360 | Black Friday | several faults under pressure, in the right order |
| | 361 | Who gets up first? | dependencies, start order, cold start |
| | 362 | After the big storm | four faults in a row, from the road to the program |
| | 363 | The empty basket | name, firewall, read-only replica and expiry in one chain |
| | 364 | The last customer | everything you have learned, on one map |
| The case files | 365 | Case 4: the ghost in the network | finding a machine nobody knows |
| | 366 | Case 1: the stolen recipe | following a trail across three machines |
| | 367 | Case 5: two witnesses, two times | correcting clocks before building a timeline |
| | 368 | The hour that happens twice | time zones, daylight saving, storing time in UTC |
| | 369 | Case 3: the false invoice | invoice fraud, comparing mails and accounts |
| | 370 | Case 2: the night caller | beacons, regular traffic to an unknown address |
| | 371 | Case 6: one of five | finding the odd one out by fingerprint |
| | 372 | Case 8: the lunch-break thief | combining three logs to find a stolen session |
| | 373 | Case 7: who switched off the light? | a complete investigation across five machines |
| The help desk | 374 | Ticket 1: works for Kim, not for me | a fault that hits only one address |
| | 375 | Ticket 3: only my computer is wrong | local overrides against DNS |
| | 376 | Ticket 5: “It’s the database” | testing a claim before acting on it |
| | 377 | Ticket 2: small pages work, big ones hang | packet size as the hidden cause |
| | 378 | Ticket 4: my question arrives, but no answer | missing return routes |
| | 379 | Ticket 9: nothing is broken | closing a ticket without a repair |
| | 380 | Ticket 8: “We didn’t change anything!” | finding what changed |
| | 381 | Ticket 7: repaired, and still broken | one symptom, two causes in a row |
| | 382 | Ticket 6: every Monday at nine | finding a pattern in time |
| | 383 | Ticket 10: three tickets before the weekend | priorities, one cause behind several complaints |
| The help desk, second week | 384 | Ticket 12: the internet is gone, the printer works | wrong default gateway |
| | 385 | Ticket 11: I changed the price, but nobody sees it | finding out which layer gives an old answer |
| | 386 | Ticket 13: the secure page loads for ever | redirects to a closed port |
| | 387 | Ticket 14: the database refuses only us | outgoing firewall rules as the cause |
| | 388 | Ticket 15: the wrong shop opens | a proxy that loses the host name |
| | 389 | Ticket 16: works in the office, not at home | inside addresses that leak out |
| | 390 | Ticket 18: every second click fails | one bad server behind a load balancer |
| | 391 | Ticket 17: my order has vanished | two machines writing to different places |
| The help desk, third week | 392 | Ticket 24: 404, but the file is there! | web roots and paths |
| | 393 | Ticket 21: SSH says “refused” | a service that moved to another port |
| | 394 | Ticket 22: “But the rule is there!” | rules that never get their turn |
| | 395 | Ticket 20: the new server is bored | a server that was never put back into service |
| | 396 | Ticket 23: visitors land at the old house | port forwarding to a retired machine |
| | 397 | Ticket 19: every second click takes two seconds | a dead server behind a proxy, hidden by retries |
| | 398 | Ticket 25: the mail never arrives | repairing mail delivery: MX, program, firewall |
| | 399 | Ticket 26: the new porter isn’t on the list | an allow list that still names the old proxy |
| | 400 | Ticket 27: everybody looks the same | access rules behind a proxy, where to check the visitor |
| | 401 | Ticket 28: the wrong shop window | a typo in server_name, falling back to the default server |
| | 402 | Ticket 29: a tight firewall with one wrong number | default deny with a mistyped port |
| | 403 | Ticket 30: only broken on new phones | a wrong AAAA record that only some devices use |
| | 404 | Ticket 31: the answer takes another road | asymmetric routing and connection tracking |
| | 405 | 413: too heavy for the letterbox | upload limits in a chain of servers |
| Exams | 406 | Exam: the toolbox | five questions with grep, awk, sort and sed |
| | 407 | Exam: names | three DNS faults without hints |
| | 408 | Exam: the web | three HTTP faults without hints |
| | 409 | Exam: the traces | reading an access log without hints |
| | 410 | Exam: the wall | three firewall faults without hints |
| | 411 | Exam: the roads | three routing faults without hints |
| | 412 | Exam: the padlock | three certificate faults without hints |
| | 413 | Exam: the stores | three data layer faults without hints |
| | 414 | Exam: the long arm | SSH through a gate, another port, fetching a file |
| | 415 | Exam: the packets | reachability, size and path without hints |
| | 416 | Exam: the nginx file | four changes to an nginx file without hints |
| | 417 | Exam: the doorman’s list | four firewall jobs without hints |
| | 418 | Exam: the locksmith | four tasks with openssl without hints |
| | 419 | Exam: the night watch | finding and stopping an attacker without hints |
| | 420 | Exam: the notebook | five jobs for Redis without hints |
| | 421 | Exam: the database | five questions to a database without hints |
| | 422 | Exam: the builder | building a service from a description |
| | 423 | Exam: the bigger internet | three IPv6 faults without hints |
| | 424 | The final exam | name, road, wall, web server and store, all without hints |
| | 425 | Level three hundred | a complete outage across six machines |
| Masterpieces | 426 | Masterpiece: the move nobody noticed | moving a website: copy, test, switch, redirect, switch off |
| | 427 | Masterpiece: five holes | hardening a server and proving each step |
| | 428 | Masterpiece: three floors | building a layered network with a router and least privilege |
| | 429 | Masterpiece: the attack is happening now | detecting, stopping and cleaning up a live attack |
| | 430 | Masterpiece: two offices, one company | joining two sites: routes, names, firewall, one shared store |
| | 431 | Masterpiece: the last night shift | seven faults, all layers, no hints |
| | 432 | Level 400: the journey of one click | one request from the name to the store and back |

</details>

### Score

Each level is worth 100 points, shared equally by its tasks. **Show the command** gives you a task's command, and that task
then counts 60%. **New attempt** starts the level at 0 with fresh machines. Your best attempt always counts.

### CV

**MY CV** turns your results into a CV: your networking skills with a rating, what you have shown in each finished level, and
the tools you used. A skill's score is the average of your best scores in *all* levels that train it, so one good level
isn't mastery. Add your name and details with **EDIT DETAILS**, and save it as a PDF with **PRINT**. It's a record of
practice, not a certification.

Scores and CV details stay on your computer, in `.netgame/progress.json` in the game's folder. Delete that file to start over.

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
npm run test:docker   # plays every level on real containers, through a running game (see the top of the file)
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
| `shared/score.ts` | Level scores, stars and skill ratings |
| `server/src/progress.ts` | Keeps results and CV details in `.netgame/progress.json` |
| `web/src/panels/Roadmap.tsx`, `Cv.tsx` | The roadmap and CV pages |
| `levels/roadmap.yaml` | The stages, the order of the levels, and the list of skills |
| `levels/*.yaml` | One file per level: networks, machines, DNS records and tasks |
| `install.sh`, `install.ps1` | The one-command installers |

## Adding a level

Add a YAML file to `levels/` and list it in a stage of `levels/roadmap.yaml`, which sets the order. `skills` names the skills
it trains, and `proves` is its line on the CV. Keep the `id` of a published level: results are stored under it. Each task in `target_connections` has a `kind`:
`connect` (default), `ping`, `refused`, `timeout`, `unknown-host`, `service` (a port opens on `to`) or `command` (a command
matching `match` runs on `from`, with output matching `expect`). `go` lists the hops to get to `from`, and `after: 3` means the task only counts once task 3 is done (for checking
the same thing again after a repair).

A machine can start with more than services: `firewall` (`drop` ports, iptables `rules`, `policy`), `routes`, `hosts`
(lines in /etc/hosts), `files`, `mtu`, `proxy`, `backends` (haproxy), `tls: expired`, `login`, `limit` and `chatter`. A file
`/etc/nginx/conf.d/site.conf` under `files` replaces the built-in website: Docker runs it with the real nginx, and
`server/src/sources/simNginx.ts` understands the common settings. MX and TXT records go in `dns_extra`. The fields are described in
`server/src/level.ts`.

`npm test` plays the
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
