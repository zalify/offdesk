#!/usr/bin/env bash
# Blue-green deploys of the Offdesk hub container, with automatic rollback.
# Runs on the docker host. See docs/hub-deploy.md.
#
# The hub keeps live state in memory and uses SQLite, so two hubs must never
# run on one database. The new image is therefore proven on a copy of the
# data first; only then is the old container stopped and the new one started.
set -Eeuo pipefail
export LC_ALL=C

PROG=${0##*/}
CONFIG_KEYS=(HUB_NAME HUB_NETWORK HUB_ALIAS HUB_VOLUME HUB_DATA_DIR HUB_DATABASE
  HUB_ENV_FILE HUB_PUBLIC_URL HUB_LEGACY_CONTAINER HUB_KEEP_BACKUPS HUB_PORT
  HUB_PUBLISH HUB_STATE_DIR HUB_HEALTH_TIMEOUT HUB_REHEARSAL_TIMEOUT
  HUB_PUBLIC_TIMEOUT)
HELPER_LABEL=offdesk.deploy.helper
SLOT_LABEL=offdesk.deploy.slot
IMAGE_LABEL=offdesk.deploy.image
# An updater must not restart the hub behind this script's back.
NO_WATCHTOWER=com.centurylinklabs.watchtower.enable=false

LOG_FILE=
PHASE=idle # idle | switching
NEW=       # container being switched to
OLD=       # container being switched from
BACKUP=    # path (inside the volume) of the backup taken by this run
HELPERS=0  # set once this run holds the lock and may remove its helpers

usage() {
  cat <<EOF
Usage: $PROG [--config FILE] COMMAND

  init [--force] [--from CONTAINER]
        write the hub's env file from an existing container's environment
  deploy [--no-pull] [--allow-stopped] IMAGE
        prove IMAGE on a copy of the data, then switch to it
  rollback [--allow-stopped]
        switch back to the previous container
  status
        show the running hub, the rollback target and the backups

The config file defaults to \$DEPLOY_HUB_CONFIG, else
~/.config/offdesk-deploy/hub.conf. HUB_* environment variables override it.
EOF
}

# ── Output ──

log() {
  local line
  line="$(date '+%Y-%m-%d %H:%M:%S') $*"
  # A dropped ssh session closes the terminal; neither write may stop us.
  if [[ -n $LOG_FILE ]]; then
    { printf '%s\n' "$line" >>"$LOG_FILE"; } 2>/dev/null || true
  fi
  { printf '%s\n' "$line"; } 2>/dev/null || true
}

# Logs every line of a multi-line text, indented.
log_block() {
  local line
  while IFS= read -r line; do log "    $line"; done <<<"$1"
}

die() {
  log "error: $*"
  exit 1
}

now_ms() { date +%s%3N; }

# ── Docker ──

# dk SECONDS ARGS...: docker in its own session, so that Ctrl-C or a signal
# sent to our process group can't cut a stop or a start in half.
dk() {
  local limit=$1
  shift
  setsid -w timeout -k 5 "$limit" docker "$@" </dev/null
}

# Like dk, but silent unless it fails.
dkq() {
  local out
  if ! out="$(dk "$@" 2>&1)"; then
    log "docker $2 ${*: -1} failed:"
    log_block "$out"
    return 1
  fi
}

# Prints the container's state, or "absent". Fails when docker can't tell.
container_status() {
  local out name state
  out="$(dk 30 ps -a --no-trunc --format '{{.Names}} {{.State}}')" || return 1
  while read -r name state; do
    if [[ $name == "$1" ]]; then
      printf '%s\n' "$state"
      return 0
    fi
  done <<<"$out"
  printf 'absent\n'
}

# True only when docker confirms that the container is not running.
is_stopped() {
  local state
  state="$(container_status "$1")" || return 1
  [[ $state == exited || $state == created || $state == dead || $state == absent ]]
}

# For use after `docker stop`: Docker 24 can return from it a moment before it
# lists the container as stopped.
wait_stopped() {
  local i
  for ((i = 0; i < 50; i++)); do
    is_stopped "$1" && return 0
    sleep 0.1
  done
  return 1
}

inspect() { dk 30 inspect --type container -f "$2" "$1"; }

# Every running (also paused or restarting) container that mounts the volume.
volume_users() {
  dk 30 ps --no-trunc --filter "volume=$HUB_VOLUME" --format '{{.Names}}'
}

image_of() {
  local label
  label="$(inspect "$1" "{{index .Config.Labels \"$IMAGE_LABEL\"}}")" || return 1
  if [[ -z $label || $label == '<no value>' ]]; then
    label="$(inspect "$1" '{{.Config.Image}}')" || return 1
  fi
  printf '%s\n' "$label"
}

# ── Configuration ──

load_config() {
  local file=$1 required=$2 line key value
  if [[ ! -f $file ]]; then
    [[ $required == 0 ]] || die "no config file at $file"
    return 0
  fi
  while IFS= read -r line || [[ -n $line ]]; do
    [[ $line =~ ^[[:space:]]*(#|$) ]] && continue
    [[ $line =~ ^(HUB_[A-Z_]+)=(.*)$ ]] || die "$file: not a KEY=VALUE line: $line"
    key=${BASH_REMATCH[1]}
    value=${BASH_REMATCH[2]}
    if [[ $value =~ ^\"(.*)\"$ || $value =~ ^\'(.*)\'$ ]]; then
      value=${BASH_REMATCH[1]}
    fi
    [[ " ${CONFIG_KEYS[*]} " == *" $key "* ]] || die "$file: unknown setting $key"
    # The environment wins over the file.
    [[ -n ${!key+set} ]] || printf -v "$key" '%s' "$value"
  done <"$file"
}

configure() {
  : "${HUB_NAME:=}" "${HUB_NETWORK:=}" "${HUB_ALIAS:=}" "${HUB_VOLUME:=}"
  : "${HUB_DATA_DIR:=/app/data}"
  : "${HUB_DATABASE:=$HUB_DATA_DIR/offdesk.db}"
  : "${HUB_ENV_FILE:=}" "${HUB_PUBLIC_URL:=}" "${HUB_LEGACY_CONTAINER:=}"
  : "${HUB_KEEP_BACKUPS:=10}" "${HUB_PORT:=4317}" "${HUB_PUBLISH:=}"
  : "${HUB_HEALTH_TIMEOUT:=20}" "${HUB_REHEARSAL_TIMEOUT:=60}"
  : "${HUB_PUBLIC_TIMEOUT:=15}"

  local key
  for key in HUB_NAME HUB_NETWORK HUB_ALIAS HUB_VOLUME HUB_ENV_FILE; do
    [[ -n ${!key} ]] || die "$key is not set"
  done
  for key in HUB_NAME HUB_VOLUME; do
    [[ ${!key} =~ ^[A-Za-z0-9][A-Za-z0-9_.-]+$ ]] || die "$key is not a valid docker name"
  done
  for key in HUB_KEEP_BACKUPS HUB_PORT HUB_HEALTH_TIMEOUT HUB_REHEARSAL_TIMEOUT HUB_PUBLIC_TIMEOUT; do
    [[ ${!key} =~ ^[1-9][0-9]*$ ]] || die "$key must be a positive number"
  done
  [[ $HUB_DATA_DIR == /* && $HUB_DATA_DIR != */ ]] || die "HUB_DATA_DIR must be an absolute path without a trailing slash"
  [[ $HUB_DATABASE == "$HUB_DATA_DIR"/* ]] || die "HUB_DATABASE must be inside HUB_DATA_DIR"

  BLUE=$HUB_NAME-blue
  GREEN=$HUB_NAME-green
  [[ $HUB_LEGACY_CONTAINER != "$BLUE" && $HUB_LEGACY_CONTAINER != "$GREEN" ]] ||
    die "HUB_LEGACY_CONTAINER must not be one of the slots"
  BACKUP_HELPER=$HUB_NAME-backup
  COPY_HELPER=$HUB_NAME-copy
  REHEARSAL=$HUB_NAME-rehearsal
  PLACEHOLDER=$HUB_NAME-placeholder
  REHEARSAL_VOLUME=$HUB_NAME-rehearsal-data
  BACKUP_DIR=$HUB_DATA_DIR/backups-auto
  : "${HUB_STATE_DIR:=${XDG_STATE_HOME:-$HOME/.local/state}/offdesk-deploy/$HUB_NAME}"
}

check_env_file() {
  [[ -f $HUB_ENV_FILE ]] || die "no env file at $HUB_ENV_FILE (see '$PROG init')"
  local mode
  mode="$(stat -c %a "$HUB_ENV_FILE")"
  [[ $mode == 600 || $mode == 400 ]] || die "$HUB_ENV_FILE holds secrets: chmod 600 it (it is $mode)"
}

open_state() {
  (umask 077 && mkdir -p "$HUB_STATE_DIR")
  LOG_FILE=$HUB_STATE_DIR/deploy.log
}

take_lock() {
  open_state
  exec 9>>"$HUB_STATE_DIR/lock"
  flock -n 9 || die "another deploy or rollback is running (lock $HUB_STATE_DIR/lock)"
  HELPERS=1
}

# ── State: which container was switched to, and from which ──

state_get() {
  local key value
  [[ -f $HUB_STATE_DIR/state ]] || return 0
  while IFS='=' read -r key value; do
    if [[ $key == "$1" ]]; then printf '%s\n' "$value"; fi
  done <"$HUB_STATE_DIR/state"
}

state_write() {
  printf 'active=%s\nprevious=%s\n' "$1" "$2" >"$HUB_STATE_DIR/state.tmp" &&
    mv -f "$HUB_STATE_DIR/state.tmp" "$HUB_STATE_DIR/state"
}

# ── Health ──

# Runs inside a hub container. "strict" needs /healthz; "lax" also accepts
# /api/version from a hub too old to have /healthz (those answer it with the
# web app's HTML). A 503 from /healthz is a failure either way.
# shellcheck disable=SC2016
PROBE='
port=$1 mode=$2 tries=$3
get() {
  exec 3<>"/dev/tcp/127.0.0.1/$port" || return 1
  printf "GET %s HTTP/1.0\r\nHost: localhost\r\nConnection: close\r\n\r\n" "$1" >&3
  timeout 2 cat <&3
}
check() {
  local r
  r=$(get /healthz) || true
  case $r in
    "HTTP/1."?" 200"*"\"ok\":true"*) return 0 ;;
    "HTTP/1."?" 503"*) return 1 ;;
  esac
  [ "$mode" = lax ] || return 1
  r=$(get /api/version) || true
  case $r in
    "HTTP/1."?" 200"*"{\"hub\":"*) return 0 ;;
  esac
  return 1
}
for ((i = 0; i < tries; i++)); do
  check 2>/dev/null && exit 0
  sleep 0.1
done
exit 1
'

probe() { # container mode tries
  dk 5 exec "$1" bash -c "$PROBE" probe "$HUB_PORT" "$2" "$3" >/dev/null 2>&1
}

# Polls every 100ms. Gives up early if the container exits or restarts.
wait_healthy() { # container mode seconds
  local deadline state restarts
  deadline=$(($(now_ms) + $3 * 1000))
  while (($(now_ms) < deadline)); do
    probe "$1" "$2" 5 && return 0
    state="$(container_status "$1")" || state=unknown
    restarts="$(inspect "$1" '{{.RestartCount}}' 2>/dev/null)" || restarts=0
    if [[ $state != running && $state != unknown ]] || ((restarts > 0)); then
      log "$1 exited (state $state, restarts $restarts)"
      return 1
    fi
    sleep 0.1
  done
  log "$1 was not healthy within ${3}s"
  return 1
}

public_ok() { # mode
  local base=${HUB_PUBLIC_URL%/} r
  r="$(curl -s --max-time 5 -w '\n%{http_code}' "$base/healthz" 2>/dev/null)" || return 1
  [[ $r == *'"ok":true'*$'\n200' ]] && return 0
  [[ $1 == lax && $r != *$'\n503' ]] || return 1
  r="$(curl -s --max-time 5 -w '\n%{http_code}' "$base/api/version" 2>/dev/null)" || return 1
  [[ $r == '{"hub":'*$'\n200' ]]
}

wait_public() { # mode
  [[ -n $HUB_PUBLIC_URL ]] || return 0
  local deadline
  deadline=$(($(now_ms) + HUB_PUBLIC_TIMEOUT * 1000))
  while (($(now_ms) < deadline)); do
    public_ok "$1" && return 0
    sleep 0.2
  done
  return 1
}

show_logs() {
  local out
  out="$(dk 30 logs --tail 20 "$1" 2>&1)" || return 0
  log "last log lines of $1:"
  log_block "$out"
}

# ── Finding the running hub ──

# Sets ACTIVE and ACTIVE_RUNNING from what docker is actually running.
find_active() { # allow_stopped
  local users name
  users="$(volume_users)" || die "cannot list containers"
  local -a running=()
  while read -r name; do
    [[ -z $name ]] || running+=("$name")
  done <<<"$users"

  ((${#running[@]} <= 1)) ||
    die "more than one running container uses volume $HUB_VOLUME: ${running[*]}"
  if ((${#running[@]} == 1)); then
    ACTIVE=${running[0]}
    ACTIVE_RUNNING=1
    [[ $ACTIVE == "$BLUE" || $ACTIVE == "$GREEN" || $ACTIVE == "$HUB_LEGACY_CONTAINER" ]] ||
      die "$ACTIVE uses volume $HUB_VOLUME but is neither a slot nor HUB_LEGACY_CONTAINER"
    return 0
  fi

  [[ $1 == 1 ]] ||
    die "no running hub uses volume $HUB_VOLUME (if that is expected, pass --allow-stopped)"
  ACTIVE_RUNNING=0
  ACTIVE="$(state_get active)"
  if [[ -z $ACTIVE || "$(container_status "$ACTIVE")" == absent ]]; then
    local -a found=()
    for name in "$BLUE" "$GREEN" "$HUB_LEGACY_CONTAINER"; do
      [[ -n $name && "$(container_status "$name")" != absent ]] && found+=("$name")
    done
    ((${#found[@]} == 1)) ||
      die "cannot tell which stopped container was the hub (found: ${found[*]:-none})"
    ACTIVE=${found[0]}
  fi
  log "no hub is running; treating the stopped $ACTIVE as the current one"
}

# Refuses a config that would give the new container different data or no
# route from the proxy, and warns about settings that are not carried over.
check_matches_config() {
  local dest database networks other
  dest="$(inspect "$1" "{{range .Mounts}}{{if eq .Name \"$HUB_VOLUME\"}}{{.Destination}}{{end}}{{end}}")"
  [[ $dest == "$HUB_DATA_DIR" ]] ||
    die "$1 mounts $HUB_VOLUME at '${dest}', not at HUB_DATA_DIR=$HUB_DATA_DIR"
  database="$(inspect "$1" '{{range .Config.Env}}{{println .}}{{end}}' |
    sed -n 's/^DATABASE_PATH=//p' | tail -n 1)" # docker uses the last one
  [[ -z $database || $database == "$HUB_DATABASE" ]] ||
    die "$1 uses DATABASE_PATH=$database, not HUB_DATABASE=$HUB_DATABASE"
  # shellcheck disable=SC2016
  networks="$(inspect "$1" '{{range $name, $_ := .NetworkSettings.Networks}}{{println $name}}{{end}}')"
  grep -qxF -- "$HUB_NETWORK" <<<"$networks" || die "$1 is not on network $HUB_NETWORK"

  other="$(grep -vxF -- "$HUB_NETWORK" <<<"$networks" | tr '\n' ' ')" || true
  [[ -z ${other// /} ]] || log "warning: $1 is also on networks the new container won't join: $other"
  other="$(inspect "$1" "{{range .Mounts}}{{if ne .Name \"$HUB_VOLUME\"}}{{.Destination}} {{end}}{{end}}")"
  [[ -z ${other// /} ]] || log "warning: $1 has mounts the new container won't get: $other"
  # shellcheck disable=SC2016
  other="$(inspect "$1" '{{range $port, $_ := .HostConfig.PortBindings}}{{$port}} {{end}}')"
  [[ -z ${other// /} || -n $HUB_PUBLISH ]] ||
    log "warning: $1 publishes ports ($other) and HUB_PUBLISH is empty: the new container won't"
}

# ── Backup, rehearsal, new container ──

can_back_up() { # image
  dk 30 run --rm --name "$BACKUP_HELPER" --label "$HELPER_LABEL=$HUB_NAME" \
    --network none --entrypoint offdesk-hub "$1" backup --help >/dev/null 2>&1
}

# Online copy of the live database, made by IMAGE. Sets BACKUP.
take_backup() { # image
  local target out
  target=$BACKUP_DIR/hub-$(date -u +%Y%m%dT%H%M%SZ)-$$.db
  remove_helpers
  # shellcheck disable=SC2016
  if ! out="$(dk 600 run --rm --name "$BACKUP_HELPER" --label "$HELPER_LABEL=$HUB_NAME" \
    --network none --env-file "$HUB_ENV_FILE" -e "DATABASE_PATH=$HUB_DATABASE" \
    -v "$HUB_VOLUME:$HUB_DATA_DIR" --entrypoint bash "$1" \
    -c 'umask 077; mkdir -p -- "$1" && exec offdesk-hub backup "$2"' _ "$BACKUP_DIR" "$target" 2>&1)"; then
    log_block "$out"
    return 1
  fi
  BACKUP=$target
  log "backup: $BACKUP (volume $HUB_VOLUME)"
}

# Removes this script's throw-away containers and volume, nothing else.
remove_helpers() {
  local name label
  for name in "$BACKUP_HELPER" "$COPY_HELPER" "$REHEARSAL" "$PLACEHOLDER"; do
    label="$(inspect "$name" "{{index .Config.Labels \"$HELPER_LABEL\"}}" 2>/dev/null)" || continue
    [[ $label == "$HUB_NAME" ]] || continue
    dkq 60 rm -f "$name" || true
  done
  label="$(dk 30 volume inspect -f "{{index .Labels \"$HELPER_LABEL\"}}" "$REHEARSAL_VOLUME" 2>/dev/null)" || return 0
  [[ $label == "$HUB_NAME" ]] || return 0
  dkq 60 volume rm "$REHEARSAL_VOLUME" || true
}

# Runs IMAGE with no network on a copy of the backup: it must become healthy
# and stop cleanly. The copy holds webhooks, bridges and Bot jobs, which must
# not fire, hence no network.
rehearse() { # image
  local code
  log "rehearsal: starting the new image on a copy of the backup, with no network"
  remove_helpers
  dkq 60 volume create --label "$HELPER_LABEL=$HUB_NAME" "$REHEARSAL_VOLUME" || die "rehearsal: no volume"
  # shellcheck disable=SC2016
  dkq 600 run --rm --name "$COPY_HELPER" --label "$HELPER_LABEL=$HUB_NAME" --network none \
    -v "$HUB_VOLUME:/live:ro" -v "$REHEARSAL_VOLUME:/copy" --entrypoint bash "$1" \
    -c 'umask 077; mkdir -p -- "$(dirname -- "/copy/$2")" && cp -- "/live/$1" "/copy/$2"' \
    _ "${BACKUP#"$HUB_DATA_DIR"/}" "${HUB_DATABASE#"$HUB_DATA_DIR"/}" ||
    die "rehearsal: could not copy the backup"
  dkq 60 create --name "$REHEARSAL" --label "$HELPER_LABEL=$HUB_NAME" --network none --restart no \
    --env-file "$HUB_ENV_FILE" -e "DATABASE_PATH=$HUB_DATABASE" \
    -v "$REHEARSAL_VOLUME:$HUB_DATA_DIR" "$1" || die "rehearsal: could not create the container"
  dkq 60 start "$REHEARSAL" || die "rehearsal failed: the new image does not start; the live hub was not touched"
  if ! wait_healthy "$REHEARSAL" strict "$HUB_REHEARSAL_TIMEOUT"; then
    show_logs "$REHEARSAL"
    die "rehearsal failed: the new image is not healthy; the live hub was not touched"
  fi
  dkq 60 stop -t 10 "$REHEARSAL" || die "rehearsal failed: could not stop it; the live hub was not touched"
  code="$(inspect "$REHEARSAL" '{{.State.ExitCode}}')"
  if [[ $code != 0 ]]; then
    show_logs "$REHEARSAL"
    die "rehearsal failed: the new image did not stop cleanly (exit $code); the live hub was not touched"
  fi
  remove_helpers
  log "rehearsal passed"
}

create_slot() { # slot image_id image_ref
  local state
  state="$(container_status "$1")" || die "cannot inspect $1"
  if [[ $state != absent ]]; then
    is_stopped "$1" || die "$1 is $state; expected the idle slot to be stopped"
    # It stops being a rollback target the moment it is replaced.
    if [[ "$(state_get previous)" == "$1" ]]; then
      state_write "$ACTIVE" ""
    fi
    dkq 60 rm "$1" || die "cannot remove the old $1"
  fi
  local -a publish=()
  [[ -z $HUB_PUBLISH ]] || publish=(-p "$HUB_PUBLISH")
  # Restart policy "no" until it is started, so that it can never come up
  # next to the live hub.
  dkq 60 create --name "$1" --restart no \
    --network "$HUB_NETWORK" --network-alias "$HUB_ALIAS" \
    --label "$SLOT_LABEL=$HUB_NAME" --label "$IMAGE_LABEL=$3" --label "$NO_WATCHTOWER" \
    --env-file "$HUB_ENV_FILE" -e "DATABASE_PATH=$HUB_DATABASE" \
    -v "$HUB_VOLUME:$HUB_DATA_DIR" "${publish[@]}" "$2" || die "cannot create $1"
  log "created $1"
}

# ── Switching ──

# Starts a stopped hub, but only when nothing else is using the data.
start_hub() {
  local users
  users="$(volume_users)" || return 1
  if [[ -n $users && $users != "$1" ]]; then
    log "refusing to start $1: the volume is in use by: ${users//$'\n'/ }"
    return 1
  fi
  dkq 60 update --restart unless-stopped "$1" || return 1
  dkq 60 start "$1"
}

# Keeps the alias resolvable while neither hub runs. Otherwise docker asks the
# host's DNS server, which may take seconds or make up an address. Nothing
# listens in it, so the proxy is refused at once, and tries the hub's address
# as long as there is one.
start_placeholder() { # container whose image to use
  local image
  if ! image="$(inspect "$1" '{{.Image}}')" ||
    ! dkq 60 run -d --rm --name "$PLACEHOLDER" --label "$HELPER_LABEL=$HUB_NAME" \
      --network "$HUB_NETWORK" --network-alias "$HUB_ALIAS" --entrypoint sleep "$image" 600; then
    log "warning: no placeholder; the outage may last a few seconds longer"
  fi
}

# Stops OLD and starts NEW. Any exit while PHASE=switching is rolled back by
# on_exit.
switch_to() { # new old new_mode
  local started_at users
  NEW=$1
  OLD=$2
  PHASE=switching
  remove_helpers
  start_placeholder "$NEW"
  log "stopping $OLD"
  started_at=$(now_ms)
  dkq 90 stop -t 10 "$OLD" || die "could not stop $OLD"
  wait_stopped "$OLD" || die "$OLD is still running after stop"
  # So that a reboot can't bring it back next to the new one.
  dkq 60 update --restart no "$OLD" || die "could not disable restart of $OLD"
  users="$(volume_users)" || die "cannot list containers"
  [[ -z $users ]] || die "the volume is still in use by: ${users//$'\n'/ }"

  log "starting $NEW"
  start_hub "$NEW" || die "could not start $NEW"
  wait_healthy "$NEW" "$3" "$HUB_HEALTH_TIMEOUT" || {
    show_logs "$NEW"
    die "$NEW did not become healthy"
  }
  log "$NEW is healthy; gap from stop to healthy: $(($(now_ms) - started_at)) ms"
  remove_helpers
  wait_public "$3" || die "the public URL does not answer through $NEW"
  state_write "$NEW" "$OLD" || die "could not record the switch"
  PHASE=idle
}

# Puts OLD back after a failed switch. Never starts it while NEW may run.
recover() {
  local state
  log "SWITCH FAILED: going back to $OLD"
  state="$(container_status "$NEW")" || state=unknown
  if [[ $state != absent ]]; then
    dkq 60 update --restart no "$NEW" || true
    dkq 90 stop -t 10 "$NEW" || true
  fi
  if ! wait_stopped "$NEW"; then
    log "CANNOT CONFIRM that $NEW is stopped, so $OLD was NOT started."
    log "Stop $NEW by hand, then: docker update --restart unless-stopped $OLD && docker start $OLD"
    return 1
  fi
  if ! start_hub "$OLD"; then
    log "COULD NOT START $OLD. By hand: docker update --restart unless-stopped $OLD && docker start $OLD"
    return 1
  fi
  if ! wait_healthy "$OLD" lax "$HUB_HEALTH_TIMEOUT"; then
    show_logs "$OLD"
    log "$OLD was started but is NOT healthy. Check it now."
    return 1
  fi
  if wait_public lax; then
    log "rolled back: $OLD is running and healthy again"
  else
    log "rolled back: $OLD is healthy, but the public URL does not answer"
  fi
}

restore_help() {
  [[ -n $BACKUP ]] || return 0
  log "backup taken before this run: $BACKUP (volume $HUB_VOLUME)"
  log "The database was NOT restored: that would lose writes made since. Only if it is damaged,"
  log "stop the hub and run:"
  log "    docker run --rm --network none -v $HUB_VOLUME:$HUB_DATA_DIR --entrypoint bash $(image_of "$OLD") -c \\"
  log "      'cp $HUB_DATABASE $HUB_DATABASE.before-restore; rm -f $HUB_DATABASE-wal $HUB_DATABASE-shm; cp $BACKUP $HUB_DATABASE'"
}

on_signal() {
  log "received SIG$1"
  case $1 in
    INT) exit 130 ;;
    *) exit 143 ;;
  esac
}

on_exit() {
  local code=$?
  trap '' INT TERM QUIT
  set +e
  if [[ $PHASE == switching ]]; then
    ((code != 0)) || code=1
    recover || code=2
    PHASE=idle
    restore_help
  fi
  ((HELPERS == 0)) || remove_helpers
  exit "$code"
}

prune_backups() { # running container
  local out
  # Only files with the names this script writes, and only in backups-auto/.
  # shellcheck disable=SC2016
  out="$(dk 60 exec "$1" bash -c '
    export LC_ALL=C
    shopt -s nullglob
    [[ -d $1 && ! -L $1 ]] || exit 0
    files=()
    for f in "$1"/hub-????????T??????Z-*.db; do
      [[ -f $f && ! -L $f ]] && files+=("$f")
    done
    for ((i = 0; i < ${#files[@]} - $2; i++)); do
      rm -f -- "${files[i]}" && echo "pruned ${files[i]}"
    done
    for f in "$1"/hub-????????T??????Z-*.db.partial-*; do
      rm -f -- "$f" && echo "pruned $f"
    done
    true
  ' _ "$BACKUP_DIR" "$HUB_KEEP_BACKUPS" 2>&1)" || log "warning: pruning old backups failed"
  [[ -z $out ]] || log_block "$out"
}

# ── Commands ──

cmd_deploy() {
  local pull=1 allow_stopped=0 image='' image_id idle
  while (($#)); do
    case $1 in
      --no-pull) pull=0 ;;
      --allow-stopped) allow_stopped=1 ;;
      -*) die "unknown option $1" ;;
      *)
        [[ -z $image ]] || die "one image, please"
        image=$1
        ;;
    esac
    shift
  done
  [[ -n $image ]] || die "which image? $PROG deploy IMAGE"

  take_lock
  check_env_file
  dk 30 volume inspect "$HUB_VOLUME" >/dev/null 2>&1 || die "no volume $HUB_VOLUME"
  dk 30 network inspect "$HUB_NETWORK" >/dev/null 2>&1 || die "no network $HUB_NETWORK"
  find_active "$allow_stopped"
  check_matches_config "$ACTIVE"
  idle=$BLUE
  [[ $ACTIVE != "$BLUE" ]] || idle=$GREEN
  log "current hub: $ACTIVE ($(image_of "$ACTIVE")); deploying $image to $idle"
  # Better to find out now than after the switch that this check can't pass.
  if [[ -n $HUB_PUBLIC_URL ]] && ((ACTIVE_RUNNING)); then
    public_ok lax || die "$HUB_PUBLIC_URL does not answer for the running hub; fix it or unset HUB_PUBLIC_URL"
  fi

  if ((pull)); then
    log "pulling $image"
    dkq 900 pull "$image" || die "pull failed (--no-pull uses a local image)"
  fi
  image_id="$(dk 30 image inspect -f '{{.Id}}' "$image" 2>/dev/null)" || die "no local image $image"

  take_backup "$image_id" || die "backup through the new image failed; the live hub was not touched"
  rehearse "$image_id"
  create_slot "$idle" "$image_id" "$image"
  switch_to "$idle" "$ACTIVE" strict
  log "deployed $image as $idle; '$PROG rollback' goes back to $OLD"
  prune_backups "$idle"
}

cmd_rollback() {
  local allow_stopped=0 target image
  while (($#)); do
    case $1 in
      --allow-stopped) allow_stopped=1 ;;
      *) die "unknown argument $1" ;;
    esac
    shift
  done

  take_lock
  check_env_file
  find_active "$allow_stopped"
  target="$(state_get previous)"
  [[ -n $target && $target != "$ACTIVE" ]] || die "no rollback target recorded"
  [[ "$(container_status "$target")" != absent ]] || die "the rollback target $target no longer exists"
  is_stopped "$target" || die "the rollback target $target is not stopped"
  log "rolling back from $ACTIVE ($(image_of "$ACTIVE")) to $target ($(image_of "$target"))"

  # Best effort: an old image has no backup command.
  for image in "$(inspect "$ACTIVE" '{{.Image}}')" "$(inspect "$target" '{{.Image}}')"; do
    can_back_up "$image" || continue
    take_backup "$image" && break
  done
  [[ -n $BACKUP ]] || log "warning: no backup could be taken; continuing"

  switch_to "$target" "$ACTIVE" lax
  log "rolled back to $target; '$PROG rollback' returns to $OLD"
  [[ -z $BACKUP ]] || prune_backups "$target"
}

cmd_status() {
  local users name health previous state
  open_state
  users="$(volume_users)" || die "cannot list containers"
  if [[ -z $users ]]; then
    log "active: NONE (no running container uses volume $HUB_VOLUME)"
  else
    while read -r name; do
      health=unhealthy
      if probe "$name" strict 1; then
        health=healthy
      elif probe "$name" lax 1; then
        health="healthy (old hub without /healthz)"
      fi
      log "active: $name  image: $(image_of "$name")  health: $health"
    done <<<"$users"
  fi
  previous="$(state_get previous)"
  if [[ -n $previous ]]; then
    state="$(container_status "$previous")"
    if [[ $state == absent ]]; then
      log "rollback target: $previous (missing)"
    else
      log "rollback target: $previous  image: $(image_of "$previous")  state: $state"
    fi
  else
    log "rollback target: none"
  fi

  # Listed from inside a running hub: the volume isn't readable from outside,
  # and a helper container would look like a second hub to a running deploy.
  name=${users%%$'\n'*}
  if [[ -z $name ]]; then
    log "backups: not listed while no hub is running"
    return 0
  fi
  # shellcheck disable=SC2016
  state="$(dk 30 exec "$name" bash -c 'shopt -s nullglob; for f in "$1"/*.db; do echo "$f"; done' _ "$BACKUP_DIR")" ||
    die "cannot list backups"
  if [[ -z $state ]]; then
    log "backups: none"
  else
    log "backups in volume $HUB_VOLUME:"
    log_block "$state"
  fi
}

# Writes HUB_ENV_FILE from a container's environment, leaving out what the
# image sets by itself. Values are never printed.
cmd_init() {
  local force=0 from='' entry key image tmp
  while (($#)); do
    case $1 in
      --force) force=1 ;;
      --from)
        from=${2:?--from needs a container}
        shift
        ;;
      *) die "unknown argument $1" ;;
    esac
    shift
  done
  take_lock
  from=${from:-$HUB_LEGACY_CONTAINER}
  [[ -n $from ]] || die "set HUB_LEGACY_CONTAINER or pass --from CONTAINER"
  [[ $force == 1 || ! -e $HUB_ENV_FILE ]] || die "$HUB_ENV_FILE exists (--force replaces it)"
  image="$(inspect "$from" '{{.Image}}')" || die "no container $from"

  umask 077
  tmp="$(mktemp -d "$HUB_STATE_DIR/init.XXXXXX")"
  # NUL-separated, so that a newline inside a value is seen as such.
  if ! dk 30 image inspect -f '{{range .Config.Env}}{{.}}{{print "\x00"}}{{end}}' "$image" >"$tmp/image" ||
    ! inspect "$from" '{{range .Config.Env}}{{.}}{{print "\x00"}}{{end}}' >"$tmp/container"; then
    rm -rf -- "$tmp"
    die "cannot read the environment of $from"
  fi

  local -A defaults=()
  while IFS= read -r -d '' entry; do defaults["$entry"]=1; done <"$tmp/image"
  local -a names=() bad=()
  : >"$tmp/env"
  while IFS= read -r -d '' entry; do
    [[ -z ${defaults["$entry"]:-} ]] || continue
    key=${entry%%=*}
    # The script passes it itself, from HUB_DATABASE.
    [[ $key != DATABASE_PATH ]] || continue
    if [[ $entry != *=* || ! $key =~ ^[A-Za-z_][A-Za-z0-9_.-]*$ ]]; then
      bad+=("(a variable with an unusual name)")
    elif [[ $entry == *$'\n'* || $entry == *$'\r' ]] || ((${#entry} >= 65536)); then
      bad+=("$key")
    else
      printf '%s\n' "$entry" >>"$tmp/env"
      names+=("$key")
    fi
  done <"$tmp/container"

  if ((${#bad[@]})); then
    rm -rf -- "$tmp"
    die "an env file can't hold these (newline, over 64KB or bad name): ${bad[*]}. Nothing written."
  fi
  mkdir -p -- "$(dirname -- "$HUB_ENV_FILE")"
  mv -f -- "$tmp/env" "$HUB_ENV_FILE"
  chmod 600 "$HUB_ENV_FILE"
  rm -rf -- "$tmp"
  log "wrote $HUB_ENV_FILE (mode 600) from $from: ${names[*]:-no variables}"
}

main() {
  local config=${DEPLOY_HUB_CONFIG:-} required=1
  if [[ -z $config ]]; then
    config=$HOME/.config/offdesk-deploy/hub.conf
    required=0
  fi
  if [[ ${1:-} == --config ]]; then
    config=${2:?--config needs a file}
    required=1
    shift 2
  fi
  local command=${1:-}
  case $command in
    init | deploy | rollback | status) shift ;;
    -h | --help | help)
      usage
      return 0
      ;;
    *)
      usage >&2
      return 64
      ;;
  esac

  load_config "$config" "$required"
  configure

  # A dropped ssh session (SIGHUP, then a closed pipe) must not leave a switch
  # half done.
  trap '' HUP PIPE
  trap 'on_signal INT' INT
  trap 'on_signal TERM' TERM
  trap 'on_signal QUIT' QUIT
  trap on_exit EXIT

  "cmd_$command" "$@"
}

main "$@"
