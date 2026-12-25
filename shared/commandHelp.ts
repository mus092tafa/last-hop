// Explains a command line part by part: what the program does, and what each option and
// argument means and why it's there. Used by the tutor (after you run a command) and by the
// goals panel (before you run it). Only covers the tools the game's machines have.
import { lookupService } from './services.ts';

export interface CommandPart {
  /** As typed, e.g. "-h db-01". */
  text: string;
  meaning: string;
}

export interface CommandHelp {
  tool: string;
  summary: string;
  parts: CommandPart[];
  /** Same tool + same options (values ignored): the tutor explains each signature once. */
  signature: string;
}

interface Opt {
  /** Name of the value it takes, if any ("host", "seconds"). */
  value?: string;
  help: (v: string) => string;
}

interface Tool {
  summary: string;
  opts: Record<string, Opt>;
  args?: (args: string[]) => string[];
}

function portName(port: string | number) {
  const svc = lookupService(Number(port));
  return svc.category === 'unknown' ? '' : ` (the usual port for ${svc.name})`;
}

function hostHelp(host: string) {
  return /^\d+\.\d+\.\d+\.\d+$/.test(host)
    ? `the machine to talk to, given as an IP address, so no DNS lookup is needed.`
    : `the machine to talk to. It's a name, so it's first turned into an IP address by DNS.`;
}

