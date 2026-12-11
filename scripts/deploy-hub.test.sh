#!/usr/bin/env bash
# End-to-end tests of deploy-hub.sh against real containers. Local only (not
# run in CI): needs docker, curl, flock and setsid, and pulls caddy:2.
#
#   scripts/deploy-hub.test.sh [--build]
#
# Everything it creates is named bgtest-*, and removed by exact name at the
# end, except the hub image bgtest-hub:good (kept for the next run; --build
# rebuilds it). It refuses to start if one of its names is already taken.
# DEPLOY_SHELL=/path/to/bash runs the script under test with that bash.
# shellcheck disable=SC2016 # single quotes: expanded inside the containers
set -uo pipefail
export LC_ALL=C

REPO=$(cd "$(dirname "$0")/.." && pwd)
DEPLOY=$REPO/scripts/deploy-hub.sh
GOOD=bgtest-hub:good
NET=bgtest-net
VOL=bgtest-data
CADDY=bgtest-caddy
LEGACY=bgtest-legacy-server-1
BLUE=bgtest-hub-blue
GREEN=bgtest-hub-green
VARIANTS=(good2 legacy bad-start unhealthy dirty-exit bad-live slow)
CONTAINERS=("$LEGACY" "$BLUE" "$GREEN" "$CADDY" bgtest-intruder bgtest-multiline
  bgtest-hub-rehearsal bgtest-hub-backup bgtest-hub-copy bgtest-hub-placeholder)
SECRET=bgtest-jwt-secret-value

FAILURES=0
CHECKS=0
WORK=

say() { printf '\n== %s\n' "$*"; }
check() { # description command...
  local what=$1
  shift
  CHECKS=$((CHECKS + 1))
  if "$@"; then
    printf '  ok    %s\n' "$what"
  else
    printf '  FAIL  %s\n' "$what"
    FAILURES=$((FAILURES + 1))
  fi
}

cleanup() {
  local name
  [[ -z ${POLLER:-} ]] || kill "$POLLER" 2>/dev/null
  for name in "${CONTAINERS[@]}"; do docker rm -f "$name" >/dev/null 2>&1; done
  docker volume rm "$VOL" bgtest-hub-rehearsal-data >/dev/null 2>&1
  docker network rm "$NET" >/dev/null 2>&1
  for name in "${VARIANTS[@]}"; do docker rmi "bgtest-hub:$name" >/dev/null 2>&1; done
  [[ -z $WORK ]] || rm -rf -- "$WORK"
}

# ── Setup ──

for name in "${CONTAINERS[@]}"; do
  ! docker container inspect "$name" >/dev/null 2>&1 || { echo "container $name exists already" >&2; exit 1; }
done
! docker volume inspect "$VOL" >/dev/null 2>&1 || { echo "volume $VOL exists already" >&2; exit 1; }
! docker network inspect "$NET" >/dev/null 2>&1 || { echo "network $NET exists already" >&2; exit 1; }

WORK=$(mktemp -d /tmp/bgtest-hub-deploy.XXXXXX)
trap cleanup EXIT
trap 'exit 130' INT TERM
export BUILDX_BUILDER=default

if [[ ${1:-} == --build ]] || ! docker image inspect "$GOOD" >/dev/null 2>&1; then
  say "building $GOOD"
  docker build -t "$GOOD" "$REPO" || exit 1
fi

say "building the image variants"
mkdir "$WORK/ctx"
variant() { # name; Dockerfile lines on stdin
  { echo "FROM $GOOD"; cat; } >"$WORK/ctx/Dockerfile.$1"
  docker build -q -t "bgtest-hub:$1" -f "$WORK/ctx/Dockerfile.$1" "$WORK/ctx" >/dev/null ||
    { echo "could not build variant $1" >&2; exit 1; }
}

