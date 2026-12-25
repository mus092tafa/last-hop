# Last Hop

Learn networking by playing. (The *last hop* is the final step a packet takes before it arrives.) You type real commands (`ssh`, `curl`, `ping`, `psql`…) and a live map
shows every connection you make: two machines, a line between them, and the port flagged on it.
Failed attempts show up too (refused, blocked by a firewall, unknown host), so you can see *why*.

The machines run as **Docker containers**. Without Docker, the game uses a built-in **simulator**.

## Install

One command installs everything the game needs (Git, Node.js, Docker) and the game itself. What you already have is left alone.
The game tells you when there is a new version (see [Updates](#updates)). Running this command again updates it too.

**Windows** (PowerShell):

```powershell
irm https://raw.githubusercontent.com/mus092tafa/last-hop/main/install.ps1 | iex
```

**Linux** (Omarchy / Arch, Ubuntu / Debian, Fedora) and **macOS**:

```bash
curl -fsSL https://raw.githubusercontent.com/mus092tafa/last-hop/main/install.sh | bash
```

Good to know:

- It asks for your password (or Windows permission) to install programs.
- On Windows, a new Docker Desktop may need one restart, and it asks you to accept its terms the first time.
- On Linux it adds you to the `docker` group. Members of that group can control the whole computer through Docker.
- The game goes to `~/.netgame` (Windows: `%LOCALAPPDATA%\Programs\netgame`). Set `NETGAME_DIR` to change that, or
  `NETGAME_SKIP_DOCKER=1` to install without Docker and play in the simulator.

From a copy you cloned yourself, `./lasthop install` (Windows: `.\lasthop.cmd install`) sets up the command. It needs Node.js 20+.

## Play

```bash
lasthop start
```

This starts Docker if it isn't running, sets up the level's machines, and opens **http://localhost:8787**.
`netgame start`, the old name, still works.

| Command | What it does |
|---|---|
| `lasthop start` | Start everything (Docker if it works, otherwise the simulator) and open the browser |
| `lasthop start --sim` | Use the simulator, no Docker needed |
| `lasthop start --docker` | Require real Docker machines (fails with a fix if Docker isn't ready) |
| `lasthop start --port 9000` | Use another port |
| `lasthop start --no-open` | Don't open the browser |
| `lasthop start --rebuild` | Rebuild the web app and the Docker image |
| `lasthop status` | Check Node, Docker, the machines and the guide |
| `lasthop stop` | Remove the game's Docker containers and networks |
| `lasthop help` | Show all commands |

Press **Ctrl+C** to stop the game. The Docker machines keep running until `lasthop stop`.

In Docker mode the terminal panel is a real bash shell on the `laptop` machine: interactive programs, Ctrl+C, tab
completion and history all work. Copy and paste with Ctrl+Shift+C / Ctrl+Shift+V. In the simulator, type `help` to see
what you can try.

### Updates

Each time you open the game, it checks the `main` branch on GitHub for a newer version. If there is one, a window shows what's
new. **Update now** downloads it, restarts the game and reloads the page; **Later** closes the window, and an UPDATE button stays at the top.
Your scores are kept.

- Without internet the game just starts as usual.
- A copy with your own changes or on another branch is never touched.
- The check is a `git fetch` from the address the game was installed from. `NETGAME_NO_UPDATE_CHECK=1` turns it off.
- Versions from before this feature don't have the check: run the install command once more to get it.

### Roadmap

**ROADMAP** shows the levels in stages. The order is a suggestion: every level is open from the start. The buttons above the
list show only the levels you haven't finished, or those worth repeating (finished with fewer than three stars), and
**Surprise me** picks an unfinished one for you.
With this many levels, use the **search box** at the top (try `dns` or `certificate`) or the buttons that jump to a stage:

- **First steps** is the place to begin: twelve short levels with the commands you need everywhere. Here and in
  **Foundations**, the first hint of every task is always open.
- **Foundations** to **Troubleshooting** teach one idea per level.
- **The toolbox** practises more commands, one at a time.
- **Networks at home** looks at wifi, printers and fridges in your own living room.
- **The workshop** has you build things from an empty file.
- **Help desk** gives you a complaint, and you find the cause. **Case files** are investigations.
- **Exams** and **Masterpieces** use everything, and their tasks don't say how. (The hint button is there, if you want it.)

<details>
<summary>All 478 levels</summary>

| Stage | | Level | You learn |
|---|---|---|---|
| First steps | 1 | First hops | ping, ports, refused vs blocked, SSH |
| | 2 | Who am I? | IP addresses, subnets, neighbours, default gateway |
| | 3 | Toolbox: the pocket knife for the web | the ten most important options of curl |
| | 4 | Toolbox: who is listening? | ss and nc: checking doors from both sides |
| | 5 | Nobody home | services, listening ports, bind addresses |
| | 6 | Toolbox: the long arm | ssh and scp: working on other machines |
| | 7 | Toolbox: pipes and boxes | redirects: >, >>, | and tee |
| | 8 | Toolbox: the needle | grep: finding lines |
| | 9 | Toolbox: columns | cut and awk: taking out parts of a line |
| | 10 | Toolbox: search and replace | sed: changing files without an editor |
| | 11 | Toolbox: roads and addresses | the ip command: addr, route, neigh |
| | 12 | Knock, knock | ARP, MAC addresses, the neighbour table |
| Foundations | 13 | Private streets | private address ranges, public addresses |
| | 14 | Neighbour or stranger? | subnet masks in binary, the AND operation |
| | 15 | No handshake | UDP vs TCP, silent failures, DNS over TCP |
| | 16 | Call me back on this number | FTP, control and data ports, passive mode |
| | 17 | The number on your own door | source ports, what makes a connection unique |
| | 18 | This seat is taken | port conflicts, finding the owner of a port |
| | 19 | Talking to itself | listening addresses, 127.0.0.1 and 0.0.0.0 |
| | 20 | The false door plate | port numbers are only a habit, checking what really answers |
| | 21 | An address, please | DHCP, leases, address pools |
| | 22 | Nobody gave me one | 169.254 addresses, when DHCP stays silent |
| | 23 | Crowded air | wifi channels, signal strength, interference |
| | 24 | The porter | privileged ports, REDIRECT |
| | 25 | Envelopes in envelopes | layers, encapsulation, headers |
| | 26 | Bits and bytes | bandwidth, megabit and megabyte, latency |
| | 27 | Sydney is far away | speed of light, distance, content delivery networks |
| | 28 | One address, many places | anycast, nearest route, moving traffic away |
| | 29 | Calling yourself by your outside name | hairpin NAT, answers that take a shortcut |
| | 30 | Coloured doors | VLANs, access ports and trunks |
| | 31 | The uninvited host | rogue DHCP servers, DHCP snooping |
| | 32 | The router runs out of doors | NAT port exhaustion, TIME_WAIT |
| | 33 | The tired cable | interface errors, CRC, half duplex |
| | 34 | Two cables, one speed | link aggregation, hashing, single streams |
| | 35 | The line goes dead when nobody speaks | idle timeouts, keepalive, forgotten connections |
| | 36 | Start slowly, then faster | TCP slow start, congestion control |
| | 37 | The next byte, please | TCP sequence numbers, ACK, selective acknowledgements |
| | 38 | The sum at the bottom | checksums in packets, error detection |
| | 39 | Opening the envelope | reading an IP header by hand |
| | 40 | Hello everybody! | unicast, broadcast and multicast |
| | 41 | Why 1460? | MSS, headers and how a page is cut into segments |
| | 42 | Two roads at the same time | equal-cost multipath, flows and packet order |
| | 43 | Who asks the sun? | NTP, strata, measuring the delay to set a clock |
| | 44 | Two phone books | split-horizon DNS: different answers inside and outside |
| | 45 | The no that sticks | negative DNS caching, order of adding a record |
| | 46 | The page number | SOA records, serial numbers, secondary DNS servers |
| | 47 | What belongs in the tunnel? | VPN, full tunnel and split tunnel |
| | 48 | Lane for the ambulance | quality of service, prioritising voice over downloads |
| | 49 | Counting with sixteen fingers | hexadecimal numbers in networks |
| | 50 | The clogged drain | bufferbloat, queues, latency under load |
| The toolbox | 51 | Toolbox: the top ten | sort, uniq and head: making a ranking |
| | 52 | Tool: again, and again | for loops: the same thing for many |
| | 53 | Toolbox: did it work? | exit codes, && and || |
| | 54 | Five stars | cron: reading and repairing schedules |
| | 55 | Toolbox: asking the phone book | dig: record types, short answers, reading the full one |
| | 56 | Tool: tcpdump | tcpdump: counting, filtering, looking inside |
| | 57 | Tool: ping, properly | ping: count, size, life span, summary |
| | 58 | Toolbox: reading an nginx file | server, listen, location, and testing changes |
| | 59 | Toolbox: the doorman’s list | iptables: list, add, insert, delete, count |
| | 60 | Toolbox: the quick notebook | redis-cli: set, get, ex, ttl, incr, lists |
| | 61 | Toolbox: talking to the database | SQL: select, where, order, count, insert, update |
| | 62 | Toolbox: the locksmith’s case | openssl: random numbers, fingerprints, certificates |
| Names and the web | 63 | What's in a name | DNS records, reverse lookups, stale entries |
| | 64 | What the server said | HTTP status codes, redirects, methods, virtual hosts |
| | 65 | A browser of flesh and blood | HTTP requests by hand, the Host header |
| | 66 | A space in the address | URL encoding, special characters, query strings |
| | 67 | CrÃ¨me brÃ»lÃ©e | character sets, UTF-8, Content-Type |
| | 68 | Please don't list me | robots.txt, noindex, X-Robots-Tag |
| | 69 | The swallowed path | proxy_pass with and without a slash |
| | 70 | Which rule wins? | nginx location priority: exact, prefix, pattern |
| | 71 | One page for everything | single-page apps, try_files, deep links |
| | 72 | The robot that deleted everything | safe methods, GET and POST, 405 |
| | 73 | Only the cover, please | HEAD requests, Content-Length, Range support |
| | 74 | Two keys for one day | rotating secrets without downtime |
| | 75 | A new name for new clothes | cache busting, versioned file names, immutable |
| | 76 | Where shall I ping? | command injection, checking input against an allow list |
| | 77 | The note on your desk | /etc/hosts, getent, name lookup order |
| | 78 | Where does the mail go? | MX and TXT records, SMTP, priorities |
| | 79 | Heavier by mail | attachments, base64, why they grow |
| | 80 | The forged letter | SPF, DMARC, reading mail headers |
| | 81 | Who are you, and how often? | 401, basic auth, 429 rate limits |
| | 82 | Keeper of the names | dnsmasq settings, new records, wildcards |
| | 83 | The family tree of names | DNS hierarchy, root servers, delegation |
| | 84 | Two addresses | several A records, DNS round robin |
| | 85 | Moving house | aliases, moving a service with DNS |
| | 86 | The yellow pages | SRV records, finding services by name |
| | 87 | The forgotten signpost | dangling CNAME records, subdomain takeover |
| | 88 | Do name and number match? | forward-confirmed reverse DNS, PTR records |
| | 89 | Return to sender | SMTP reply codes, bounces, greylisting |
| | 90 | Old answers | DNS TTL, planning a move |
| Web craft | 91 | One missing character | nginx -t, reading error messages |
| | 92 | The way back | safe changes: copy, compare, test, roll back |
| | 93 | Remember me | cookies, sessions, stolen sessions |
| | 94 | Anything new? | caching, ETag, 304, Cache-Control |
| | 95 | Don't hang up | keep-alive, reusing connections |
| | 96 | Are we there yet? | polling, push, server load |
| | 97 | The walkie-talkie | WebSockets, the Upgrade header, proxies in between |
| | 98 | The slow truck | head-of-line blocking, HTTP/2 and HTTP/3 |
| | 99 | Machines talking | REST APIs, JSON, content types, status codes |
| | 100 | In your language | Accept-Language, content negotiation, Vary |
| | 101 | Saying goodbye | API versions, deprecation, 410 Gone |
| | 102 | Too big for the letterbox | upload limits, 413 |
| | 103 | We'll call you back | 202 Accepted, long jobs, asking for the status |
| | 104 | Two pens, one document | lost updates, If-Match, 412 |
| | 105 | The valet key | OAuth, scopes, authorization codes |
| | 106 | The borrowed script | third-party scripts, subresource integrity |
| | 107 | Pack it small | gzip compression, Accept-Encoding |
| | 108 | Room for one more | virtual hosts, adding a second website |
| | 109 | Going in circles | redirect loops, one main address |
| | 110 | Whole and unchanged | checksums, partial downloads, resuming |
| | 111 | The picture thief | Referer, hotlinking, what a header can prove |
| | 112 | The browser says no | CORS, origins, preflight requests |
| | 113 | Published by accident | exposed files, web roots, leaked secrets |
| | 114 | Notes to the browser | security headers, clickjacking, nosniff |
| | 115 | The uninvited name | default server, unknown host names |
| | 116 | Staff entrance | allow and deny in nginx, 403 |
| Access and protection | 117 | The guarded door | bastion hosts, other SSH ports, jumps, tunnels |
| | 118 | Build a wall | iptables rules, rule order, DROP and REJECT |
| | 119 | The padlock | HTTPS, redirects, certificates and who signs them |
| | 120 | Count the doors | port scanning, open and filtered, reducing exposure |
| | 121 | First come, first served | rule order, iptables -I, line numbers |
| | 122 | How wide is this door? | firewall rules for exactly the right addresses |
| | 123 | Counting the knocks | packet counters in iptables, unused rules |
| | 124 | The list of doors | a baseline of open ports, finding what changed |
| | 125 | After the restart | saving firewall rules, restoring them |
| | 126 | Less typing | ~/.ssh/config, ProxyJump, scp, remote commands |
| | 127 | Many hands | one command on many machines |
| | 128 | Through the keyhole | pipes over SSH, moving data without temporary files |
| | 129 | Change the locks | SSH key pairs, authorized_keys, key rotation |
| | 130 | The key nobody returned | offboarding, finding forgotten SSH keys |
| | 131 | Never seen this face | SSH host keys, known_hosts, a changed fingerprint |
| | 132 | The gatehouse rules | sshd_config: root, passwords, the first line wins |
| | 133 | A key for one job | restricted SSH keys, authorized_keys options |
| Think like an attacker | 134 | The friendly signpost | open redirects, phishing links |
| | 135 | One missing slash | path traversal, alias in nginx |
| | 136 | The obedient messenger | server-side request forgery, allow lists |
| | 137 | The sealed ticket | signed tokens, JWT, HMAC |
| | 138 | The next number | guessable addresses, missing permission checks |
| | 139 | A very clever name | SQL injection, prepared statements |
| | 140 | The talking mirror | cross-site scripting (XSS), content security policy |
| | 141 | A letter from a stranger | CSRF, the Origin header, SameSite cookies |
| | 142 | Telltale answers | user enumeration, careful error messages |
| | 143 | The wrong return address | trusting the Host header, password reset links |
| | 144 | The chatty notebook | secrets in addresses and logs |
| | 145 | Never write it down | password hashes, salt, rainbow tables |
| | 146 | Where do I report this? | security.txt, .well-known addresses |
| | 147 | As it came out of the box | default passwords, devices nobody set up |
| | 148 | The open drawer | directory listings, autoindex |
| | 149 | The door that opened itself | UPnP, devices that open ports on the router |
| | 150 | Two letters in one envelope | HTTP request smuggling, Content-Length against chunked |
| | 151 | Calling back a ticket | revoking signed tokens, short lifetimes and refresh |
| | 152 | Being inside proves nothing | zero trust: checking every request, even from inside |
| | 153 | Pages in a chain | hash chains, tamper-evident logs |
| | 154 | Forget a little | privacy, personal data in logs, retention |
| Trust | 155 | Best before | certificate dates, openssl, reload |
| | 156 | The calendar on the wall | watching certificates before they expire |
| | 157 | Signed by yourself | making certificates, self-signed, names |
| | 158 | Never mind the warning | curl -k, switched-off certificate checks in scripts |
| | 159 | No way around it | redirect to HTTPS, HSTS, secure cookies |
| | 160 | The wrong key | certificate and key must match |
| | 161 | Two passports | SNI, several certificates on one address |
| | 162 | What the star covers | wildcard certificates and their limits |
| | 163 | Hotel wifi | captive portals, DNS answers that lie, HTTPS as protection |
| | 164 | A disguise is not a lock | encoding, hashing and encrypting |
| | 165 | A stolen passport is still genuine | revoking certificates, short lifetimes |
| | 166 | A secret, agreed in public | Diffie-Hellman key exchange |
| | 167 | Recorded today, read tomorrow | forward secrecy, stolen keys, old recordings |
| | 168 | Signed, not sealed | digital signatures, public and private keys |
| | 169 | Long beats complicated | password strength, guessing speed |
| | 170 | A key that fits only one door | passkeys, challenges bound to a site |
| | 171 | The onion | layered encryption, how Tor hides who talks to whom |
| | 172 | The thief with the stopwatch | timing attacks, constant-time comparison |
| | 173 | A seal on every mail | DKIM, signed mails and public keys in DNS |
| | 174 | Postcard or letter? | STARTTLS, downgrade attacks, MTA-STS |
| | 175 | The whispered question | DNS over HTTPS, who sees your DNS questions |
| | 176 | The evil twin | fake access points with a familiar name |
| | 177 | Half a secret is none | secret sharing, the two-person rule |
| | 178 | A phone book with a seal | DNSSEC, signed records, chain of trust |
| | 179 | Be the authority | your own certificate authority, signing requests |
| | 180 | The missing middleman | intermediate certificates, certificate chains |
| | 181 | Who may sign for you? | CAA records, choosing certificate authorities |
| | 182 | Prove that you live here | ACME, HTTP and DNS challenges, dotfiles |
| | 183 | What the sealed envelope tells | metadata, SNI, what HTTPS does not hide |
| | 184 | The public register | certificate transparency, unexpected certificates |
| | 185 | Six digits | one-time codes, TOTP, second factors |
| | 186 | Show me your badge | mutual TLS, client certificates |
| | 187 | Retire the old lock | TLS versions, old clients |
| | 188 | Alphabet soup | reading the names of cipher suites |
| Defence in depth | 189 | Closed unless opened | default deny, loopback, connection tracking |
| | 190 | One stolen key | lateral movement, limiting the damage |
| | 191 | Drawers for the rules | custom iptables chains, readable firewalls |
| | 192 | The night visitor | SSH logs, password guessing, restricting access |
| | 193 | The door that opens outwards | ssh -R, reverse tunnels, loopback services |
| | 194 | Through their eyes | ssh -D, SOCKS proxy, where names are looked up |
| | 195 | The open safe | Redis without a password, secrets in a cache |
| | 196 | The greedy robot | user agents, robots, 403 |
| | 197 | A jar of honey | honeypots, bait in robots.txt |
| | 198 | A small question, a huge answer | amplification attacks, open resolvers, spoofed senders |
| | 199 | The first answer wins | DNS cache poisoning, random ports, transaction numbers |
| | 200 | A thousand neighbours, one front door | carrier-grade NAT, blocking by address |
| | 201 | The guessing game | rate limits you write yourself, brute force |
| | 202 | Low and slow | password spraying, patterns in logs |
| | 203 | Two faces | ARP spoofing, the man in the middle |
| | 204 | Half a handshake | SYN floods, half-open connections, SYN cookies |
| | 205 | Listening in | tcpdump, TCP handshakes, passwords in plain text |
| | 206 | Three short stories | reading packet captures, SYN, RST, retransmissions |
| | 207 | The missing seconds | latency, server time, lost packets in captures |
| | 208 | Please wait, my hands are full | TCP window, flow control, slow receivers |
| | 209 | Talkative names | DNS tunnelling, DNS logs, sinkholes |
| | 210 | The heavy bag | flow logs, data volume, exfiltration |
| | 211 | Calling home | outgoing traffic, OUTPUT rules, egress filtering |
| Between networks | 212 | Smaller slices | subnet masks, /26 networks, who is my neighbour |
| | 213 | Room for thirty | planning subnets, choosing a mask |
| | 214 | The same street twice | overlapping networks, checking an address plan |
| | 215 | There and back again | static routes, routers, return paths, traceroute |
| | 216 | A short life | TTL, hop counts, how traceroute works |
| | 217 | Postcards from the road | reading a long traceroute: places, jumps, stars |
| | 218 | Round and round | routing loops, TTL as a safety net |
| | 219 | One address for everyone | NAT for outgoing traffic, masquerade |
| | 220 | One door, many rooms | NAT, port forwarding, masquerading |
| | 221 | Shipping containers | container ports, publishing 8081:80 |
| | 222 | The exception to the rule | longest prefix match, host routes |
| | 223 | One line for many | summary routes, supernets |
| | 224 | Longer, but faster | OSPF, link costs, the cheapest path |
| | 225 | Three networks deep | default gateway, several routers, reading a path |
| | 226 | Plan B | redundant gateways, failover in both directions |
| | 227 | Too big for the tunnel | MTU, packet size, fragmentation |
| | 228 | The front yard | network zones, FORWARD rules, DMZ |
| | 229 | Guests welcome | guest networks, isolation, FORWARD rules |
| | 230 | The stolen road | BGP, route hijacking, who may announce what |
| | 231 | The longer visiting card | BGP paths, prepending, the shortest one wins |
| | 232 | The road into nothing | blackhole routes, defending against floods |
| Data that must not get lost | 233 | Fresh until noon | caches with an expiry time, stale data |
| | 234 | The understudy | replication, failover, promoting a replica |
| | 235 | The copy in the drawer | database backups over the network, restoring |
| | 236 | Sunday, Monday, Tuesday | full, incremental and differential backups |
| | 237 | The waiting line | message queues, workers |
| | 238 | Only one of us | locks, double work, SET NX |
| | 239 | The number on the key | locks that expire, fencing tokens |
| | 240 | All or nothing | transactions, BEGIN and COMMIT |
| | 241 | The last cake | race conditions, checking and changing in one step |
| | 242 | Forty little questions | N+1 queries, round trips add up |
| | 243 | The telephone book | database indexes, EXPLAIN |
| | 244 | Taxis at the station | database connections, connection pools |
| | 245 | There can be only one | unique constraints, letting the database guard the rules |
| | 246 | Same birthday | random IDs, collisions, how long is long enough |
| | 247 | Moving furniture while people live there | database migrations without downtime |
| | 248 | The locked suitcase | encrypting backups, where the key lives |
| | 249 | The missing number | parity, RAID 5, surviving a dead disk |
| | 250 | Page two of the results | pagination, OFFSET and keyset paging |
| | 251 | The postman rings twice | webhooks, repeated deliveries, idempotency |
| | 252 | All at midnight | cache expiry, avalanches, jitter |
| | 253 | The letter that nobody can read | poison messages, dead letter queues |
| | 254 | Which drawer? | sharding, modulo, slots |
| | 255 | One more drawer, and all is moved | consistent hashing, resharding |
| | 256 | The cake that everybody wants | hot keys, uneven load, copies of one entry |
| | 257 | Where is my comment? | replication lag, reading your own writes |
| | 258 | First the diary, then the shelf | write-ahead log, crash recovery |
| | 259 | The account book | event sourcing: storing changes instead of results |
| | 260 | Back from the dead | tombstones, deleting in replicated data |
| | 261 | The tree of fingerprints | Merkle trees, comparing large data with few hashes |
| | 262 | Then cancel the hotel, too | sagas, compensating steps across services |
| | 263 | Who knew what? | vector clocks, concurrent changes |
| | 264 | The answer is already in the drawer | materialised views, calculating ahead of time |
| | 265 | The cake that doesn’t exist | cache penetration, caching a “no” |
| | 266 | Cancelled before it was ordered | messages out of order, sequence numbers |
| | 267 | The same photo, a thousand times | deduplication, addressing by content |
| | 268 | The counter is full | integer limits, running out of numbers |
| | 269 | After you! No, after you! | deadlocks, taking locks in a fixed order |
| | 270 | The forgetful doorman | Bloom filters, false positives, saving lookups |
| | 271 | Two captains | split brain, majority, quorum |
| The bigger internet | 272 | A longer address | IPv6 addresses, AAAA records, brackets |
| | 273 | The other door | IPv6 firewalls, ip6tables, forgotten access |
| | 274 | Half a website | IPv6 troubleshooting, listening on both |
| | 275 | Many spellings | writing IPv6 addresses, shortening, zeros |
| | 276 | The address that knows you | SLAAC, EUI-64, privacy addresses |
| | 277 | Sand on the beach | IPv6 prefixes, /48 and /64, planning without scarcity |
| | 278 | Old letters in new envelopes | NAT64, DNS64, IPv6-only networks |
| Networks at home | 279 | Have you tried turning it off and on again? | why restarts help, and what they hide |
| | 280 | Far or fast | 2.4 and 5 GHz wifi, range against speed |
| | 281 | The speed test says 500 | finding the real bottleneck between you and a server |
| | 282 | The robot voice | jitter, buffers in calls and films |
| | 283 | I’m the printer! | mDNS, .local names, finding devices without a server |
| | 284 | The wake-up call | Wake-on-LAN, magic packets, MAC addresses |
| | 285 | Quiet, please | blocking adverts for a whole home with DNS |
| | 286 | Who made you? | MAC addresses: manufacturers and random ones |
| | 287 | The phone on the train | changing networks, connections tied to addresses, QUIC |
| | 288 | The fridge phones home | traffic of smart devices, allowing only what is needed |
| The workshop | 289 | A website from nothing | writing an nginx server block from an empty file |
| | 290 | IPv6 from nothing | adding IPv6 to an existing website: address, listen, firewall |
| | 291 | A zone from nothing | building a DNS zone: addresses, alias, mail, text, service |
| | 292 | A reception from nothing | building a reverse proxy with two servers, headers and a spare page |
| | 293 | A wall from nothing | writing a complete default-deny firewall |
| | 294 | A bridge from nothing | connecting two networks: routes there and back, and a rule in between |
| | 295 | Short links from nothing | building a link shortener: redirects, a default, a private corner |
| | 296 | An API from nothing | building an API: version, JSON, honest errors, methods |
| | 297 | A guest network from nothing | building an isolated guest network: masquerade and FORWARD rules |
| | 298 | A gatehouse from nothing | building a bastion: one way in, config, firewall |
| | 299 | A watchtower from nothing | building a small monitoring: check, remember, alarm only on change |
| | 300 | A members’ area from nothing | building a protected area: login, IP exception, no caching |
| | 301 | A spare from nothing | building failover: main server, backup, and a test |
| | 302 | A copy shop from nothing | building a caching proxy that hides a slow server |
| | 303 | All the diaries in one place, from nothing | collecting logs from several machines and searching them |
| | 304 | A status page from nothing | building an honest status page on a machine of its own |
| | 305 | A padlock from nothing | own authority, certificate, HTTPS, redirect and HSTS |
| | 306 | A memory from nothing | cache-aside, expiry and clearing, by hand |
| | 307 | Moving house with the database | migrating a database: copy, stop writing, check, switch the name |
| | 308 | The grand opening | building a complete service: network, database, app, front, name and wall |
| Behind the site | 309 | Sharing the load | load balancing, health checks, backends |
| | 310 | Where the data lives | Redis, PostgreSQL, isolated data networks |
| | 311 | Read the diary | access logs, grep, awk, counting |
| | 312 | "It feels slow" | response times, sorting and filtering logs |
| | 313 | Bad gateway | reverse proxy, 502 and 504, error logs |
| | 314 | A friendly sorry | error pages, 502, honest status codes |
| | 315 | Better a no than never | timeouts, failing fast |
| | 316 | Where does the time go? | timing a request step by step |
| | 317 | The impatient boss | timeout chains, retries that multiply, deadlines |
| | 318 | A second job | nginx as a load balancer, upstream |
| | 319 | Yesterday's paper | proxy cache, stale answers during a failure |
| | 320 | Somebody else's page | private pages in a shared cache |
| | 321 | Change the wheel while driving | draining servers, haproxy settings, rolling updates |
| | 322 | The spare tyre | backup servers, health checks |
| | 323 | Back at eight | planned maintenance, 503 and Retry-After |
| | 324 | The canary | weighted load balancing, canary releases |
| | 325 | Two shops, one switch | blue-green deployment, rollback |
| | 326 | The lost basket | sticky sessions, balance source, shared state |
| | 327 | Piece by piece | replacing an old system, routing by path |
| | 328 | Who is it really? | X-Forwarded-For, trusting headers behind a proxy |
| | 329 | Please use the other door | TLS at the proxy, X-Forwarded-Proto, endless redirects |
| | 330 | The light is green | health checks: alive or ready |
| | 331 | Three nines | availability, error budgets, what a promise costs |
| | 332 | Crying wolf | alert fatigue, useful alarms |
| | 333 | The emergency switch | feature flags, kill switches, gradual release |
| | 334 | Twice does no harm | idempotent scripts, checking before changing |
| | 335 | The thermostat | desired state, reconciliation loops |
| | 336 | Only a test | separating test and production environments |
| | 337 | 1.9 is older than 1.10 | version numbers, semantic versioning |
| | 338 | How much may be lost? | RPO and RTO: planning for disaster |
| | 339 | What does a gigabyte cost? | cloud costs, outgoing traffic |
| | 340 | Watertight compartments | bulkheads: separating resources so one fault stays small |
| | 341 | Better to send some home | load shedding, protecting the important requests |
| | 342 | The last ten percent | utilisation and waiting time, why 95 percent is too full |
| | 343 | The dress rehearsal | load tests, finding the limit before the customers do |
| | 344 | Break it yourself | chaos engineering, testing failure on purpose |
| | 345 | One letter in a hundred | sampling logs and traces without losing the errors |
| | 346 | The diary that never ends | log rotation, keeping disks from filling up |
| | 347 | A thousand suspects, ten questions | binary search in troubleshooting, bisecting changes |
| | 348 | A page for three in the morning | runbooks: writing instructions that work under stress |
| | 349 | Explain it to grandma | communicating technical problems in plain words |
| | 350 | Better without stars than without a shop | graceful degradation, optional parts |
| | 351 | A queue needs an end | backpressure, bounded queues |
| | 352 | When silence is the alarm | heartbeats, dead man’s switches for jobs |
| | 353 | Goodbye, unanswered | connection states: TIME-WAIT and CLOSE-WAIT |
| | 354 | The fuse | circuit breakers, failing fast, half-open |
| | 355 | 403: I know you, but no | 401, 403 and 404, and what each one gives away |
| | 356 | 404: this level can’t be found | good error pages, soft 404, moved pages |
| | 357 | 414: a novel on the envelope | long addresses, GET and POST, what belongs in the body |
| | 358 | 415: soup in the letterbox | Content-Type of requests, what an API accepts |
| | 359 | 416: page 900 of 300 | range requests beyond the end, resuming downloads |
| | 360 | 418: I’m a teapot | status code classes, reading codes you do not know |
| | 361 | 422: minus three cakes | validating input, 400 and 422, useful error messages |
| | 362 | 428: first tell me what you saw | required preconditions against lost updates |
| | 363 | 451: not in this country | legal blocks, honest refusals, geoblocking |
| | 364 | A bucket full of tokens | token buckets, bursts and steady rates |
| | 365 | The mileage counter | metrics, counters, rates and resets |
| | 366 | How many waiters? | capacity, Little’s law, headroom |
| | 367 | The shortest queue | least connections, uneven work, head counts |
| | 368 | The full waiting room | the listen backlog, Recv-Q and Send-Q |
| | 369 | The night watch | monitoring, exit codes, checks that lie |
| | 370 | Dear server | SMTP commands, text protocols, forged senders |
| Troubleshooting | 371 | Ping is not the truth | ICMP, TCP checks, false alarms |
| | 372 | Two clocks | comparing logs, time zones, wrong clocks |
| | 373 | The average lies | median, percentiles, outliers in response times |
| | 374 | The stampede | retry storms, backoff, Retry-After |
| | 375 | The torn-out page | edited logs, comparing two witnesses |
| | 376 | One cable too many | switching loops, broadcast storms, STP |
| | 377 | Follow the parcel | request IDs, tracing a request through several machines |
| | 378 | What came first? | timelines, cause and effect, post-mortems |
| | 379 | One in three | configuration drift, intermittent errors |
| | 380 | Everything is on fire | finding faults layer by layer, firewall rules |
| | 381 | It's always DNS | hosts file, firewall and records, all at once |
| | 382 | The day after the move | DNS, routes, firewall and certificate in one chain |
| | 383 | The portal is down | DNS, NAT, firewall, database and packets in one outage |
| | 384 | Grand opening | nginx settings, listening addresses, DNS and firewall together |
| | 385 | The inspection | checking a server before it goes online |
| | 386 | Somebody was here | incident response: evidence, containment, clean-up |
| | 387 | Monday morning | following a phishing attack across four logs |
| | 388 | Inspection day | a complete security check of one server |
| | 389 | Three copies | ransomware, the 3-2-1 rule, untouchable backups |
| | 390 | Almost the right name | software supply chain, typosquatting, pinned checksums |
| | 391 | The poisoned visiting card | log injection, virtual patches, old libraries |
| | 392 | Yes, yes, alright! | MFA fatigue, push bombing, number matching |
| | 393 | The letter that only looks the same | look-alike domain names, punycode |
| | 394 | The same letter once more | replay attacks, nonces and timestamps |
| | 395 | The spy in the picture | tracking pixels in mails and pages |
| | 396 | Followed from shop to shop | third-party cookies, profiles |
| | 397 | Black Friday | several faults under pressure, in the right order |
| | 398 | Who gets up first? | dependencies, start order, cold start |
| | 399 | After the big storm | four faults in a row, from the road to the program |
| | 400 | The empty basket | name, firewall, read-only replica and expiry in one chain |
| | 401 | The last customer | everything you have learned, on one map |
| The case files | 402 | Case 4: the ghost in the network | finding a machine nobody knows |
| | 403 | Case 1: the stolen recipe | following a trail across three machines |
| | 404 | Case 5: two witnesses, two times | correcting clocks before building a timeline |
| | 405 | The hour that happens twice | time zones, daylight saving, storing time in UTC |
| | 406 | Case 3: the false invoice | invoice fraud, comparing mails and accounts |
| | 407 | Case 2: the night caller | beacons, regular traffic to an unknown address |
| | 408 | Case 6: one of five | finding the odd one out by fingerprint |
| | 409 | Case 8: the lunch-break thief | combining three logs to find a stolen session |
| | 410 | Case 7: who switched off the light? | a complete investigation across five machines |
| The help desk | 411 | Ticket 1: works for Kim, not for me | a fault that hits only one address |
| | 412 | Ticket 3: only my computer is wrong | local overrides against DNS |
| | 413 | Ticket 5: “It’s the database” | testing a claim before acting on it |
| | 414 | Ticket 2: small pages work, big ones hang | packet size as the hidden cause |
| | 415 | Ticket 4: my question arrives, but no answer | missing return routes |
| | 416 | Ticket 9: nothing is broken | closing a ticket without a repair |
| | 417 | Ticket 8: “We didn’t change anything!” | finding what changed |
| | 418 | Ticket 7: repaired, and still broken | one symptom, two causes in a row |
| | 419 | Ticket 6: every Monday at nine | finding a pattern in time |
| | 420 | Ticket 10: three tickets before the weekend | priorities, one cause behind several complaints |
| The help desk, second week | 421 | Ticket 12: the internet is gone, the printer works | wrong default gateway |
| | 422 | Ticket 11: I changed the price, but nobody sees it | finding out which layer gives an old answer |
| | 423 | Ticket 13: the secure page loads for ever | redirects to a closed port |
| | 424 | Ticket 14: the database refuses only us | outgoing firewall rules as the cause |
| | 425 | Ticket 15: the wrong shop opens | a proxy that loses the host name |
| | 426 | Ticket 16: works in the office, not at home | inside addresses that leak out |
| | 427 | Ticket 18: every second click fails | one bad server behind a load balancer |
| | 428 | Ticket 17: my order has vanished | two machines writing to different places |
| The help desk, third week | 429 | Ticket 24: 404, but the file is there! | web roots and paths |
| | 430 | Ticket 21: SSH says “refused” | a service that moved to another port |
| | 431 | Ticket 22: “But the rule is there!” | rules that never get their turn |
| | 432 | Ticket 20: the new server is bored | a server that was never put back into service |
| | 433 | Ticket 23: visitors land at the old house | port forwarding to a retired machine |
| | 434 | Ticket 19: every second click takes two seconds | a dead server behind a proxy, hidden by retries |
| | 435 | Ticket 25: the mail never arrives | repairing mail delivery: MX, program, firewall |
| | 436 | Ticket 26: the new porter isn’t on the list | an allow list that still names the old proxy |
| | 437 | Ticket 27: everybody looks the same | access rules behind a proxy, where to check the visitor |
| | 438 | Ticket 28: the wrong shop window | a typo in server_name, falling back to the default server |
| | 439 | Ticket 29: a tight firewall with one wrong number | default deny with a mistyped port |
| | 440 | Ticket 30: only broken on new phones | a wrong AAAA record that only some devices use |
| | 441 | Ticket 31: the answer takes another road | asymmetric routing and connection tracking |
| | 442 | 413: too heavy for the letterbox | upload limits in a chain of servers |
| | 443 | Ticket 26: the right half of the office | a static route that is too precise |
| The help desk, fourth week | 444 | Ticket 27: “forbidden”, says our own shop | index files, a 403 that has nothing to do with rights |
| | 445 | Ticket 31: the page that downloads itself | Content-Type, default_type, pages shown as files |
| | 446 | Ticket 32: five thousand posters | upper and lower case in addresses, printed links |
| | 447 | Ticket 29: the order that became a question | redirecting a POST: 301 against 308 |
| | 448 | Ticket 30: the guard says it’s down | monitoring with HEAD, methods that a server allows |
| | 449 | Ticket 28: the star that answers everything | wildcard DNS records that hide typing errors |
| Exams | 450 | Exam: the toolbox | five questions with grep, awk, sort and sed |
| | 451 | Exam: names | three DNS faults without hints |
| | 452 | Exam: the web | three HTTP faults without hints |
| | 453 | Exam: the traces | reading an access log without hints |
| | 454 | Exam: the wall | three firewall faults without hints |
| | 455 | Exam: the roads | three routing faults without hints |
| | 456 | Exam: the padlock | three certificate faults without hints |
| | 457 | Exam: the stores | three data layer faults without hints |
| | 458 | Exam: the long arm | SSH through a gate, another port, fetching a file |
| | 459 | Exam: many machines | five jobs for a loop, without hints |
| | 460 | Exam: the packets | reachability, size and path without hints |
| | 461 | Exam: the nginx file | four changes to an nginx file without hints |
| | 462 | Exam: the doorman’s list | four firewall jobs without hints |
| | 463 | Exam: the locksmith | four tasks with openssl without hints |
| | 464 | Exam: the night watch | finding and stopping an attacker without hints |
| | 465 | Exam: the notebook | five jobs for Redis without hints |
| | 466 | Exam: the database | five questions to a database without hints |
| | 467 | Exam: the builder | building a service from a description |
| | 468 | Exam: the bigger internet | three IPv6 faults without hints |
| | 469 | The final exam | name, road, wall, web server and store, all without hints |
| | 470 | Level three hundred | a complete outage across six machines |
| Masterpieces | 471 | Masterpiece: the move nobody noticed | moving a website: copy, test, switch, redirect, switch off |
| | 472 | Masterpiece: five holes | hardening a server and proving each step |
| | 473 | Masterpiece: three floors | building a layered network with a router and least privilege |
| | 474 | Masterpiece: the attack is happening now | detecting, stopping and cleaning up a live attack |
| | 475 | Masterpiece: two offices, one company | joining two sites: routes, names, firewall, one shared store |
| | 476 | Masterpiece: the last night shift | seven faults, all layers, no hints |
| | 477 | Level 400: the journey of one click | one request from the name to the store and back |
| | 478 | The last hop | a treasure hunt through four networks |

</details>

### Score

Each level is worth 100 points, shared equally by its tasks. **Give me a hint** is free: it names the program to use and what it
does, and a second click explains the options. **Show the command** gives you the whole command, and that task then counts 60%. **New attempt** starts the level at 0 with fresh machines. Your best attempt always counts.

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
  `docker volume rm netgame-guide-home` (after `lasthop stop`), or type `/logout` in the window.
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

Write two texts for each task. `ask` is the instruction, and the player sees it first: say what to do, and name the addresses,
files and options needed, but don't write the command itself. `about` is the explanation, and it appears once the task is done:
say what the output means and why it matters. Early teaching levels can leave out `ask`; then `about` is shown from the start.

A machine can start with more than services: `firewall` (`drop` ports, iptables `rules`, `policy`), `routes`, `hosts`
(lines in /etc/hosts), `files`, `mtu`, `proxy`, `backends` (haproxy), `tls: expired`, `login`, `limit` and `chatter`. A file
`/etc/nginx/conf.d/site.conf` under `files` replaces the built-in website: Docker runs it with the real nginx, and
`server/src/sources/simNginx.ts` understands the common settings. MX and TXT records go in `dns_extra`. The fields are described in
`server/src/level.ts`.

`npm test` plays the
level in the simulator. It checks that every task's `command` completes it, that none is done early, and that every task says what
to do without giving the command away.

## Docker mode

`npm run dev:docker` runs the server on real containers with hot reload on http://localhost:5173. Build the machine image first
(`lasthop start` does it, and rebuilds it when `docker/machine/` changes).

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