function urlHelp(raw: string, tool: string) {
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw);
  let url: URL;
  try {
    url = new URL(hasScheme ? raw : `http://${raw}`);
  } catch {
    return 'the address to fetch.';
  }
  const scheme = url.protocol.replace(':', '');
  const def = scheme === 'https' ? '443' : scheme === 'http' ? '80' : '';
  return `the URL to fetch, read left to right: ${[
    hasScheme ? `\`${scheme}://\` is the protocol` : `there's no protocol, so ${tool} assumes \`http://\``,
    `\`${url.hostname}\` is the machine (DNS turns it into an IP)`,
    url.port
      ? `\`:${url.port}\` is the port, given explicitly${portName(url.port)}`
      : `no port is written, so the default for ${scheme} is used: ${def}${portName(def)}`,
    `\`${url.pathname}\` is the path of the page on that server${url.pathname === '/' ? ' (`/` is the home page)' : ''}`,
  ].join(' · ')}.`;
}

const TOOLS: Record<string, Tool> = {
  ssh: {
    summary: 'SSH opens an encrypted remote shell on another machine (port 22 by default). Everything you type afterwards runs *there*, until you type `exit`.',
    opts: {
      '-p': { value: 'port', help: (v) => `connect to port ${v} instead of the default 22.` },
      '-l': { value: 'user', help: (v) => `log in as user \`${v}\` (same as writing \`${v}@host\`).` },
      '-i': { value: 'file', help: (v) => `use the private key in \`${v}\` to prove who you are.` },
      '-v': { help: () => 'verbose: print every step of the connection. Handy for seeing *why* a login fails.' },
      '-J': { value: 'host', help: (v) => `jump: connect to ${v} first and hop through it (the network-crossing trick, in one command).` },
      '-f': { help: () => 'go to the background once connected, so you get your prompt back.' },
      '-N': { help: () => "don't start a shell, only keep the connection open (used for tunnels)." },
      '-R': { value: 'spec', help: (v) => `remote port forward (${v}): a port on the *other* machine is tunnelled back to a port that this machine can reach.` },
      '-D': { value: 'port', help: (v) => `open a SOCKS proxy on port ${v} here. Programs that use it reach the network as if they ran on the other machine.` },
      '-L': { value: 'spec', help: (v) => `local port forward (${v}): a port on this machine is tunnelled through SSH to a port on the other side.` },
      '-o': { value: 'option', help: (v) => `set an SSH option (\`${v}\`).` },
    },
    args: ([dest, ...cmd]) => {
      if (!dest) return [];
      const [user, host] = dest.includes('@') ? dest.split('@') : [null, dest];
      const out = [
        user
          ? `log in to \`${host}\` as user \`${user}\` (the part before \`@\` is the account on the other machine).`
          : `the machine to log in to. There's no \`user@\` in front, so ssh uses the same username you have here.`,
      ];
      if (cmd.length) out.push('a command to run over there. ssh runs it, prints the output and disconnects, instead of giving you a shell.');
      return out;
    },
  },
  curl: {
    summary: 'curl sends one request to a server and prints the answer. For a web page: open a connection, ask for the page, get it, close. That is why its line on the map only flashes.',
    opts: { '-A': { value: 'name', help: (v) => `give your browser the name ${v}.` }, '--cert': { value: 'file', help: (v) => `show this certificate: it says who *you* are (${v}).` }, '--key': { value: 'file', help: (v) => `the secret key that belongs to your certificate (${v}).` }, 
      '-s': { help: () => 'silent: hide the progress bar and error messages.' },
      '-S': { help: () => 'show errors even when `-s` hides everything else.' },
      '-v': { help: () => 'verbose: show the whole conversation: the DNS lookup, the TCP connection, then the HTTP request and response headers.' },
      '-I': { help: () => 'only ask for the headers (status code and metadata), not the page itself.' },
      '-i': { help: () => 'print the response headers before the page.' },
      '-L': { help: () => 'follow redirects: if the server says "it moved", go there.' },
      '-k': { help: () => "don't check the HTTPS certificate (OK for tests, unsafe for real sites)." },
      '-o': { value: 'file', help: (v) => `save the answer to \`${v}\` instead of printing it${v === '/dev/null' ? ' (`/dev/null` throws it away)' : ''}.` },
      '-m': { value: 'seconds', help: (v) => `give up after ${v} seconds. Without it, curl waits about two minutes when a firewall swallows the packets silently.` },
      '--max-time': { value: 'seconds', help: (v) => `give up after ${v} seconds. Without it, curl waits about two minutes when a firewall swallows the packets silently.` },
      '-u': { value: 'login', help: () => 'log in with this name and password (`name:password`).' },
      '--socks5-hostname': { value: 'proxy', help: (v) => `go through the SOCKS proxy at ${v}, and let the proxy look up the name too.` },
      '-c': { value: 'file', help: (v) => `save the cookies you get in ${v} (the "cookie jar").` },
      '-b': { value: 'cookies', help: (v) => `send cookies: from a file, or written as name=value (${v}).` },
      '-r': { value: 'range', help: (v) => `only ask for these bytes (${v}).` },
      '-C': { value: 'offset', help: () => 'continue a download. `-` means: look at the file and go on where it ends.' },
      '-O': { help: () => 'save it in a file with the same name as on the server.' },
      '-f': { help: () => 'fail: treat status 400 and higher as an error.' },
      '-4': { help: () => 'only use IPv4.' },
      '-6': { help: () => 'only use IPv6.' },
      '--max-redirs': { value: 'count', help: (v) => `follow at most ${v} redirects.` },
      '--etag-save': { value: 'file', help: (v) => `keep the page's ETag (its fingerprint) in ${v}.` },
      '--etag-compare': { value: 'file', help: (v) => `only send the page if its ETag differs from the one in ${v}.` },
      '--resolve': { value: 'name:port:address', help: (v) => `use this address for the name, only for this request (${v}).` },
      '--socks5': { value: 'proxy', help: (v) => `go through the SOCKS proxy at ${v}, but look up the name here first.` },
      '--tls-max': { value: 'version', help: (v) => `behave like an old program that knows no TLS newer than ${v}.` },
      '--cacert': { value: 'file', help: (v) => `trust the certificate authority in \`${v}\` when checking the server's certificate.` },
      '--connect-timeout': { value: 'seconds', help: (v) => `give up if the connection isn't open after ${v} seconds.` },
      '-X': { value: 'method', help: (v) => `use the HTTP method ${v} instead of GET.` },
      '-H': { value: 'header', help: (v) => `send the extra header \`${v}\`.` },
      '-d': { value: 'data', help: () => 'send this data in the request body (makes it a POST).' },
      '-w': { value: 'format', help: () => 'print extra information after the transfer (e.g. `%{http_code}` = the status code).' },
    },
    args: (args) => args.map((a) => urlHelp(a, 'curl')),
  },
  wget: {
    summary: 'wget downloads a file from a web server and saves it to disk.',
    opts: {
      '-q': { help: () => 'quiet: print nothing.' },
      '-O': { value: 'file', help: (v) => `save to \`${v}\`${v === '-' ? ' (`-` means print it instead)' : ''}.` },
      '-T': { value: 'seconds', help: (v) => `give up after ${v} seconds.` },
    },
    args: (args) => args.map((a) => urlHelp(a, 'wget')),
  },
  ping: {
    summary: 'ping sends ICMP "echo request" packets and waits for "echo replies". It checks that a machine is reachable at all. ICMP has no ports, so it says nothing about which services run there.',
    opts: {
      '-c': { value: 'count', help: (v) => `stop after ${v} packet${v === '1' ? '' : 's'}. Without it, ping runs until you press Ctrl+C.` },
      '-i': { value: 'seconds', help: (v) => `wait ${v} seconds between packets (default 1).` },
      '-W': { value: 'seconds', help: (v) => `wait at most ${v} seconds for each reply.` },
      '-w': { value: 'seconds', help: (v) => `stop after ${v} seconds in total.` },
      '-s': { value: 'bytes', help: (v) => `put ${v} bytes of data in each packet. Headers add 28 bytes, so the packet is ${Number(v) + 28} bytes long.` },
      '-t': { value: 'hops', help: (v) => `let the packet live for ${v} hop${v === '1' ? '' : 's'}. Each router takes one away.` },
      '-M': { value: 'strategy', help: (v) => (v === 'do' ? "`do` forbids routers to cut the packet into pieces, so a packet that's too big fails." : `packet cutting strategy: ${v}.`) },
      '-q': { help: () => 'quiet: only print the summary at the end.' },
    },
    args: ([host]) => (host ? [hostHelp(host)] : []),
  },
  nc: {
    summary: 'netcat opens a raw TCP connection to a port (or UDP with `-u`). With `-z` it only checks whether the port is open, which makes it a tiny port scanner.',
    opts: {
      '-z': { help: () => "zero-I/O: connect, then hang up straight away. It's a check that the port is open." },
      '-v': { help: () => 'verbose: say whether the connection succeeded ("succeeded" / "refused").' },
      '-u': { help: () => 'use UDP instead of TCP.' },
      '-w': { value: 'seconds', help: (v) => `give up after ${v} seconds.` },
      '-l': { help: () => 'listen: be the server and wait for someone to connect.' },
      '-p': { value: 'port', help: (v) => `use port ${v}.` },
    },
    args: ([host, port]) => [
      ...(host ? [hostHelp(host)] : []),
      ...(port ? [`the port to try${portName(port)}.`] : []),
    ],
  },
  telnet: {
    summary: 'telnet opens a plain-text TCP connection to a port. Today it is mostly used to test whether a port answers.',
    opts: {},
    args: ([host, port]) => [
      ...(host ? [hostHelp(host)] : []),
      ...(port ? [`the port to connect to${portName(port)}. Without it telnet uses 23.`] : []),
    ],
  },
  psql: {
    summary: "psql is PostgreSQL's command-line client. It connects to a database server (port 5432) and lets you type SQL. `\\q` quits.",
    opts: {
      '-h': {
        value: 'host',
        help: (v) => `**host**: the machine the database server runs on. Without \`-h\`, psql looks for a database on *this* machine (through a local socket file, not the network), and there isn't one here. So \`-h ${v}\` is what makes psql go over the network to ${v}, port 5432.`,
      },
      '-U': {
        value: 'user',
        help: (v) => `**user**: the database account to log in as. \`${v}\` is a PostgreSQL role. Database accounts are separate from Linux accounts, so this isn't your Linux login. Without \`-U\`, psql would try a role named after your Linux username, which doesn't exist on the server.`,
      },
      '-d': { value: 'database', help: (v) => `**database**: which database on the server to open (\`${v}\`). Without \`-d\`, psql opens the database with the same name as the user.` },
      '-p': { value: 'port', help: (v) => `connect to port ${v} instead of 5432.` },
      '-c': { value: 'sql', help: (v) => `run this one SQL command (\`${v}\`), print the result and quit, instead of opening the \`=>\` prompt.` },
      '-f': { value: 'file', help: (v) => `run all SQL commands in the file ${v}.` },
      '-l': { help: () => 'list the databases on the server and quit.' },
      '-W': { help: () => 'ask for a password before connecting.' },
    },
    args: ([db, user]) => [
      ...(db ? [`the database to open (\`${db}\`), same as \`-d ${db}\`.`] : []),
      ...(user ? [`the user to log in as (\`${user}\`), same as \`-U ${user}\`.`] : []),
    ],
  },
  pg_dump: {
    summary: 'pg_dump writes a whole PostgreSQL database as text: the commands that would build it again.',
    opts: { '-h': { value: 'host', help: (v) => `the machine the database runs on (${v}).` }, '-U': { value: 'user', help: (v) => `log in to the database as ${v}.` }, '--inserts': { help: () => 'write the rows as ordinary INSERT commands, which are easier to read.' } },
    args: () => [],
  },
  'redis-cli': {
    summary: 'redis-cli sends commands to a Redis server (port 6379), a fast store that keeps its data in memory.',
    opts: { '-a': { value: 'password', help: (v) => `log in with this password.` }, 
      '-h': { value: 'host', help: (v) => `the machine Redis runs on (${v}). Without it, redis-cli tries this machine.` },
      '-p': { value: 'port', help: (v) => `connect to port ${v} instead of 6379.` },
    },
    args: ([cmd, ...rest]) => {
      const verbs: Record<string, string> = { ping: 'ask if the server is alive; it answers `PONG`.', set: 'store a value under a name.', get: 'read the value stored under a name.', incr: 'add 1 to a number and return the result.', keys: 'list the names that match a pattern.' };
      return [...(cmd ? [verbs[cmd.toLowerCase()] ?? 'the Redis command to run.'] : []), ...rest.map((_, i) => (i === 0 ? 'the name (key).' : 'the value.'))];
    },
  },
  sleep: { summary: 'sleep does nothing for some seconds. `;` starts the next command afterwards.', opts: {}, args: (args) => args.map((a) => (/^\d/.test(a) ? `how many seconds (${a.replace(';', '')}).` : 'part of the next command.')) },
  scp: {
    summary: 'scp copies files between machines through SSH. A place on another machine is written as host:/path.',
    opts: { '-r': { help: () => 'copy a whole folder.' }, '-J': { value: 'host', help: (v) => `jump: go through ${v} first.` }, '-i': { value: 'file', help: (v) => `use the private key in ${v}.` } },
    args: (args) => args.map((a, i) => `${i ? 'where the copy goes' : 'the file to copy'}${a.includes(':') ? ` (on ${a.split(':')[0]})` : ' (on this machine)'}.`),
  },
  chmod: { summary: 'chmod changes who may read, write or start a file.', opts: {}, args: (args) => args.map((a, i) => (i ? 'the file.' : `${a}: one digit each for the owner, the group and everybody else. 4 is read, 2 is write, 1 is start.`)) },
  sshd: { summary: 'sshd is the server side of SSH.', opts: { '-T': { help: () => 'print every setting that is in force.' }, '-t': { help: () => 'check the settings for mistakes.' } }, args: () => [] },
  base64: { summary: 'base64 writes any data with 64 harmless characters. It is a disguise, not a lock: everybody can turn it back.', opts: { '-d': { help: () => 'turn it back into the original.' }, '-w': { value: 'width', help: (v) => (v === '0' ? 'everything in one line.' : `a new line after ${v} characters.`) } }, args: (args) => args.map((a) => `the file ${a}.`) },
  'ssh-keyscan': {
    summary: 'ssh-keyscan asks a machine for its public host key: the face by which SSH recognises a server.',
    opts: { '-t': { value: 'type', help: (v) => `only keys of the kind ${v}.` } },
    args: (args) => args.map(() => 'the machine to ask.'),
  },
  'ssh-keygen': {
    summary: 'ssh-keygen makes a pair of SSH keys: a private one that stays with you, and a public one (.pub) for the servers.',
    opts: {
      '-t': { value: 'type', help: (v) => `the kind of key. ${v} is modern and short.` }, '-f': { value: 'file', help: (v) => `the file of the private key (${v}).` }, '-C': { value: 'comment', help: (v) => `a name to recognise it by (${v}).` },
      '-N': { value: 'password', help: () => "the password for the key file. '' means none." }, '-q': { help: () => 'quiet.' }, '-l': { help: () => 'show the fingerprint of a key.' }, '-R': { value: 'name', help: (v) => `forget the known key of ${v}.` },
    },
    args: (args) => args.map((a) => (a.includes('/') ? `the file ${a}.` : 'an argument for ssh-keygen.')),
  },
  diff: { summary: "diff compares two files and prints the lines that aren't equal. `<` is from the first file, `>` from the second. It prints nothing when they are the same.", opts: {}, args: (args) => args.map((_, i) => (i ? 'the second file.' : 'the first file.')) },
  mkdir: { summary: 'mkdir makes a folder.', opts: { '-p': { help: () => "also make the folders above it, and don't complain if it exists." } }, args: (args) => args.map((a) => `the new folder ${a}.`) },
  od: { summary: 'od shows the bytes of a text as numbers.', opts: { '-An': { help: () => 'leave out the line numbers.' }, '-tx1': { help: () => 'one byte at a time, in hexadecimal.' } }, args: (args) => args.map((a) => `the file ${a}.`) },
  sha256sum: { summary: "sha256sum calculates a file's fingerprint. If one single letter changes, the fingerprint is completely different.", opts: { '-c': { help: () => 'check files against a list of fingerprints.' } }, args: (args) => args.map((a) => `the file (${a}).`) },
  nginx: { summary: 'nginx is the web server. You normally start it as a service; by hand it can check its settings.', opts: { '-t': { help: () => "test the settings, don't start." }, '-s': { value: 'signal', help: (v) => `send a message to the running nginx (${v}).` } } },
  sort: {
    summary: 'sort puts lines in order.',
    opts: { '-V': { help: () => "compare as version numbers, so 1.10 comes after 1.9." },  '-n': { help: () => 'compare as numbers, so 9 comes before 10.' }, '-r': { help: () => 'reverse the order.' }, '-u': { help: () => 'show equal lines only once.' }, '-k': { value: 'column', help: (v) => `sort by column ${v}.` } },
    args: (args) => args.map((a) => (a.startsWith('/') ? `the file to read (${a}).` : 'part of the next program in the pipe.')),
  },
  uniq: { summary: 'uniq removes equal lines that stand next to each other. So sort them first.', opts: { '-c': { help: () => 'write in front of each line how often it was there.' }, '-d': { help: () => 'only lines that are there more than once.' } }, args: (args) => args.map(() => 'the file to read.') },
  tee: { summary: 'tee writes what it is given into a file, and shows it too. With `sudo` it can write to files that belong to root.', opts: { '-a': { help: () => 'add it to the end of the file instead of replacing it.' } }, args: (args) => args.map((a) => `the file to write (${a}).`) },
  tr: { summary: 'tr changes or removes single characters.', opts: { '-d': { value: 'characters', help: (v) => `remove these characters (\`${v}\`${v === '\\n' ? ' is the end of a line' : ''}).` } }, args: (args) => args.map(() => 'the characters.') },
  'iptables-save': { summary: 'iptables-save prints all firewall rules in a form that iptables-restore can read again.', opts: { '-t': { value: 'table', help: (v) => `only the ${v} table.` } }, args: () => [] },
  'iptables-restore': { summary: 'iptables-restore replaces the firewall rules with the ones in a file.', opts: {}, args: (args) => args.map(() => 'the file with the saved rules.') },
  cut: {
    summary: 'cut takes one piece out of every line.',
    opts: { '-c': { value: 'characters', help: (v) => `which characters to keep (${v}).` },  '-d': { value: 'character', help: (v) => `the character between the pieces (\`${v}\`).` }, '-f': { value: 'number', help: (v) => `which piece to keep (number ${v}).` } },
    args: (args) => args.map((a) => (a.startsWith('/') ? `the file to read (${a}).` : 'part of the next program in the pipe.')),
  },
  haproxy: { summary: 'haproxy is the load balancer. You normally start it as a service; by hand it can check its settings.', opts: { '-c': { help: () => "only check the settings, don't start." }, '-f': { value: 'file', help: (v) => `the settings file (${v}).` } } },
  pkill: { summary: 'pkill stops programs by name.', opts: { '-f': { help: () => 'compare with the whole command line, not only the name.' } }, args: (args) => args.map((a) => `the text to look for (\`${a}\`).`) },
  printf: { summary: 'printf prints text exactly as you write it. `\\r\\n` is the line ending that network protocols such as SMTP and HTTP use.', opts: {}, args: (args) => args.map(() => 'the text.') },
  openssl: {
    summary: 'openssl is the toolbox for certificates and encryption. `openssl s_client` opens a TLS connection, `openssl x509` reads a certificate.',
    opts: {
      '-connect': { value: 'host:port', help: (v) => `the server to connect to (${v}).` },
      '-in': { value: 'file', help: (v) => `read the certificate from ${v}.` },
      '-x509': { help: () => 'make a finished certificate, signed by its own key.' },
      '-newkey': { value: 'type', help: (v) => `make a new key as well (${v}).` },
      '-sign': { value: 'key', help: (v) => `sign the file with this secret key (${v}).` },
      '-verify': { value: 'key', help: (v) => `check a signature with this public key (${v}).` },
      '-signature': { value: 'file', help: (v) => `the signature to check (${v}).` },
      '-pass': { value: 'password', help: () => 'the password: `pass:` and then the word.' },
      '-subject': { help: () => 'print whom it is for.' },
      '-issuer': { help: () => 'print who signed it.' },
      '-hex': { help: () => 'write it with the digits 0-9 and a-f.' },
      '-algorithm': { value: 'name', help: (v) => `which kind of key (${v}).` },
      '-aes-256-cbc': { help: () => 'the way to encrypt: AES with a 256-bit key.' },
      '-pbkdf2': { help: () => 'make guessing the password slow.' },
      '-k': { value: 'password', help: () => 'the password.' },
      '-d': { help: () => 'decrypt.' },
      '-servername': { value: 'name', help: (v) => `say that you want to visit ${v}. One machine can have certificates for many names.` },
      '-pubkey': { help: () => 'print the public key inside the certificate.' },
      '-pubout': { help: () => 'print the public half of the key.' },
      '-ext': { value: 'name', help: (v) => `print this extra field (${v}).` },
      '-req': { help: () => 'the input is a request that somebody wants signed.' },
      '-CA': { value: 'file', help: (v) => `the certificate of the authority that signs (${v}).` },
      '-CAkey': { value: 'file', help: (v) => `the secret key of the authority (${v}).` },
      '-CAcreateserial': { help: () => 'start counting the certificates that this authority signs.' },
      '-copy_extensions': { value: 'how', help: () => 'take the names over from the request.' },
      '-nodes': { help: () => "don't protect the key file with a password, so nginx can read it." },
      '-days': { value: 'days', help: (v) => `valid for ${v} days.` },
      '-subj': { value: 'name', help: (v) => `whom the certificate is for (${v}).` },
      '-addext': { value: 'text', help: (v) => `more details (${v}). Browsers read the names here.` },
      '-keyout': { value: 'file', help: (v) => `where the secret key goes (${v}).` },
      '-out': { value: 'file', help: (v) => `where the certificate goes (${v}).` },
      '-sha256': { help: () => 'use the SHA-256 method.' },
      '-hmac': { value: 'key', help: (v) => `mix the secret key (${v}) into the sum. Without the key, nobody can make the same one.` },
      '-noout': { help: () => "don't print the certificate's code itself." },
      '-dates': { help: () => 'print from when until when it is valid.' },
      '-checkend': { value: 'seconds', help: (v) => `will it still be valid in ${v} seconds?` },
      '-CAfile': { value: 'file', help: (v) => `the authorities that you trust (${v}).` },
      '-untrusted': { value: 'file', help: (v) => `certificates in between, that may help to build the chain (${v}).` },
      '-enddate': { help: () => 'print the last day it is valid.' },
    },
    args: (args) => args.map((a) => (a === 'x509' ? 'read a certificate (X.509 is the name of the format).' : a === 's_client' ? 'act as a TLS client.' : a === 'req' ? 'make a request for a certificate (or, with -x509, a finished one).' : a === 'rand' ? 'random numbers.' : a === 'genpkey' ? 'make a new secret key.' : a === 'enc' ? 'encrypt or decrypt a file.' : a === 'pkey' ? 'read a private key.' : a === 'dgst' ? 'digest: make a short sum of the text.' : 'an argument for openssl.')),
  },
  nmap: {
    summary: 'nmap tries to connect to many ports of a machine and lists the ones that answer. Only scan machines that you own or may test.',
    opts: {
      '-p': { value: 'ports', help: (v) => (v === '-' ? 'try all 65535 ports. Without it, nmap only tries the 1000 most common ones.' : `only try these ports: ${v}.`) },
      '-p-': { help: () => 'try all 65535 ports. Without it, nmap only tries the 1000 most common ones.' },
      '-Pn': { help: () => "don't check first whether the machine is up." },
    },
    args: (args) => args.map((a) => hostHelp(a)),
  },
  getent: {
    summary: 'getent asks for a name in the same way as ordinary programs do: first the file /etc/hosts, then DNS. (dig skips the file.)',
    opts: {},
    args: (args) => args.map((_, i) => (i ? 'the name to look up.' : 'the kind of entry to look for: host names.')),
  },
  cat: { summary: 'cat prints a file.', opts: {}, args: (args) => args.map(() => 'the file to print.') },
  cp: { summary: 'cp copies a file.', opts: {}, args: (args) => args.map((_, i) => (i ? 'where the copy goes. An existing file is replaced.' : 'the file to copy.')) },
  mv: { summary: 'mv moves a file, or gives it another name.', opts: {}, args: (args) => args.map((_, i) => (i ? 'its new place.' : 'the file to move.')) },
  wc: { summary: 'wc counts lines, words and letters.', opts: { '-l': { help: () => 'count only the lines.' }, '-w': { help: () => 'count only the words.' }, '-c': { help: () => 'count only the bytes.' } }, args: (args) => args.map((a) => `the file to count (${a}).`) },
  rm: { summary: 'rm deletes a file. There is no way back.', opts: { '-r': { help: () => 'a folder, with everything in it.' }, '-f': { help: () => 'ask nothing, and accept it if the file is already gone.' } }, args: (args) => args.map(() => 'the file to delete.') },
  ls: { summary: 'ls lists the files in a folder.', opts: { '-l': { help: () => 'long: with owner, size and date.' } }, args: (args) => args.map(() => 'the folder.') },
  tail: {
    summary: 'tail prints the end of a file. New lines of a log are added at the end, so this shows what happened last.',
    opts: { '-c': { value: 'count', help: (v) => `print the last ${v} characters.` },  '-n': { value: 'count', help: (v) => `print the last ${v} lines.` }, '-f': { help: () => 'keep going: print new lines as they arrive. Stop with Ctrl+C.' } },
    args: (args) => args.map(() => 'the file to read.'),
  },
  head: { summary: 'head prints the beginning of a file.', opts: { '-c': { value: 'count', help: (v) => `print the first ${v} characters.` },  '-n': { value: 'count', help: (v) => `print the first ${v} lines.` } }, args: (args) => args.map(() => 'the file to read.') },
  grep: {
    summary: 'grep prints only the lines that contain a text.',
    opts: { '-E': { help: () => "allow patterns with \"or\" (`|`), brackets and `+`." }, '-F': { help: () => "take the text literally: dots, stars and brackets are only characters." }, '-e': { value: 'text', help: (v) => `look for ${v}. With several \`-e\`, a line needs only one of them.` }, '-n': { help: () => "print the line numbers as well." }, '-o': { help: () => "print only the part that matches, not the whole line." }, '-l': { help: () => "print only the names of the files that contain it." }, '-h': { help: () => "don't print the file names." }, '-q': { help: () => "print nothing: only say whether it was found (for `&&` and `||`)." }, 
      '-c': { help: () => 'count the lines instead of printing them.' },
      '-v': { help: () => "the other way round: lines that don't contain it." },
      '-i': { help: () => 'treat upper and lower case as the same.' },
    },
    args: (args) => args.map((a, i) => (i ? 'the file to search.' : `the text to look for (\`${a}\`).`)),
  },
  awk: { summary: "awk works on columns. `{print $1}` prints the first word of every line; a condition in front, like `$9 == 500`, picks the lines.", opts: {}, args: (args) => args.map((_, i) => (i ? 'the file to read.' : 'what to do with every line.')) },
  sed: { summary: "sed changes text line by line: `s/old/new/` replaces, `/text/d` deletes lines.", opts: { '-e': { value: 'change', help: (v) => `one change. Write \`-e\` before each when there are several.` }, '-n': { help: () => "print nothing by itself, only what you ask for with `p`." },  '-i': { help: () => 'change the file itself instead of printing the result.' } }, args: (args) => args.map((_, i) => (i ? 'the file to read.' : 'the change to make.')) },
  tcpdump: {
    summary: 'tcpdump prints the packets that pass a network card, as they pass. It needs administrator rights, because it shows everything.',
    opts: {
      '-n': { help: () => 'numeric: show addresses and ports, without looking up names.' },
      '-c': { value: 'count', help: (v) => `stop after ${v} packets. Without it, tcpdump runs until you press Ctrl+C.` },
      '-i': { value: 'interface', help: (v) => `listen on the network card ${v}.` },
      '-A': { help: () => 'print the contents of each packet as text. Only useful when they aren\'t encrypted.' },
      '-v': { help: () => 'verbose: show more details of each packet.' },
    },
    args: (args) => args.map((a, i) =>
      a === 'port' ? 'filter: only packets from or to the port that follows.'
      : a === 'host' ? 'filter: only packets of the machine that follows.'
      : a === 'src' ? 'filter: look at the sender only.'
      : a === 'dst' ? 'filter: look at the receiver only.'
      : a === 'tcp' || a === 'udp' || a === 'icmp' ? `filter: only ${a.toUpperCase()} packets.`
      : args[i - 1] === 'port' ? `the port${portName(a)}.` : args[i - 1] === 'host' ? 'the address of that machine.' : 'part of the filter.'),
  },
  traceroute: {
    summary: 'traceroute shows each router a packet passes on its way. It sends packets that may only travel 1 hop, then 2, and so on, and notes who sends them back.',
    opts: { '-q': { value: 'count', help: (v) => `send ${v} packets to each router.` }, 
      '-n': { help: () => 'numeric: show addresses, without looking up names.' },
      '-w': { value: 'seconds', help: (v) => `wait at most ${v} second${v === '1' ? '' : 's'} for each answer. No answer shows as \`*\`.` },
      '-m': { value: 'hops', help: (v) => `stop after ${v} hops.` },
    },
    args: ([host]) => (host ? [hostHelp(host)] : []),
  },
  ipcalc: {
    summary: 'ipcalc does subnet arithmetic: from an address and a prefix length it works out the network, its first and last address, and how many machines fit.',
    opts: {},
    args: ([a]) => (a ? [`the address, and after the \`/\` how many of its 32 bits name the network. The remaining ${32 - Number(a.split('/')[1] ?? 24)} bits number the machines.`] : []),
  },
  echo: { summary: 'echo prints the text you give it. With `|` the text goes to the next program: `base64 -d` turns Base64 back into the original.', opts: { '-n': { help: () => "don't end the line." }, '-e': { help: () => "understand signs like `\\n`." }, }, args: (args) => args.map(() => 'the text to print.') },
  iptables: {
    summary: "iptables shows and changes the machine's firewall rules. Packets are checked against the rules from top to bottom.",
    opts: { '-I': { value: 'chain', help: (v) => `insert a rule at the top of the ${v} chain, or at the number that follows.` }, '-S': { help: () => "show the rules the way you would type them." }, '-F': { help: () => "delete all rules (of the chain named after it)." }, '-o': { value: 'interface', help: (v) => `only packets that leave through ${v}.` }, '--sport': { value: 'port', help: (v) => `only packets coming *from* port ${v}.` }, 
      '-t': { value: 'table', help: (v) => `use the ${v} table${v === 'nat' ? ': the rules that rewrite addresses' : ''}.` },
      '-N': { value: 'chain', help: (v) => `make a new chain of your own, called ${v}.` },
      '-P': { value: 'chain', help: (v) => `set the policy of the ${v} chain: what happens to packets that no rule matches.` },
      '-i': { value: 'interface', help: (v) => (v === 'lo' ? 'only packets from `lo`, the loopback: the machine talking to itself.' : `only packets that came in on ${v}.`) },
      '-m': { value: 'module', help: (v) => (v === 'conntrack' ? 'use connection tracking: the firewall remembers which connections exist.' : `use the extra match \`${v}\`.`) },
      '--ctstate': { value: 'states', help: () => '`ESTABLISHED` and `RELATED` mean packets of a connection that was already allowed, such as answers.' },
      '-R': { value: 'chain', help: (v) => `replace a rule in the ${v} chain. The number after it says which one.` },
      '-s': { value: 'source', help: (v) => `only packets that come from ${v}.` },
      '-d': { value: 'destination', help: (v) => `only packets that go to ${v}.` },
      '--line-numbers': { help: () => 'number the rules, so you can replace or delete one by its number.' },
      '--to-ports': { value: 'port', help: (v) => `send the packets to port ${v} on this same machine.` },
      '--to-destination': { value: 'address', help: (v) => `send the packets to ${v} instead.` },
      '-L': { help: () => 'list the rules (of the chain named after it).' },
      '-n': { help: () => 'numeric: show addresses and port numbers without looking up names.' },
      '-v': { help: () => 'more details: also count the packets that each rule matched.' },
      '-Z': { help: () => 'set the counters back to zero.' },
      '-A': { value: 'chain', help: (v) => `append a rule to the ${v} chain.` },
      '-D': { value: 'chain', help: (v) => `delete the matching rule from the ${v} chain${v === 'INPUT' ? ' (incoming traffic)' : ''}.` },
      '-p': { value: 'protocol', help: (v) => `only packets of this protocol (${v}).` },
      '--dport': { value: 'port', help: (v) => `only packets going to port ${v}${portName(v)}.` },
      '-j': { value: 'target', help: (v) => `what happens to them: ${({ DROP: '`DROP` throws them away without an answer', REJECT: '`REJECT` blocks them and says so, so the sender sees "refused"', ACCEPT: '`ACCEPT` lets them in', DNAT: '`DNAT` changes where they go', MASQUERADE: "`MASQUERADE` puts this machine's address in place of the sender's" } as Record<string, string>)[v] ?? `\`${v}\``}.` },
    },
    args: (args) => args.map((a) => (a === '!' ? 'the opposite: the next condition must **not** be true.' : a === 'INPUT' ? 'the chain (rule list) for incoming traffic.' : a === 'FORWARD' ? 'the chain for packets that only pass through this machine.' : a === 'OUTPUT' ? 'the chain for packets this machine sends.' : a === 'PREROUTING' ? 'the chain for packets that just arrived.' : a === 'POSTROUTING' ? 'the chain for packets about to leave.' : /^\d+$/.test(a) ? 'the number of the rule.' : 'an argument for iptables.')),
  },
  dig: {
    summary: 'dig asks a DNS server which IP address belongs to a name, and shows the full answer.',
    opts: {
      '-x': { value: 'ip', help: (v) => `reverse lookup: which name belongs to ${v}?` },
    },
    args: (args) =>
      args.map((a) =>
        a.startsWith('@') ? `ask the DNS server at ${a.slice(1)} instead of the one in /etc/resolv.conf.`
        : a === '+tcp' ? 'use TCP instead of UDP for the question.'
        : /^\+(time|tries)=/.test(a) ? (a.startsWith('+time') ? 'how many seconds to wait for an answer.' : 'how often to try.')
        : a === '+short' ? 'print only the answer (just the IP).'
        : /^(A|AAAA|MX|NS|TXT|CNAME|SOA|PTR|ANY)$/i.test(a) ? `the record type to ask for (${a.toUpperCase()}${a.toUpperCase() === 'A' ? ' = IPv4 address' : ''}).`
        : `the name to look up.`,
      ),
  },
  nslookup: {
    summary: 'nslookup asks a DNS server which IP address belongs to a name.',
    opts: {},
    args: ([name, server]) => [
      ...(name ? ['the name to look up.'] : []),
      ...(server ? ['the DNS server to ask (instead of the default one).'] : []),
    ],
  },
  ss: {
    summary: "ss lists this machine's sockets: open connections and ports waiting for connections. It is exactly what this game reads to draw the map.",
    opts: {
      '-t': { help: () => 'show TCP sockets.' },
      '-u': { help: () => 'show UDP sockets.' },
      '-n': { help: () => 'numeric: show port numbers (22) instead of service names (ssh), and IPs instead of names.' },
      '-a': { help: () => 'all: both listening ports and open connections.' },
      '-l': { help: () => 'only listening ports (servers waiting for connections).' },
      '-p': { help: () => 'show which program owns each socket.' },
      '-i': { help: () => 'show internal TCP details (byte counters, timers).' },
      '-H': { help: () => 'no header line.' },
    },
  },
  ip: {
    summary: "ip shows and changes the machine's network settings.",
    opts: { '-s': { help: () => 'with statistics: how many packets, and how many errors.' } },
    args: ([obj, verb, net, via, gw]) =>
      /^r/.test(obj ?? '') && verb
        ? [
            '`route`: the routing table, which says where packets for each network go.',
            ({ add: 'add a route.', del: 'remove a route.', get: "show which way a packet would take, without sending it." } as Record<string, string>)[verb] ?? 'what to do with it.',
            ...(net ? [verb === 'get' ? 'the address you want to reach.' : 'the network the route is for.'] : []),
            ...(via ? ['the next word is the gateway.'] : []),
            ...(gw ? ['the router to hand the packets to. It must be in your own network.'] : []),
          ]
      : obj
        ? [
            /^a/.test(obj) ? "`addr`: list the network interfaces and their IP addresses. A machine in two networks has two."
            : /^r/.test(obj) ? '`route`: the routing table, which says where packets for each network go.'
            : /^n/.test(obj) ? '`neigh`: the neighbour (ARP) table: machines this one has talked to directly, with their hardware addresses.'
            : /^l/.test(obj) ? '`link`: the network interfaces themselves (up/down, MAC address).'
            : 'what to show.',
          ]
        : [],
  },
  systemctl: {
    summary: 'systemctl starts, stops and checks services (the long-running programs like nginx or sshd).',
    opts: {},
    args: ([action, svc]) => {
      const actions: Record<string, string> = {
        start: 'start the service. Its port opens again',
        stop: 'stop it. Its port closes, so connections get "refused"',
        restart: 'stop it, then start it again',
        reload: 'read the settings again without stopping',
        status: 'show whether it runs',
      };
      return [
        ...(action ? [actions[action] ? `${actions[action]}.` : 'what to do with the service.'] : []),
        ...(svc ? [`the service to act on (${svc}).`] : []),
      ];
    },
  },
  hostname: { summary: "hostname prints this machine's name. Useful after an ssh hop, to check where you are.", opts: { '-I': { help: () => "print this machine's IP addresses instead." } } },
  whoami: { summary: 'whoami prints the user you are logged in as.', opts: {} },
  exit: { summary: 'exit closes this shell. After an ssh hop it logs you out and takes you back to the previous machine.', opts: {} },
};
TOOLS.ncat = TOOLS.netcat = TOOLS.nc;
TOOLS.logout = TOOLS.exit;
TOOLS.host = TOOLS.nslookup;

/** Splits a command line into words, honoring quotes. Only the first command of a pipeline counts. */
function words(line: string): string[] {
  const out: string[] = [];
  const re = /"([^"]*)"|'([^']*)'|(\|\||&&|[|;])|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line))) {
    if (m[3]) break;
    out.push(m[1] ?? m[2] ?? m[4]);
  }
  return out;
}

TOOLS.ip6tables = { ...TOOLS.iptables, summary: "ip6tables is iptables for IPv6. It has rules of its own: what you write in one doesn't count in the other." };

/** What a call of each program looks like, with stand-ins: shown in hints. */
const FORMS: Record<string, string> = {
  ssh: 'ssh machine',
  curl: 'curl http://machine/page',
  wget: 'wget http://machine/file',
  ping: 'ping -c 2 machine',
  nc: 'nc -zv -w 3 machine port',
  telnet: 'telnet machine port',
  psql: 'psql -h machine -U user -c "SELECT …"',
  pg_dump: 'pg_dump -h machine -U user database',
  'redis-cli': 'redis-cli -h machine command',
  scp: 'scp file machine:/folder/',
  'ssh-keyscan': 'ssh-keyscan machine',
  'ssh-keygen': 'ssh-keygen -t ed25519 -f file',
  sort: 'sort file',
  cut: "cut -d ' ' -f 1 file",
  openssl: 'openssl x509 -noout -subject -in file',
  nmap: 'nmap -p 1-100 machine',
  getent: 'getent hosts name',
  tail: 'tail -n 5 file',
  grep: 'grep word file',
  tcpdump: 'sudo tcpdump -n port 80',
  traceroute: 'traceroute -n machine',
  ipcalc: 'ipcalc 192.0.2.0/24',
  iptables: 'sudo iptables -A INPUT -p tcp --dport 25 -j REJECT',
  ip6tables: 'sudo ip6tables -A INPUT -p tcp --dport 25 -j REJECT',
  dig: 'dig name',
  nslookup: 'nslookup name',
  ss: 'ss -options',
  systemctl: 'sudo systemctl action service',
  sleep: 'sleep 2; command',
  chmod: 'chmod 600 file',
  base64: 'base64 -d file',
  diff: 'diff file1 file2',
  mkdir: 'mkdir folder',
  sha256sum: 'sha256sum file',
  uniq: 'sort file | uniq',
  tee: 'command | tee file',
  tr: "tr 'a' 'b'",
  pkill: 'pkill name',
  cat: 'cat file',
  cp: 'cp file copy',
  mv: 'mv file place',
  wc: 'wc -l file',
  rm: 'rm file',
  ls: 'ls folder',
  head: 'head -n 5 file',
  awk: "awk '{print $1}' file",
  sed: "sed 's/old/new/' file",
  echo: 'echo text',
  printf: "printf 'text\\n'",
};

/** Programs that need more than their summary to be of help. */
const DOES: Record<string, string> = {
  ip: "shows and changes a machine's network settings. The word after it says which: `addr` its addresses, `route` the ways it knows, `neigh` the neighbours it has met, `link` its network cards.",
  systemctl: 'controls services, the programs that run in the background. The word after it says what to do: `start`, `stop`, `restart`, `reload` or `status`. Then comes the name of the service.',
  curl: 'fetches a page from a web server and prints it. After the machine you can name a port, such as `:8080`.',
  ping: 'asks a machine: "are you there?", and shows how long the answer took.',
  ssh: 'opens a terminal on another machine. `exit` brings you back.',
  ss: 'lists the ports on which this machine listens, and its open connections.',
  nc: 'knocks on a port and says whether somebody opens.',
  psql: 'talks to a PostgreSQL database.',
  echo: 'prints the text you give it.',
};

/** Explains a whole line. The summary and the signature are those of its first command. */
export function explainCommand(line: string): CommandHelp | null {
  if (/^\s*for\s/.test(line)) return explain(line, false);
  let first: CommandHelp | null = null;
  const parts: CommandPart[] = [];
  for (const { sep, text } of segments(line)) {
    const { command, to } = redirects(text);
    const help = explain(command, false);
    if (!first) {
      if (!help) return null;
      first = help;
    }
    if (sep) parts.push({ text: sep, meaning: SIGNS[sep] ?? 'the next command.' });
    if (!help) parts.push({ text: command, meaning: 'another command.' });
    else parts.push(...help.parts.map((p, i) => (sep && p.meaning === 'the program to run.' ? { ...p, meaning: help.summary } : p)));
    for (const t of to) parts.push({ text: t, meaning: t === '2>/dev/null' ? 'throw error messages away.' : t === '2>&1' ? 'treat error messages like ordinary output.' : SIGNS[t.includes('>>') ? '>>' : '>'] });
  }
  return first && { ...first, parts };
}

/** `hide` leaves out the values of the options. */
function explain(line: string, hide: boolean): CommandHelp | null {
  const pause = line.match(/^\s*sleep\s+(\d+)\s*;\s*(.+)$/);
  const after = pause && explain(pause[2], hide);
  if (after) return { ...after, parts: [{ text: `sleep ${pause[1]};`, meaning: `wait ${pause[1]} second${pause[1] === '1' ? '' : 's'}. After the \`;\` comes the next command.` }, ...after.parts] };
  const loop = line.match(/^\s*for\s+(\w+)\s+in\s+(.+?)\s*;\s*do\s+(.+?)\s*;?\s*done\b/);
  const body = loop && explain(loop[3], hide);
  if (body) return { ...body, parts: [{ text: `for ${loop[1]} in ${loop[2]}; do`, meaning: `a loop: do the following once for each of these. Inside, \`$${loop[1]}\` is the one whose turn it is.` }, ...body.parts, { text: 'done', meaning: 'the end of the loop.' }] };
  const w = words(line.trim());
  const parts: CommandPart[] = [];
  while (w.length && (w[0] === 'sudo' || /^\w+=/.test(w[0]))) {
    const word = w.shift()!;
    parts.push({ text: word, meaning: word === 'sudo' ? 'run the rest of the line as the administrator (root). Needed to start or stop services.' : 'sets an environment variable for this one command.' });
  }
  if (!w.length) return null;
  const tool = w[0].split('/').pop()!;
  const spec = TOOLS[tool];
  if (!spec) return null;
  parts.push({ text: w[0], meaning: 'the program to run.' });

  const flags: string[] = [];
  const positional: string[] = [];
  for (let i = 1; i < w.length; i++) {
    const a = w[i];
    // openssl writes long options with one dash (-noout).
    if ((a.startsWith('--') || tool === 'openssl' || spec.opts[a]) && a.startsWith('-') && a.length > 2) {
      const [key, inline] = a.split('=', 2);
      const opt = spec.opts[key];
      const real = opt?.value ? inline ?? w[++i] ?? '' : '';
      const value = hide && real ? '…' : real;
      flags.push(key);
      parts.push({
        text: opt?.value && inline === undefined ? `${a} ${value}` : hide && inline !== undefined ? `${key}=…` : a,
        meaning: opt ? opt.help(value) : `an option this guide doesn't cover. \`${tool} --help\` or \`man ${tool}\` explains it.`,
      });
    } else if (a.startsWith('-') && a.length > 1 && !/^-\d/.test(a)) {
      // Short options can be glued together (-zv) and a value can follow without a space (-c2).
      for (let j = 1; j < a.length; j++) {
        const key = `-${a[j]}`;
        const opt = spec.opts[key];
        flags.push(key);
        if (opt?.value) {
          const glued = a.slice(j + 1);
          const real = glued || w[++i] || '';
          const value = hide && real ? '…' : real;
          parts.push({ text: glued && !hide ? `${key}${glued}` : `${key} ${value}`, meaning: opt.help(value) });
          break;
        }
        parts.push({
          text: a.length > 2 ? `${key} (in ${a})` : key,
          meaning: opt ? opt.help('') : `an option this guide doesn't cover. \`man ${tool}\` explains it.`,
        });
      }
    } else positional.push(a);
  }
  const argHelp = spec.args?.(positional) ?? [];
  positional.forEach((p, i) => parts.push({ text: p, meaning: argHelp[i] ?? 'an argument for the program.' }));

  return { tool, summary: spec.summary, parts, signature: [tool, ...[...new Set(flags)].sort()].join(' ') };
}

