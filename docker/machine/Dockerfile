# One image for every machine in the game. What runs is chosen by $SERVICES (see entrypoint.sh).
FROM debian:bookworm-slim

RUN apt-get update \
 && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
      iproute2 procps iputils-ping netcat-openbsd telnet curl wget ca-certificates dnsutils tcpdump traceroute ipcalc nmap \
      openssh-server openssh-client \
      nginx-light postgresql postgresql-client dnsmasq haproxy redis-server redis-tools iptables sudo less vim-tiny nano openssl \
 && rm -rf /var/lib/apt/lists/* \
 && rm -f /etc/nginx/sites-enabled/default \
 # One worker: with several, each takes turns on its own, and round robin looks random.
 && sed -i 's/^worker_processes .*/worker_processes 1;/' /etc/nginx/nginx.conf

# Player account. All machines share one SSH key so hops (laptop → web-01 → db-01) need no password.
# Fine for a learning sandbox; never do this on real servers.
RUN useradd -m -s /bin/bash dev \
 && mkdir -p /home/dev/.ssh /run/sshd \
 && ssh-keygen -q -t ed25519 -N '' -f /home/dev/.ssh/id_ed25519 -C netgame \
 && cp /home/dev/.ssh/id_ed25519.pub /home/dev/.ssh/authorized_keys \
 && printf 'Host *\n  StrictHostKeyChecking no\n  UserKnownHostsFile /dev/null\n  LogLevel ERROR\n' > /home/dev/.ssh/config \
 && chown -R dev:dev /home/dev/.ssh && chmod 700 /home/dev/.ssh && chmod 600 /home/dev/.ssh/* \
 && printf 'PasswordAuthentication no\nPermitRootLogin no\n' > /etc/ssh/sshd_config.d/netgame.conf \
 && echo 'dev ALL=(ALL) NOPASSWD: ALL' > /etc/sudoers.d/dev

# HTTPS level: a small certificate authority of our own, and a certificate it signed for shop.lab.
# Machines don't trust this CA by default; that's what the level is about.
RUN mkdir -p /etc/netgame && cd /etc/netgame \
 && openssl req -x509 -newkey rsa:2048 -nodes -days 3650 -subj '/CN=netgame lab CA' -keyout ca.key -out ca.crt 2>/dev/null \
 && openssl req -newkey rsa:2048 -nodes -subj '/CN=shop.lab' -keyout shop.key -out shop.csr 2>/dev/null \
 && echo 'subjectAltName=DNS:shop.lab' > san && openssl x509 -req -in shop.csr -CA ca.crt -CAkey ca.key -CAcreateserial -days 3650 -extfile san -out shop.crt 2>/dev/null \
 && mkdir old && touch old/index && echo 01 > old/serial \
 && printf '[ca]\ndefault_ca=x\n[x]\ndatabase=old/index\nserial=old/serial\nnew_certs_dir=old\ndefault_md=sha256\npolicy=p\n[p]\ncommonName=supplied\n' > old/conf \
 && openssl ca -batch -config old/conf -cert ca.crt -keyfile ca.key -extfile san -startdate 20240101000000Z -enddate 20250101000000Z -notext -in shop.csr -out expired.crt 2>/dev/null \
 && rm -rf old && rm -f ca.key shop.csr san && chmod 644 *.crt

COPY entrypoint.sh svc smtpd /usr/local/bin/
# Shell hook that reports each command to the game server (see netgame-shell.sh).
COPY netgame-shell.sh /etc/netgame-shell.sh
RUN chmod +x /usr/local/bin/entrypoint.sh /usr/local/bin/svc /usr/local/bin/smtpd \
 && ln -sf /usr/local/bin/svc /usr/local/bin/systemctl \
 && echo '. /etc/netgame-shell.sh' >> /etc/bash.bashrc

ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