# A second good image, different from the first only by a label.
variant good2 <<'EOF'
LABEL bgtest.variant=good2
EOF
variant bad-start <<'EOF'
CMD ["bash", "-c", "echo bad-start >&2; exit 1"]
EOF
# Listens on the hub's port but always answers 503.
cat >"$WORK/ctx/unhealthy.pl" <<'EOF'
use IO::Socket::INET;
$SIG{TERM} = sub { exit 0 };
my $server = IO::Socket::INET->new(LocalPort => 4317, Listen => 16, ReuseAddr => 1) or die;
while (1) {
  my $client = $server->accept or next;
  sysread($client, my $request, 4096);
  print $client "HTTP/1.0 503 Service Unavailable\r\n\r\n";
  close $client;
}
EOF
variant unhealthy <<'EOF'
COPY unhealthy.pl /unhealthy.pl
CMD ["perl", "/unhealthy.pl"]
EOF
# Healthy, but exits 3 on SIGTERM.
variant dirty-exit <<'EOF'
CMD ["bash", "-c", "offdesk-hub & trap 'exit 3' TERM; wait"]
EOF
# Passes the rehearsal (no network) and fails once it has a network.
variant bad-live <<'EOF'
CMD ["bash", "-c", "if ls /sys/class/net | grep -q '^eth'; then echo bad-live >&2; exit 1; fi; exec offdesk-hub"]
EOF
# Takes 5s to start once it has a network: a window to interrupt a switch.
variant slow <<'EOF'
CMD ["bash", "-c", "if ls /sys/class/net | grep -q '^eth'; then trap 'exit 0' TERM; sleep 5 & wait $!; trap - TERM; fi; exec offdesk-hub"]
EOF
# Stands in for a hub from before this change: PID 1 ignores SIGTERM, there is
# no `backup` command, and /healthz returns the web app like any unknown path.
# The real hub runs behind it so that data and /api/version are genuine.
cat >"$WORK/ctx/legacy.pl" <<'EOF'
use IO::Socket::INET;
use IO::Select;
$SIG{TERM} = 'IGNORE';
$SIG{CHLD} = 'IGNORE';
my $server = IO::Socket::INET->new(LocalPort => 4317, Listen => 64, ReuseAddr => 1) or die;
while (1) {
  my $client = $server->accept or next;
  if (fork) { close $client; next; }
  sysread($client, my $request, 65536) or exit;
  if ($request =~ m{^GET /healthz }) {
    print $client "HTTP/1.0 200 OK\r\nContent-Type: text/html\r\n\r\n<html>{app shell}</html>";
    exit;
  }
  my $hub = IO::Socket::INET->new(PeerAddr => '127.0.0.1:4400') or exit;
  syswrite($hub, $request);
  my $select = IO::Select->new($client, $hub);
  while (my @ready = $select->can_read(30)) {
    for my $from (@ready) {
      sysread($from, my $chunk, 65536) or exit;
      syswrite($from == $client ? $hub : $client, $chunk);
    }
  }
  exit;
}
EOF
cat >"$WORK/ctx/legacy-hub" <<'EOF'
#!/bin/bash
(($# == 0)) || { echo "error: unrecognized subcommand '$1'" >&2; exit 2; }
offdesk-hub-real --listen 127.0.0.1:4400 &
exec perl /legacy.pl
EOF
chmod 755 "$WORK/ctx/legacy-hub"
variant legacy <<'EOF'
RUN mv /usr/local/bin/offdesk-hub /usr/local/bin/offdesk-hub-real
COPY legacy.pl /legacy.pl
COPY legacy-hub /usr/local/bin/offdesk-hub
EOF

say "starting the legacy hub and caddy"
docker network create "$NET" >/dev/null || exit 1
docker volume create "$VOL" >/dev/null || exit 1
docker run -d --name "$LEGACY" --restart unless-stopped --network "$NET" -v "$VOL:/app/data" \
  -e DATABASE_PATH=/app/data/offdesk.db -e "JWT_SECRET=$SECRET" -e OFFDESK_DEV_MODE=true \
  -e OFFDESK_BASE_URL=http://localhost -e 'BGTEST_ODD=a b="c" #d $e ' bgtest-hub:legacy >/dev/null || exit 1
docker run -d --name "$CADDY" --network "$NET" -p 127.0.0.1::80 caddy:2 \
  caddy reverse-proxy --from :80 --to "$LEGACY:4317" >/dev/null || exit 1
PORT=$(docker port "$CADDY" 80/tcp | head -n1)
PORT=${PORT##*:}
BASE=http://127.0.0.1:$PORT

cat >"$WORK/hub.conf" <<EOF
# test config
HUB_NAME=bgtest-hub
HUB_NETWORK=$NET
HUB_ALIAS=$LEGACY
HUB_VOLUME=$VOL
HUB_ENV_FILE=$WORK/hub.env
HUB_PUBLIC_URL=$BASE
HUB_LEGACY_CONTAINER="$LEGACY"
HUB_STATE_DIR=$WORK/state
HUB_KEEP_BACKUPS=3
HUB_PUBLIC_TIMEOUT=8
EOF

# An array, not a function: a signal test needs $! to be the script itself.
DEPLOY_CMD=(${DEPLOY_SHELL:+"$DEPLOY_SHELL"} "$DEPLOY" --config "$WORK/hub.conf")
deploy() { "${DEPLOY_CMD[@]}" "$@"; }

# A docker that, like Docker 24, still lists a container as running for a moment
# after `docker stop` has returned. Used with PATH="$WORK/lag:$PATH".
mkdir "$WORK/lag"
printf '#!/bin/bash\nreal=%q\nmark=%q\n' "$(command -v docker)" "$WORK/lag/stopped" >"$WORK/lag/docker"
cat >>"$WORK/lag/docker" <<'EOF'
if [[ $1 == stop ]]; then
  "$real" "$@" && echo "$(($(date +%s%3N) + 400)) ${*: -1}" >"$mark"
  exit
fi
if [[ $1 == ps && -f $mark ]]; then
  read -r until name <"$mark"
  if (($(date +%s%3N) < until)); then
    "$real" "$@" | sed "s/^$name exited\$/$name running/"
    [[ " $* " != *' --filter '* ]] || echo "$name"
    exit
  fi
fi
exec "$real" "$@"
EOF
chmod 755 "$WORK/lag/docker"

OUT=$WORK/out
run() { # command args...: shows the output and keeps the exit code in RC
  deploy "$@" >"$OUT" 2>&1
  RC=$?
  sed 's/^/    | /' "$OUT"
  echo "    | (exit $RC)"
}
rc_is() { [[ $RC == "$1" ]]; }
said() { grep -qF -- "$1" "$OUT"; }

status_of() {
  local state
  if state=$(docker inspect -f '{{.State.Status}}' "$1" 2>/dev/null); then echo "$state"; else echo absent; fi
}
policy_of() { docker inspect -f '{{.HostConfig.RestartPolicy.Name}}' "$1"; }
started_at() { docker inspect -f '{{.State.StartedAt}}' "$1"; }
image_of() { docker inspect -f '{{index .Config.Labels "offdesk.deploy.image"}}' "$1"; }
running_hubs() { docker ps --filter "volume=$VOL" --format '{{.Names}}' | tr '\n' ' '; }

wait_up() {
  local i
  for ((i = 0; i < 150; i++)); do
    [[ $(curl -fs --max-time 2 "$BASE/api/version" 2>/dev/null) == *'"hub"'* ]] && return 0
    sleep 0.1
  done
  return 1
}

# The invariant after every case: exactly this hub runs and serves through
# caddy, and no other hub container would come back after a reboot.
only() { # expected container
  local name
  check "only $1 is running (running: $(running_hubs))" test "$(running_hubs)" = "$1 "
  check "caddy reaches a healthy hub" wait_up
  check "$1 restarts after a reboot" test "$(policy_of "$1")" = unless-stopped
  for name in "$LEGACY" "$BLUE" "$GREEN"; do
    [[ $name == "$1" || $(status_of "$name") == absent ]] && continue
    check "$name would not come back after a reboot" test "$(policy_of "$name")" = no
  done
  check "no helper leftovers" test -z "$(docker ps -a --format '{{.Names}}' | grep -E '^bgtest-hub-(rehearsal|backup|copy|placeholder)$')"
}

TOKEN=
login() { TOKEN=$(curl -fs "$BASE/api/auth/dev" | sed -n 's/.*"token":"\([^"]*\)".*/\1/p'); }
add_todo() {
  curl -fs -o /dev/null -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
    -d "{\"title\":\"$1\"}" "$BASE/api/todos"
}
todos() { curl -fs -H "Authorization: Bearer $TOKEN" "$BASE/api/todos"; }
has_todos() {
  local all title
  all=$(todos) || return 1
  for title in "$@"; do grep -qF "\"$title\"" <<<"$all" || return 1; done
}

in_volume() { docker exec "$(docker ps --filter "volume=$VOL" --format '{{.Names}}')" bash -c "$1"; }
backup_count() { in_volume 'ls /app/data/backups-auto/hub-????????T??????Z-*.db | wc -l'; }

# Starts a deploy in its own process group and returns once it logs "starting".
start_deploy() { # image; sets BG
  set -m
  "${DEPLOY_CMD[@]}" deploy --no-pull "$1" >"$OUT" 2>&1 &
  BG=$!
  set +m
  wait_log 'starting bgtest-hub-'
}
wait_log() {
  local i
  for ((i = 0; i < 600; i++)); do
    grep -qF -- "$1" "$OUT" && return 0
    sleep 0.1
  done
  echo "    never logged: $1"
  return 1
}
finish_deploy() {
  wait "$BG"
  RC=$?
  sed 's/^/    | /' "$OUT"
  echo "    | (exit $RC)"
}

wait_up || { echo "the legacy hub did not come up" >&2; docker logs "$LEGACY"; exit 1; }
login
check "write data on the legacy hub" add_todo on-legacy

# ── Cases ──

say "init writes the env file without printing values"
run init
check "init succeeds" rc_is 0
check "mode 600" test "$(stat -c %a "$WORK/hub.env")" = 600
check "has the secret" grep -qxF "JWT_SECRET=$SECRET" "$WORK/hub.env"
check "keeps an awkward value verbatim" grep -qxF 'BGTEST_ODD=a b="c" #d $e ' "$WORK/hub.env"
check "leaves out image defaults" test -z "$(grep -E '^(PATH|OFFDESK_STATIC_DIR|DATABASE_PATH)=' "$WORK/hub.env")"
check "prints no values" test -z "$(grep -F "$SECRET" "$OUT")"
run init
check "does not overwrite without --force" rc_is 1
docker create --name bgtest-multiline -e $'BGTEST_MULTI=line one\nline two' "$GOOD" >/dev/null
run init --force --from bgtest-multiline
check "refuses a multi-line value" rc_is 1
check "names the variable" said BGTEST_MULTI
check "does not print its value" test -z "$(grep -F 'line two' "$OUT")"
check "leaves the old env file" grep -qxF "JWT_SECRET=$SECRET" "$WORK/hub.env"
docker rm bgtest-multiline >/dev/null
docker create --name bgtest-multiline -e DATABASE_PATH=/app/data/elsewhere.db -e "JWT_SECRET=$SECRET" "$GOOD" >/dev/null
run init --force --from bgtest-multiline
check "never writes DATABASE_PATH" test -z "$(grep -E '^DATABASE_PATH=' "$WORK/hub.env")"
docker rm bgtest-multiline >/dev/null
run init --force
# As written by an earlier version: the slots then carry DATABASE_PATH twice.
echo "DATABASE_PATH=/app/data/offdesk.db" >>"$WORK/hub.env"
chmod 644 "$WORK/hub.env"
run deploy --no-pull "$GOOD"
check "refuses a readable env file" said "chmod 600"
chmod 600 "$WORK/hub.env"

say "adoption that fails live goes back to the legacy hub"
run deploy --no-pull bgtest-hub:bad-live
check "deploy fails" rc_is 1
check "rehearsal had passed" said "rehearsal passed"
check "reports the rollback" said "rolled back: $LEGACY is running and healthy again"
check "names the backup" said "backup taken before this run: /app/data/backups-auto/hub-"
check "data intact" has_todos on-legacy
only "$LEGACY"

say "SIGTERM while the old hub is still stopping rolls back"
set -m
"${DEPLOY_CMD[@]}" deploy --no-pull "$GOOD" >"$OUT" 2>&1 &
BG=$!
set +m
wait_log "stopping $LEGACY"
sleep 2
kill -TERM -- "-$BG"
finish_deploy
check "exit 143" rc_is 143
check "rolled back" said "rolled back: $LEGACY is running and healthy again"
check "the new container was never started" test "$(status_of "$BLUE")" = created
only "$LEGACY"

say "adopt the legacy container"
run deploy --no-pull "$GOOD"
check "deploy succeeds" rc_is 0
check "data written on legacy is there" has_todos on-legacy
check "legacy container kept" test "$(status_of "$LEGACY")" = exited
only "$BLUE"
check "Watchtower leaves it alone" test "$(docker inspect -f '{{index .Config.Labels "com.centurylinklabs.watchtower.enable"}}' "$BLUE")" = false

say "rollback to the legacy container, and forward again"
add_todo on-blue
run rollback
check "rollback succeeds" rc_is 0
check "data written on the new hub is there" has_todos on-legacy on-blue
only "$LEGACY"
run rollback
check "second rollback returns" rc_is 0
only "$BLUE"

say "good to good, alternating slots, outage measured through caddy"
expect=$GREEN
for round in 1 2 3 4; do
  image=$GOOD
  ((round % 2)) && image=bgtest-hub:good2
  add_todo "round-$round"
  : >"$WORK/poll"
  # A new request every 50ms, whether or not the earlier ones have answered,
  # so that one hanging request doesn't hide when the hub is back.
  while :; do
    {
      sent=$(date +%s%3N)
      code=$(curl -s -o /dev/null --max-time 5 -w '%{http_code}' "$BASE/healthz")
      echo "$sent $(date +%s%3N) $code"
    } >>"$WORK/poll" &
    sleep 0.05
  done &
  POLLER=$!
  sleep 0.5
  run deploy --no-pull "$image"
  sleep 1
  kill "$POLLER"
  wait "$POLLER" 2>/dev/null
  POLLER=
  sleep 5 # let the last requests finish
  check "round $round succeeds" rc_is 0
  check "runs $image" test "$(image_of "$expect")" = "$image"
  check "data from before the switch is there" has_todos on-legacy on-blue "round-$round"
  only "$expect"
  # Outage: from the first request that failed until the first one sent after
  # the last failure. Slowest: the longest any request waited for its answer.
  sort -n "$WORK/poll" | awk -v round="$round" '
    { if ($2 - $1 > slowest) slowest = $2 - $1 }
    $3 != 200 { failed++; if (!first) first = $1; back = 0 }
    $3 == 200 && first && !back { back = $1 }
    END {
      printf "  OUTAGE round %d: %d ms (%d of %d requests failed; slowest answer %d ms)\n",
        round, (first ? back - first : 0), failed, NR, slowest
    }
  ' | tee -a "$WORK/outages"
  check "round $round: no request waits for a name lookup" test "$(awk '$2 - $1 > 2500 { n++ } END { print n + 0 }' "$WORK/poll")" = 0
  [[ $expect == "$GREEN" ]] && expect=$BLUE || expect=$GREEN
done
# Four rounds from blue: blue is active again.

say "an image that cannot pass the rehearsal never touches the live hub"
for image in bad-start unhealthy dirty-exit; do
  before=$(started_at "$BLUE")
  run deploy --no-pull "bgtest-hub:$image"
  check "$image: deploy fails" rc_is 1
  check "$image: says the live hub was not touched" said "the live hub was not touched"
  check "$image: live hub never stopped" test "$(started_at "$BLUE")" = "$before"
  only "$BLUE"
done
run deploy bgtest-hub:no-such-image
check "a failing pull is refused" rc_is 1

say "an image that fails once live is rolled back, with docker's state lagging"
PATH="$WORK/lag:$PATH" run deploy --no-pull bgtest-hub:bad-live
check "the lag was not the failure" test -z "$(grep -F 'still running after stop' "$OUT")"
check "deploy fails" rc_is 1
check "rolled back" said "rolled back: $BLUE is running and healthy again"
check "data intact" has_todos round-4
only "$BLUE"
run rollback
check "the replaced slot is no longer a rollback target" said "no rollback target"

say "SIGTERM during the switch rolls back"
start_deploy bgtest-hub:slow
kill -TERM "$BG"
finish_deploy
check "exit 143" rc_is 143
check "rolled back" said "rolled back: $BLUE is running and healthy again"
only "$BLUE"

say "Ctrl-C (SIGINT to the process group) during the switch rolls back"
start_deploy bgtest-hub:slow
kill -INT -- "-$BG"
finish_deploy
check "exit 130" rc_is 130
check "rolled back" said "rolled back: $BLUE is running and healthy again"
only "$BLUE"

say "SIGHUP and a closed terminal during the switch: it completes"
mkfifo "$WORK/tty"
cat "$WORK/tty" >"$OUT" &
READER=$!
set -m
"${DEPLOY_CMD[@]}" deploy --no-pull bgtest-hub:slow >"$WORK/tty" 2>&1 &
BG=$!
set +m
wait_log "starting $GREEN"
kill "$READER"
kill -HUP -- "-$BG"
wait "$BG"
RC=$?
wait "$READER" 2>/dev/null
echo "    | (exit $RC); the log file after the terminal went away:"
tail -n 4 "$WORK/state/deploy.log" | sed 's/^/    | /'
check "exit 0" rc_is 0
check "finished and logged" grep -qF "deployed bgtest-hub:slow as $GREEN" "$WORK/state/deploy.log"
only "$GREEN"

say "a public URL that stops answering after the switch rolls back"
start_deploy bgtest-hub:slow
docker stop "$CADDY" >/dev/null
finish_deploy
docker start "$CADDY" >/dev/null
PORT=$(docker port "$CADDY" 80/tcp | head -n1)
PORT=${PORT##*:}
BASE=http://127.0.0.1:$PORT
sed -i "s|^HUB_PUBLIC_URL=.*|HUB_PUBLIC_URL=$BASE|" "$WORK/hub.conf"
check "deploy fails" rc_is 1
check "because of the public URL" said "the public URL does not answer through $BLUE"
only "$GREEN"

say "a concurrent deploy or rollback is refused"
start_deploy bgtest-hub:slow
deploy deploy --no-pull "$GOOD" >"$WORK/second" 2>&1
second=$?
deploy rollback >>"$WORK/second" 2>&1
third=$?
sed 's/^/    | /' "$WORK/second"
check "second deploy refused" test "$second" = 1
check "rollback refused" test "$third" = 1
check "with a clear message" grep -qF "another deploy or rollback is running" "$WORK/second"
finish_deploy
check "the first one completes" rc_is 0
only "$BLUE"

say "a second container on the volume is refused"
docker run -d --name bgtest-intruder --network none -v "$VOL:/elsewhere" "$GOOD" sleep 600 >/dev/null
before=$(started_at "$BLUE")
run deploy --no-pull "$GOOD"
check "deploy refused" rc_is 1
check "names it" said bgtest-intruder
run rollback
check "rollback refused" rc_is 1
check "live hub never stopped" test "$(started_at "$BLUE")" = "$before"
docker stop -t 1 "$BLUE" >/dev/null
run deploy --no-pull "$GOOD"
check "a lone unknown container is refused too" said "neither a slot nor HUB_LEGACY_CONTAINER"
docker rm -f bgtest-intruder >/dev/null

say "no running hub needs --allow-stopped"
run deploy --no-pull "$GOOD"
check "refused without the flag" said "--allow-stopped"
run status
check "status says none" said "active: NONE"
run deploy --allow-stopped --no-pull "$GOOD"
check "deploys with the flag" rc_is 0
only "$GREEN"

say "pruning removes only old automatic backups; docker's state lagging"
in_volume 'd=/app/data/backups-auto
  echo keep >$d/notes.txt; echo keep >$d/manual.db; echo keep >$d/hub-manual.db
  echo keep >/app/data/keep.db; echo keep >/app/data/hub-20000101T000000Z-1.db
  mkdir -p $d/sub; echo keep >$d/sub/hub-20000101T000000Z-1.db
  echo old >$d/hub-20000101T000000Z-1.db
  ln -s /app/data/keep.db $d/hub-20000101T000001Z-2.db'
PATH="$WORK/lag:$PATH" run deploy --no-pull "$GOOD"
check "deploy succeeds" rc_is 0
check "keeps 3 automatic backups (plus the symlink it ignores)" test "$(backup_count)" = 4
check "the old one is gone" in_volume '! test -e /app/data/backups-auto/hub-20000101T000000Z-1.db'
check "everything else is untouched" in_volume 'cd /app/data
  for f in keep.db hub-20000101T000000Z-1.db backups-auto/notes.txt backups-auto/manual.db \
    backups-auto/hub-manual.db backups-auto/sub/hub-20000101T000000Z-1.db; do
    test "$(cat $f)" = keep || exit 1
  done
  test -L backups-auto/hub-20000101T000001Z-2.db'
check "legacy container still there" test "$(status_of "$LEGACY")" = exited
only "$BLUE"

say "status"
run status
check "shows the active slot" said "active: $BLUE  image: $GOOD  health: healthy"
check "shows the rollback target" said "rollback target: $GREEN"
check "lists backups" said "/app/data/backups-auto/hub-"
check "all data still there" has_todos on-legacy on-blue round-1 round-2 round-3 round-4

say "result"
cat "$WORK/outages"
echo "$((CHECKS - FAILURES))/$CHECKS checks passed"
((FAILURES == 0))