/** Tutor-ready text (the tutor panel's small markdown: **bold**, `code`, "- " lists). */
export function formatCommandHelp(line: string, help: CommandHelp): string {
  const hasOptions = help.parts.some((p) => p.text.startsWith('-'));
  return [
    `**What \`${line.trim()}\` means**`,
    help.summary,
    help.parts.map((p) => `- \`${p.text}\`: ${p.meaning}`).join('\n'),
    hasOptions ? 'Options start with `-` (one letter, like `-h`) or `--` (a word, like `--max-time`). Some take a value, written right after them.' : '',
  ].filter(Boolean).join('\n\n');
}

export interface CommandHint {
  /** The programs of the command, in order. */
  tools: { name: string; does: string; form?: string }[];
  /** Options and signs it uses. Values are left out: finding them is the player's part. */
  options: CommandPart[];
}

/** Cuts a line at `|`, `||`, `&&` and `;`, but not inside quotes or brackets. */
function segments(line: string): { sep: string; text: string }[] {
  const out = [{ sep: '', text: '' }];
  let quote = '';
  let depth = 0;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote) quote = c === quote ? '' : quote;
    else if (c === '\\') { out[out.length - 1].text += c + (line[++i] ?? ''); continue; }
    else if (c === "'" || c === '"') quote = c;
    else if (c === '(') depth++;
    else if (c === ')') depth--;
    else if (!depth && (c === '|' || c === ';' || (c === '&' && line[i + 1] === '&'))) {
      const sep = line[i + 1] === c ? c + line[++i] : c;
      out.push({ sep, text: '' });
      continue;
    }
    out[out.length - 1].text += c;
  }
  return out.map((x) => ({ ...x, text: x.text.trim() })).filter((x) => x.text);
}

