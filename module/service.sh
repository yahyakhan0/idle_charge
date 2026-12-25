#!/system/bin/sh
# Re-applies idle once after boot, then stays running to enforce the modes.
MODDIR=${0%/*}
. "$MODDIR/common.sh"

rm -rf "$ERRDIR" 2>/dev/null
mkdir -p "$ERRDIR" 2>/dev/null
echo $$ > "$WATCHPID"
log "service: start (pid=$$, debug=$DEBUG, limit=$LIMIT)"

until [ "$(getprop sys.boot_completed)" = 1 ]; do sleep 2; done
dlog "service: sys.boot_completed=1, waiting 10s for charger HAL"
sleep 10

i=0
while :; do
  if [ -f "$STATE" ]; then
    rd "$STATE"
    log "service: mode already set (${v:-?}), leaving it alone"
    break
  fi
  if set_node 1 "svc_boot"; then
    log "service: idle confirmed (attempt $((i + 1)))"
    set_desc "$DESC_IDLE"
    break
  fi
  i=$((i + 1))
  if [ "$i" -ge 5 ]; then
    log "service: FAILED to apply idle after 5 attempts"
    set_desc "$DESC_FAIL"
    break
  fi
  sleep 2
done

failed=
last_st=
rot_n=0
tick() {
  rd "$STATE"; s=$v

  case $s in
    normal) return ;;
    cap) ;;
    *)
      # Idle stays idle, even if the ROM resets the node (e.g. on replug)
      rd "$NODE"; n=$v
      if [ "$n" = 0 ]; then
        if set_node 1 "watch_idle"; then
          log "watch: node was reset to 0, idle re-applied"
          if [ "$s" = idle ]; then set_desc "$DESC_DONE"; else set_desc "$DESC_IDLE"; fi
        fi
      elif [ "$n" = 1 ]; then
        rm -f "$ERRDIR/watch_idle" 2>/dev/null
      fi
      return ;;
  esac

  l=$(level) || l=
  if [ -n "$l" ] && [ "$l" -lt "$LIMIT" ]; then
    rd "$BAT/status"; st=$v
    if [ "$st" != "$last_st" ]; then
      dlog "watch: cap mode level=${l}%/${LIMIT}%, status=${st:-?}"
      last_st=$st
    fi
    # Stay awake only while on a charger
    if [ "$st" = Discharging ]; then wake_off; else wake_on; fi
    return
  fi

  last_st=
  # Limit reached, or level unreadable (never charge blind)
  if set_node 1 "watch_cap"; then
    echo idle > "$STATE"
    wake_off
    failed=
    log "watch: stopped at ${l:-?}%, now idle (limit=${LIMIT}%)"
    set_desc "$DESC_DONE"
  else
    wake_on
    [ -z "$failed" ] && log "watch: write FAILED at ${l:-?}%, retrying" && set_desc "$DESC_FAIL"
    failed=1
  fi
}

dlog "service: entering watch loop"
while :; do
  . "$MODDIR/common.sh"   # picks up cap limit and debug settings changed in the WebUI
  app_tick || tick
  rot_n=$((rot_n + 1))
  if [ "$rot_n" -ge 60 ]; then
    rot_n=0
    log_rotate
  fi
  sleep 1
done
