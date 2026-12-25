#!/system/bin/sh
# WebUI backend: webui.sh status | set mode|limit|debug VALUE | app PKG 0|1 | apps | log [N] | logclear
case $0 in
  */*) MODDIR=${0%/*} ;;
  *) MODDIR=. ;;
esac
. "$MODDIR/common.sh"

die() { log "[ERR] webui: $*"; echo "$*"; exit 1; }
save() { save_conf "$1" "$2"; }
out() { rd "$2"; [ -n "$v" ] && echo "$1=$v"; }

status() {
  rd "$NODE"; echo "idle=$v"; on=$v
  rd "$STATE"; s=$v
  rd "$OVR"; ovr_app=$v
  if [ -n "$ovr_app" ]; then echo "app=$ovr_app"; echo "mode=${s:-idle}"
  elif [ "$on" = 1 ]; then echo mode=idle
  elif [ "$s" = cap ]; then echo mode=cap
  else echo mode=normal; fi
  for f in capacity status current_now voltage_now temp; do out "$f" "$BAT/$f"; done
  rd "$USB/online"; echo "usb=$v"
  if [ "$v" = 1 ]; then
    out in_current "$USB/current_now"; out in_voltage "$USB/voltage_now"; out in_limit "$USB/input_current_limit"
    rd "$USB/usb_type"
    case $v in
      *\[*) t=${v#*\[}; t=${t%%\]*} ;;
      *) t=$v ;;
    esac
    [ -n "$t" ] && echo "in_type=$t"
  fi
  echo "limit=$LIMIT"; echo "debug=${DEBUG:-1}"
  # charger limits, reported as the driver has them
  rd "$QC/restrict_chg"
  case $v in
    1) out speed "$QC/restrict_cur" ;;
    0) echo "speed=0" ;;
  esac
  for k in $CAPS; do
    capinfo "$k"; out "$k" "$p"
  done
  if [ -s "$APPS" ]; then echo "apps=$(tr '\n' ' ' < "$APPS")"; else echo "apps="; fi
}

case $1 in
status) status ;;
set)
  k=$2 val=$3
  if [ "$k" = mode ]; then
    case $val in
      idle) n=1 desc=$DESC_IDLE ;;
      cap)
        n=0 desc=$DESC_CAP
        watcher_alive || die "Watcher not running, reboot to fix"
        l=$(level) || die "Battery level unreadable"
        [ "$l" -lt "$LIMIT" ] || die "Battery already at ${l}% (limit is ${LIMIT}%)" ;;
      normal) n=0 desc=$DESC_NORMAL ;;
      *) die "Unknown mode" ;;
    esac
    rd "$OVR"; ovr_app=$v
    if [ -n "$ovr_app" ]; then
      echo "$val" > "$STATE"
      log "webui: queued mode $val (per-app idle active for $ovr_app)"
      status
      exit 0
    fi
    # state first, as in action.sh, so the watcher never fights the write
    rd "$STATE"; old=$v
    echo "$val" > "$STATE"
    if ! set_node "$n"; then
      if [ -n "$old" ]; then echo "$old" > "$STATE"; else rm -f "$STATE" 2>/dev/null; fi
      die "Charging node write failed (node reads: $v)"
    fi
    if [ "$val" = cap ]; then wake_on; else wake_off; fi
    set_desc "$desc"; log "webui: mode ${old:-unset} -> $val"
    log_snap "mode_$val"
  else
    case $val in ''|*[!0-9]*) die "Bad value" ;; esac
    case $k in
      debug)
        [ "$val" -le 1 ] || die "Bad value"
        save DEBUG "$val"
        DEBUG=$val
        log "webui: debug logging=$([ "$val" = 1 ] && echo on || echo off)" ;;
      limit)
        [ "$val" -ge 20 ] && [ "$val" -le 100 ] || die "Bad value"
        save LIMIT "$val"; . "$MODDIR/common.sh"
        rd "$STATE"; [ "$v" = cap ] && set_desc "$DESC_CAP" ;;
      *) die "Unknown setting" ;;
    esac
    log "webui: $k=$val"
  fi
  status ;;
app)
  case $2 in ''|*[!A-Za-z0-9._]*) die "Bad package" ;; esac
  touch "$APPS"; sed -i "/^$(echo "$2" | sed 's/\./\\./g')\$/d" "$APPS"
  if [ "$3" = 1 ]; then
    echo "$2" >> "$APPS"
    log "webui: app idle enabled for $2"
  else
    log "webui: app idle disabled for $2"
  fi
  status ;;
apps) pm list packages -3 2>/dev/null | sed 's/^package://;s/\r$//' ;;
log)
  lines=120
  case $2 in ''|*[!0-9]*) ;; *) lines=$2 ;; esac
  [ "$lines" -lt 1 ] && lines=1
  [ "$lines" -gt 500 ] && lines=500
  [ -f "$LOG" ] && tail -n "$lines" "$LOG" ;;
logclear)
  rm -f "$LOG_PREV" 2>/dev/null
  : > "$LOG"
  log "webui: log cleared (debug=$DEBUG)"
  tail -n 20 "$LOG" ;;
esac
exit 0