const SIGNS: Record<string, string> = {
  '|': 'gives the output of the command before it to the next one.',
  '&&': 'does the next command only if the one before it worked.',
  '||': 'does the next command only if the one before it failed.',
  ';': 'the end of this command. The next one runs in any case.',
  '>>': 'adds the output to the end of a file.',
  '>': 'writes the output into a file, and replaces what was in it.',
};

/** Splits `> file` and `2>/dev/null` off one command. */
function redirects(text: string): { command: string; to: string[] } {
  const to: string[] = [];
  let out = '';
  let quote = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) quote = c === quote ? '' : quote;
    else if (c === "'" || c === '"') quote = c;
    else {
      const m = /^\s\d?>>?\s*(&\d|[^\s]+)/.exec(text.slice(i));
      if (m) {
        to.push(m[0].trim());
        i += m[0].length - 1;
        continue;
      }
    }
    out += c;
  }
  return { command: out.trim(), to };
}

/** A nudge for a player who is stuck: which programs, what they do and which options help, but not the command itself. */
export function commandHint(line: string): CommandHint {
  const tools: CommandHint['tools'] = [];
  const options: CommandPart[] = [];
  const add = (text: string, meaning: string) => options.some((o) => o.text === text) || options.push({ text, meaning });
  if (/^\s*for\s/.test(line)) add('for … in …; do …; done', 'a loop: do something once for each thing in a list.');
  for (const part of segments(line)) {
    const { command: plain, to } = redirects(part.text.replace(/^for\s.*$|^done\b/, '').replace(/^do\s+/, ''));
    if (SIGNS[part.sep] && part.sep !== ';') add(part.sep, SIGNS[part.sep]);
    for (const t of to) if (!t.startsWith('2')) add(/>>/.test(t) ? '>>' : '>', SIGNS[/>>/.test(t) ? '>>' : '>']);
    const help = plain && explain(plain, true);
    if (!help) continue;
    if (/^sudo\s/.test(plain)) add('sudo', 'in front of the command: do it as the administrator.');
    const sum = help.tool === 'echo' && plain.includes('$((');
    const name = sum ? 'echo $((…))' : help.tool;
    if (!tools.some((t) => t.name === name))
      tools.push(sum
        ? { name, does: 'the shell calculates what is between the double brackets, and echo prints the result.', form: 'echo $((2 + 3))' }
        : { name, does: DOES[help.tool] ?? help.summary.replace(new RegExp(`^${help.tool} (?=[a-z])`), ''), form: FORMS[help.tool] });
    for (const p of help.parts) if (/^-[\w-]/.test(p.text) && help.tool !== 'printf' && !p.meaning.startsWith('an option this')) add(p.text.replace(/ \(in .*\)$/, ''), help.tool === 'iptables' && p.text === '-j …' ? 'what happens to them, such as `ACCEPT`, `DROP` or `REJECT`.' : p.meaning.replace(/ \(`?…`?\)/g, '').replace(/…\.$/, '…'));
  }
  return { tools, options };
}
