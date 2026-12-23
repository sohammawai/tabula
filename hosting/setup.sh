#!/usr/bin/env bash
# The whole of Tabula on a server of its own, always on: Ubuntu 22.04 or 24.04, Arm (Oracle's free one) or x86, 4 GB of memory or more.
#
#   curl -fsSLO https://raw.githubusercontent.com/sohammawai/tabula/main/hosting/setup.sh
#   sudo bash setup.sh
#
# Run it again at any time: it goes on where it stopped, and brings Tabula up to date. PUT_ONLINE.md has the steps around it.
# What it puts on the server: Tabula in /opt/tabula, run by a user of its own that may do nothing else; Stockfish 19 (the official
# build, checked); Fairy-Stockfish, compiled here; Maia's networks; Tailscale, which gives the site its address and its https.
set -euo pipefail

HOME_DIR=/opt/tabula
APP=$HOME_DIR/app
REPO=${TABULA_REPO:-https://github.com/sohammawai/tabula}
SF=https://github.com/official-stockfish/Stockfish/releases/download/sf_19
FAIRY=https://github.com/fairy-stockfish/Fairy-Stockfish
FAIRY_AT=f3e6969d11d1bec17eba26e7ae0e629ad4af71dd            # fairy_sf_14
LINK=1; SOURCE=
while [ $# -gt 0 ]; do
  case $1 in
    --no-link) LINK=0 ;;                                      # without Tailscale (to try the rest out)
    --source) SOURCE=$2; shift ;;                             # a .tar of Tabula instead of the copy on GitHub
    *) echo "Unknown option: $1"; exit 2 ;;
  esac
  shift
done

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
stop() { printf '\n%s\n' "$*" >&2; exit 1; }
as_tabula() { runuser -u tabula -- env HOME=$HOME_DIR PYTHONDONTWRITEBYTECODE=1 "$@"; }

[ "$(id -u)" = 0 ] || stop "Start it with sudo:  sudo bash setup.sh"
command -v apt-get >/dev/null || stop "This is made for Ubuntu."
case $(uname -m) in
  aarch64|arm64) SF_FILE=stockfish-linux-arm64-universal; SF_SUM=fe26cfd1d9db4c8af3d21e24d9ff34cacb31c1f940085a7583da11796f2bac01; FAIRY_ARCH=armv8 ;;
  x86_64) SF_FILE=stockfish-linux-x86-64-universal; SF_SUM=9defc0d4e55d49c65a6d042f3e571a39fcea499ade6dbe741b53b8c65e03611f; FAIRY_ARCH=x86-64-modern ;;
  *) stop "No engines for this processor: $(uname -m)" ;;
esac
MB=$(awk '/MemTotal/ {print int($2/1024)}' /proc/meminfo)
[ "$MB" -ge 3400 ] || stop "This server has $MB MB of memory. Tabula and its engines need 4 GB (Oracle's free Arm server has up to 12)."
[ "$(df -Pm /opt | awk 'NR==2 {print $4}')" -ge 6000 ] || [ -d $APP/.venv ] || stop "Tabula needs 6 GB of free disk space."

say "1 of 6  Programs Tabula needs"
export DEBIAN_FRONTEND=noninteractive NEEDRESTART_SUSPEND=1
if command -v cloud-init >/dev/null; then timeout 300 cloud-init status --wait >/dev/null 2>&1 || true; fi
# (a new server brings itself up to date in its first minutes, and nobody else can install anything meanwhile: wait for it)
apt() {
  local n
  for n in $(seq 40); do
    apt-get -qq -o DPkg::Lock::Timeout=60 "$@" >/dev/null 2>"$APT_SAYS" && return 0
    grep -qiE "could not get lock|unable to (acquire|lock)|temporary failure|could not resolve" "$APT_SAYS" || break
    [ "$n" = 1 ] && echo "The server is still busy with its own updates. Waiting for it ..."
    sleep 15
  done
  cat "$APT_SAYS" >&2
  stop "Ubuntu could not install what Tabula needs. Run this again in a few minutes."
}
APT_SAYS=$(mktemp)
apt update
apt install -y python3 python3-venv git build-essential curl ca-certificates
rm -f "$APT_SAYS"
id tabula >/dev/null 2>&1 || useradd --system --home-dir $HOME_DIR --shell /usr/sbin/nologin tabula
install -d -o tabula -g tabula -m 750 $HOME_DIR

say "2 of 6  Tabula itself"
if [ -n "$SOURCE" ]; then
  install -d -o tabula -g tabula $APP
  tar -xf "$SOURCE" -C $APP --no-same-owner
  chown -R tabula:tabula $APP
else
  if [ ! -d $APP/.git ]; then                                 # the first time, or put here from a .tar before: from now on it follows GitHub
    install -d -o tabula -g tabula $APP
    as_tabula git -C $APP init -q -b main
    as_tabula git -C $APP remote add origin "$REPO"
  fi
  as_tabula git -C $APP fetch -q --depth 1 origin main
  as_tabula git -C $APP cat-file -e FETCH_HEAD:hosting/setup.sh 2>/dev/null || stop "The Tabula on GitHub is older than this one: it can't run on a server yet. Nothing was changed."
  as_tabula git -C $APP reset -q --hard FETCH_HEAD            # (data, engines and Maia's networks are not in git, so they stay)
fi

say "3 of 6  Python packages (the long one)"
[ -x $APP/.venv/bin/python ] || as_tabula python3 -m venv $APP/.venv
PIP="$APP/.venv/bin/python -m pip install -q --disable-pip-version-check --no-cache-dir"
as_tabula $PIP --upgrade pip
as_tabula $PIP torch --index-url https://download.pytorch.org/whl/cpu
as_tabula $PIP -r $APP/requirements.txt -r $APP/requirements-play.txt aiohttp

