#!/bin/bash
# Sets the machine up from its environment (written by server/src/compose.ts), then idles.
#   SERVICES          services to start           INSTALLED      services the machine has (some may start stopped)
#   SSH_PORT          port of sshd                DROP_PORTS     ports the firewall silently drops
#   NGINX_LISTEN      "80 443 127.0.0.1:3000"     HAPROXY_BACKENDS  "web-01=10.20.0.21:80 …"
#   DNS_RECORDS       "name=ip alias=name …"
#   SITE              1 = nginx serves the site of the HTTP level (many status codes, two host names)
#   NAT               "8080=10.20.0.30:80 …" ports passed on to another machine (with masquerading)
#   CHATTER_URL/_AUTH a page this machine keeps asking for, and the login it sends
#   FW_RULES/_POLICY  iptables arguments, one rule per line (base64); "FORWARD=DROP …"
#   ROUTES HOSTS MTU  "10.30.0.0/24=10.20.0.30 …"  "name=ip …"  "own ip=1400 …"
#   FILES             "/path=base64 …" files to create      PROXY   "/api/=10.20.0.31:3000 …" (nginx passes on)
#   TLS_CERT          certificate to start with   LOGIN_PATH/_USER  path that wants "name:password"   LIMIT_PATH  rate limit
#   DNS_EXTRA         more dnsmasq settings (base64)
set -u
echo "SSH_PORT=${SSH_PORT:-22}" > /etc/netgame.env

if [ -n "${NGINX_LISTEN:-}" ]; then
  conf=/etc/nginx/conf.d/netgame.conf
  : > "$conf"
  mkdir -p /etc/nginx/tls && cp "/etc/netgame/${TLS_CERT:-shop}.crt" /etc/nginx/tls/site.crt
  [ -z "${LIMIT_PATH:-}" ] || echo 'limit_req_zone $binary_remote_addr zone=few:1m rate=2r/s; limit_req_status 429;' >> "$conf"
  case " $NGINX_LISTEN " in *" 443 "*) tls=1 ;; *) tls= ;; esac
  proxy=
  for p in ${PROXY:-}; do
    proxy="$proxy location ${p%%=*} { proxy_connect_timeout 2s; proxy_pass http://${p#*=}; }"
  done
  for l in $NGINX_LISTEN; do
    port=${l##*:}
    page="return 200 \"<!doctype html><html><body><h1>Hello from \$hostname</h1><p>Served by nginx on port $port.</p></body></html>\\n\";"
    ssl= certs=
    if [ "$port" = 443 ]; then
      ssl=' ssl' certs='ssl_certificate /etc/nginx/tls/site.crt; ssl_certificate_key /etc/netgame/shop.key;'
    elif [ -n "$tls" ]; then
      page='return 301 https://$host/;' # with HTTPS on, plain HTTP only redirects
    fi
    extra=
    if [ -n "${LOGIN_PATH:-}" ]; then
      echo "${LOGIN_USER%%:*}:$(openssl passwd -apr1 "${LOGIN_USER#*:}")" > /etc/nginx/users
      # "return" answers before the password check, so the page is a file.
      mkdir -p "/var/www/staff$LOGIN_PATH" && echo '<h1>Staff only: the coffee code is 4711</h1>' > "/var/www/staff${LOGIN_PATH}index.html"
      extra="location $LOGIN_PATH { auth_basic staff; auth_basic_user_file /etc/nginx/users; root /var/www/staff; }"
    fi
    if [ -n "${LIMIT_PATH:-}" ]; then
      mkdir -p "/var/www/few" && echo '{"price": 42}' > /var/www/few/answer
      extra="$extra location $LIMIT_PATH { limit_req zone=few burst=2 nodelay; root /var/www/few; try_files /answer =404; }"
    fi
    echo "server { listen $l$ssl default_server; $certs $proxy $extra location / { default_type text/html; $page } }" >> "$conf"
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
    echo "${DNS_EXTRA:-}" | base64 -d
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

for f in ${FILES:-}; do
  mkdir -p "$(dirname "${f%%=*}")" && echo "${f#*=}" | base64 -d > "${f%%=*}"
done
# A level can bring its own nginx settings; then ours are in the way.
[ ! -e /etc/nginx/conf.d/site.conf ] || rm -f /etc/nginx/conf.d/netgame.conf
for h in ${HOSTS:-}; do echo "${h#*=} ${h%%=*}" >> /etc/hosts; done
for r in ${ROUTES:-}; do
  # default=none: Docker's own gateway would otherwise carry packets between networks behind the level's back.
  if [ "$r" = default=none ]; then ip route del default || true; else ip route replace "${r%%=*}" via "${r#*=}"; fi
done
for m in ${MTU:-}; do
  ip link set dev "$(ip -o -4 addr | awk -v ip="${m%%=*}" 'index($4, ip "/") == 1 { print $2 }')" mtu "${m#*=}"
done

chmod -f a+r /var/log/nginx/*.log # the player reads them without sudo
for s in ${SERVICES:-}; do /usr/local/bin/svc start "$s"; done
for p in ${DROP_PORTS:-}; do
  iptables -A INPUT -p tcp --dport "$p" -j DROP 2>/dev/null || echo "warning: could not block port $p (needs NET_ADMIN)"
done
echo "${FW_RULES:-}" | base64 -d | while read -r rule; do
  [ -z "$rule" ] || eval "iptables $rule"
done
for p in ${FW_POLICY:-}; do iptables -P "${p%%=*}" "${p#*=}"; done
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
