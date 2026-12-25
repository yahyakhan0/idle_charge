#!/system/bin/sh
# Action button cycles IDLE -> CAP -> NORMAL -> IDLE. CAP is skipped when it
# can't work (battery already at the limit, level unreadable, watcher dead).
MODDIR=${0%/*}
. "$MODDIR/common.sh"

if [ ! -e "$NODE" ]; then
  log "action: charging node not found ($NODE)"
  echo "✖ Charging node not found:"
  echo "$NODE"
  exit 1
fi

rd "$STATE"; old=$v
rd "$OVR"; ovr_app=$v
if [ -n "$ovr_app" ]; then
  cur=${old:-idle}
else
  rd "$NODE"
  if [ "$v" = 1 ]; then cur=idle
  elif [ "$old" = cap ]; then cur=cap
  else cur=normal
  fi
fi

why=
case $cur in
  idle)
    new=cap
    if ! l=$(level); then why="battery level unreadable"
    elif [ "$l" -ge "$LIMIT" ]; then why="battery already at $l%"
    elif ! watcher_alive; then why="watcher not running, reboot to fix"
    fi
    [ -n "$why" ] && new=normal
    ;;
  cap) new=normal ;;
  *) new=idle ;;
esac

dlog "action: cur=$cur -> new=$new (old_state=${old:-unset}, ovr=${ovr_app:-none}, limit=$LIMIT)"

if [ -n "$ovr_app" ]; then
  echo "$new" > "$STATE"
  log "action: queued $new (per-app idle active for $ovr_app)${why:+ (cap skipped: $why)}"
  echo "⚡ IDLE stays active for $ovr_app"
  echo "Will switch to $new when you leave it"
  [ -n "$why" ] && echo "(Cap $LIMIT skipped: $why)"
  exit 0
fi

if [ "$new" = idle ]; then val=1; else val=0; fi

# State goes first, so the watcher and boot scripts never fight this write
echo "$new" > "$STATE"
if ! set_node "$val"; then
  if [ -n "$old" ]; then echo "$old" > "$STATE"; else rm -f "$STATE" 2>/dev/null; fi
  echo "✖ Write failed. Node reads: $v"
  log "action: $cur -> $new FAILED (restored state=${old:-unset})"
  exit 1
fi

log "action: $cur -> $new${why:+ (cap skipped: $why)}"
case $new in
  idle)
    wake_off
    set_desc "$DESC_IDLE"
    echo "⚡ IDLE: running off charger, battery paused" ;;
  cap)
    wake_on
    set_desc "$DESC_CAP"
    echo "🎯 CAP $LIMIT: charging, switches to idle at $LIMIT%" ;;
  normal)
    wake_off
    set_desc "$DESC_NORMAL"
    echo "🔋 NORMAL: charging, no limit"
    [ -n "$why" ] && echo "(Cap $LIMIT skipped: $why)" ;;
esac

sleep 1
rd "$BAT/status"; st=$v
if [ -n "$st" ] && l=$(level); then
  echo "Battery: ${l}% ($st)"
fi
exit 0