say "4 of 6  Engines"
answers() { printf 'uci\nquit\n' | timeout 20 "$1" 2>/dev/null | grep -q uciok; }
D=$APP/tools/stockfish19
if ! { [ -x $D/stockfish ] && answers $D/stockfish; }; then
  T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
  curl -fsSL --retry 3 -o "$T/sf.tar.gz" $SF/$SF_FILE.tar.gz
  echo "$SF_SUM  $T/sf.tar.gz" | sha256sum -c --quiet - || stop "Stockfish did not arrive whole. Run this again."
  tar -xzf "$T/sf.tar.gz" -C "$T"
  B=$(find "$T" -type f -name 'stockfish*' -size +20M | head -1)
  install -d -o tabula -g tabula $D
  install -o tabula -g tabula -m 755 "$B" $D/stockfish
  answers $D/stockfish || stop "Stockfish does not start on this server."
fi
D=$APP/tools/fairy-stockfish
if ! { [ -x $D/fairy-stockfish ] && answers $D/fairy-stockfish; }; then
  T2=$(mktemp -d)
  git -C "$T2" init -q
  git -C "$T2" fetch -q --depth 1 $FAIRY $FAIRY_AT
  git -C "$T2" checkout -q FETCH_HEAD
  if make -C "$T2/src" -j"$(nproc)" build ARCH=$FAIRY_ARCH COMP=gcc >"$T2/log" 2>&1 && answers "$T2/src/stockfish"; then
    install -d -o tabula -g tabula $D
    install -o tabula -g tabula -m 755 "$T2/src/stockfish" $D/fairy-stockfish
  else                                                        # (Tabula has an engine of its own for the variants)
    tail -5 "$T2/log"; echo "Fairy-Stockfish could not be built. Tabula works without it."
  fi
  rm -rf "$T2"
fi
(cd $APP && as_tabula .venv/bin/python scripts/get_maia.py) || echo "Maia's networks could not be fetched now. Run this again later for them."

say "5 of 6  Always on"
cat >/etc/systemd/system/tabula.service <<UNIT
[Unit]
Description=Tabula
After=network-online.target
Wants=network-online.target

[Service]
User=tabula
WorkingDirectory=$APP
Environment=HOME=$HOME_DIR PYTHONUNBUFFERED=1
EnvironmentFile=-/etc/tabula.env
ExecStart=$APP/.venv/bin/python tabula.py serve
Restart=always
RestartSec=5
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
ReadWritePaths=$HOME_DIR
OOMPolicy=continue

[Install]
WantedBy=multi-user.target
UNIT
sed -e "s/^Description=.*/Description=Tabula's door to the internet/" -e 's/^After=.*/After=network-online.target tabula.service tailscaled.service/' \
    -e "s/tabula.py serve/tabula.py share --open --server$([ $LINK = 1 ] || echo ' --no-link')/" /etc/systemd/system/tabula.service >/etc/systemd/system/tabula-share.service
cat >/usr/local/bin/tabula <<'TOOL'
#!/usr/bin/env bash
# sudo tabula link | status | log | password | update
A=/opt/tabula/app
[ "$(id -u)" = 0 ] || exec sudo "$0" "$@"
case ${1:-link} in
  link) cat $A/data/share/link.txt 2>/dev/null || { echo "No link yet. What Tabula says about it:"; journalctl -u tabula-share -n 12 --no-pager -o cat; } ;;
  status) systemctl --no-pager --lines 0 status tabula tabula-share | grep -E "●|Active|Memory"; free -h | sed -n 1,2p ;;
  log) journalctl -u tabula -u tabula-share -n "${2:-60}" --no-pager -o short ;;
  password) echo "The owner's password (the link, with /share/owner at the end):"; cat $A/data/share/password.txt ;;
  update) exec bash $A/hosting/setup.sh ;;
  *) echo "tabula link | status | log | password | update"; exit 2 ;;
esac
TOOL
chmod 755 /usr/local/bin/tabula
systemctl daemon-reload
systemctl enable -q tabula tabula-share
systemctl restart tabula tabula-share
for _ in $(seq 60); do curl -fs -m 3 -o /dev/null http://127.0.0.1:8000/api/app && break; sleep 2; done
curl -fs -m 3 -o /dev/null http://127.0.0.1:8000/api/app || stop "Tabula did not start. What it says:  sudo tabula log"

say "6 of 6  The address"
if [ $LINK = 0 ]; then echo "Left out (--no-link). Tabula answers on this server only: http://127.0.0.1:8780"; exit 0; fi
if ! command -v tailscale >/dev/null; then
  T3=$(mktemp); curl -fsSL -o "$T3" https://tailscale.com/install.sh; sh "$T3" >/dev/null; rm -f "$T3"
fi
if ! tailscale status >/dev/null 2>&1; then
  echo "Sign in to Tailscale: open the page below in your own browser, with the account you already have."
  tailscale up --hostname=tabula
fi
tailscale set --operator=tabula
systemctl restart tabula-share
echo "Waiting for the link (the first time takes a few minutes) ..."
for i in $(seq 100); do
  [ -s $APP/data/share/link.txt ] && { printf '\nTabula is online:  %s\n\nThe owner'"'"'s password:  sudo tabula password\n' "$(cat $APP/data/share/link.txt)"; exit 0; }
  [ $((i % 12)) = 6 ] && journalctl -u tabula-share --since -3min --no-pager -o cat | grep -A3 "press Enable" | tail -4 || true
  sleep 3
done
echo "Not yet. Look again in a few minutes:  sudo tabula link"
