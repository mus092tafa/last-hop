#!/bin/bash
# Sets the machine up from its environment (written by server/src/compose.ts), then idles.
#   SERVICES          services to start           INSTALLED      services the machine has (some may start stopped)
#   SSH_PORT          port of sshd                DROP_PORTS     ports the firewall silently drops
#   NGINX_LISTEN      "80 443 127.0.0.1:3000"     HAPROXY_BACKENDS  "web-01=10.20.0.21:80 …"
#   DNS_RECORDS       "name=ip alias=name …"
#   SITE              1 = nginx serves the site of the HTTP level (many status codes, two host names)
#   NAT               "8080=10.20.0.30:80 …" ports passed on to another machine (with masquerading)
#   CHATTER_URL/_AUTH a page this machine keeps asking for, and the login it sends
set -u
echo "SSH_PORT=${SSH_PORT:-22}" > /etc/netgame.env

if [ -n "${NGINX_LISTEN:-}" ]; then
  conf=/etc/nginx/conf.d/netgame.conf
  : > "$conf"
  case " $NGINX_LISTEN " in *" 443 "*) tls=1 ;; *) tls= ;; esac
  for l in $NGINX_LISTEN; do
    port=${l##*:}
    page="return 200 \"<!doctype html><html><body><h1>Hello from \$hostname</h1><p>Served by nginx on port $port.</p></body></html>\\n\";"
    ssl= certs=
    if [ "$port" = 443 ]; then
      ssl=' ssl' certs='ssl_certificate /etc/netgame/shop.crt; ssl_certificate_key /etc/netgame/shop.key;'
    elif [ -n "$tls" ]; then
      page='return 301 https://$host/;' # with HTTPS on, plain HTTP only redirects
    fi
    echo "server { listen $l$ssl default_server; $certs location / { default_type text/html; $page } }" >> "$conf"
  done
fi

if [ -n "${SITE:-}" ]; then
  cat > /etc/nginx/conf.d/netgame.conf <<'CONF'
server {
  listen 80 default_server;
  server_name site.lab;
  default_type text/html;
  location = / { return 200 "<h1>Welcome to site.lab</h1>\n"; }
  location = /old { return 301 /new; }
  location = /new { return 200 "<h1>This is the new page</h1>\n"; }
  location = /admin { return 403; }
  location = /report { return 500; }
  location = /orders {
    if ($request_method != POST) { return 405; }
    return 201 "Order received\n";
  }
  location / { return 404; }
}
server {
  listen 80;
  server_name blog.lab;
  default_type text/html;
  location / { return 200 "<h1>Welcome to the blog</h1>\n"; }
}
CONF
fi

if [ -n "${HAPROXY_BACKENDS:-}" ]; then
  {
    printf 'defaults\n  mode http\n  timeout connect 2s\n  timeout client 30s\n  timeout server 30s\n  option redispatch\n'
    printf 'frontend web\n  bind :80\n  default_backend servers\nbackend servers\n  balance roundrobin\n'
    for b in $HAPROXY_BACKENDS; do echo "  server ${b%%=*} ${b#*=} check inter 2s fall 1 rise 1"; done
  } > /etc/haproxy/haproxy.cfg
fi

if [ -n "${DNS_RECORDS:-}" ]; then
  {
    printf 'no-resolv\nno-hosts\nlocal=/lab/\n'
    for r in $DNS_RECORDS; do
      case "${r#*=}" in
        *[!0-9.]*) echo "cname=${r%%=*},${r#*=}" ;;
        *) echo "host-record=${r%%=*},${r#*=}" ;;
      esac
    done
  } > /etc/dnsmasq.conf
fi

case " ${INSTALLED:-} " in *" postgres "*)
  # First boot: open Postgres to the network and create the game's database user.
  conf=/etc/postgresql/15/main
  if ! grep -q netgame "$conf/pg_hba.conf"; then
    echo "listen_addresses = '*'" >> "$conf/postgresql.conf"
    echo "host all all 0.0.0.0/0 trust # netgame" >> "$conf/pg_hba.conf"
    # No network port yet: the game watches ports, and would think the database is up.
    pg_ctlcluster 15 main start -o "-c listen_addresses=''"
    su postgres -c "psql -qc \"CREATE ROLE app LOGIN\"" 2>/dev/null
    su postgres -c "createdb -O app app" 2>/dev/null
    pg_ctlcluster 15 main stop
  fi ;;
esac

for s in ${SERVICES:-}; do /usr/local/bin/svc start "$s"; done
for p in ${DROP_PORTS:-}; do
  iptables -A INPUT -p tcp --dport "$p" -j DROP 2>/dev/null || echo "warning: could not block port $p (needs NET_ADMIN)"
done
for n in ${NAT:-}; do
  iptables -t nat -A PREROUTING -p tcp --dport "${n%%=*}" -j DNAT --to-destination "${n#*=}"
  to=${n#*=}
  iptables -t nat -A POSTROUTING -d "${to%:*}" -j MASQUERADE
done
if [ -n "${CHATTER_URL:-}" ]; then
  while sleep 2; do curl -s -m 3 -o /dev/null -u "${CHATTER_AUTH:-}" "$CHATTER_URL"; done &
fi
echo "ready: ${SERVICES:-no services}"
exec sleep infinity
