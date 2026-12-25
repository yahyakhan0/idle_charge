#!/system/bin/sh
# Earliest hook (runs before zygote). Works in the background so boot isn't held up:
# the node can appear late or ignore writes until the ADSP charger firmware is up.
MODDIR=${0%/*}
. "$MODDIR/common.sh"

[ -s "$LOG" ] && mv -f "$LOG" "$LOG_PREV" 2>/dev/null
: > "$LOG"
ver=$(sed -n 's/^version=//p' "$MODDIR/module.prop" 2>/dev/null)
log "post-fs-data: start (ver=${ver:-?}, debug=$DEBUG, limit=$LIMIT)"

(
  i=0
  while [ "$i" -lt 60 ]; do
    if [ -f "$STATE" ]; then
      rd "$STATE"
      log "post-fs-data: state already set (${v:-?}), stopping"
      exit 0
    fi
    if watcher_alive; then
      log "post-fs-data: service.sh watcher already active, handing off"
      exit 0
    fi
    if [ ! -e "$NODE" ]; then
      log_once pfd_missing "[DBG] post-fs-data: waiting for node $NODE"
    elif set_node 1 "pfd_node"; then
      log "post-fs-data: idle applied (attempt $((i + 1)))"
      set_desc "$DESC_IDLE"
      exit 0
    fi
    i=$((i + 1))
    sleep 1
  done
  log "post-fs-data: node not ready after 60s, service.sh will retry"
) </dev/null >/dev/null 2>&1 &
