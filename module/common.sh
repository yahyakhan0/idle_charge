# Shared settings/helpers. Each script sets MODDIR, then sources this file.

NODE=/sys/devices/platform/soc/soc:qcom,pmic_glink/soc:qcom,pmic_glink:qcom,battery_charger/force_charging_disable
BAT=/sys/class/power_supply/battery
QC=/sys/class/qcom-battery
USB=/sys/class/power_supply/usb
CONF=/data/adb/idle_charge.conf
# Reset defaults before sourcing CONF so removed keys clear on re-source (service.sh loop)
LIMIT=60                          # Cap mode stops here, then switches to idle
DEBUG=1                           # Verbose debug logging enabled by default
[ -f "$CONF" ] && . "$CONF"       # WebUI settings, may override LIMIT/DEBUG
STATE=/dev/.idle_charge_mode      # idle|cap|normal; /dev is tmpfs, so it's gone after reboot
WATCHPID=/dev/.idle_charge_watch  # PID of the service.sh loop
WAKELOCK=/sys/power/wake_lock
WAKEUNLOCK=/sys/power/wake_unlock
WAKESTATE=/dev/.idle_charge_wake  # 1|0 last logged wakelock state
ERRDIR=/dev/.idle_charge_err      # deduplicates repeated 1s loop error logs
LOG=$MODDIR/log.txt
LOG_PREV=$MODDIR/log.prev.txt
LOG_MAX=524288                    # 512 KiB log cap before rotation

DESC_IDLE="⚡ IDLE: running off charger, battery paused. Action = next mode."
DESC_CAP="🎯 CAP $LIMIT: charging to $LIMIT%, then idle. Action = next mode."
DESC_DONE="⚡ IDLE: stopped at $LIMIT%. Action = next mode."
DESC_NORMAL="🔋 NORMAL: charging, no limit. Action = next mode."
DESC_FAIL="⚠️ Could not write the charging node. See log.txt in the module folder."

rd() { v=; read -r v 2>/dev/null < "$1"; }   # read a file without forking (avoid mksh 'r' alias)

# Each line gets seconds-since-boot, so you can see how early a step ran
log() {
  rd /proc/uptime
  echo "[${v%% *}s] $*" >> "$LOG" 2>/dev/null
}

dlog() {
  [ "${DEBUG:-1}" = 1 ] || return 0
  log "[DBG] $*"
}

# Logs a message only when it differs from the last message logged under $1 (prevents 1s loop spam)
log_once() {
  _k=$1; shift
  _msg="$*"
  [ -d "$ERRDIR" ] || mkdir -p "$ERRDIR" 2>/dev/null
  rd "$ERRDIR/$_k"
  [ "$v" = "$_msg" ] && return 0
  printf '%s\n' "$_msg" > "$ERRDIR/$_k" 2>/dev/null
  log "$_msg"
}

log_rotate() {
  [ -f "$LOG" ] || return 0
  _sz=$(wc -c < "$LOG" 2>/dev/null)
  case $_sz in ''|*[!0-9]*) return 0 ;; esac
  [ "$_sz" -ge "$LOG_MAX" ] || return 0
  mv -f "$LOG" "$LOG_PREV" 2>/dev/null || return 0
  log "log rotated (previous log moved to log.prev.txt, ${_sz} bytes)"
}

# Centralized sysfs node writer with before/after readback and debug logging.
# Args: $1=path $2=value $3=label [$4=err_key for deduplicating repeated failures in loops]
# On failure, sets $v to the readback value for caller error messages.
wr_node() {
  _p=$1 _val=$2 _lbl=$3 _ek=${4:-}
  if [ ! -e "$_p" ]; then
    _msg="[ERR] write $_lbl ($_p) <- $_val: node missing"
    if [ -n "$_ek" ]; then log_once "$_ek" "$_msg"; else log "$_msg"; fi
    v=
    return 2
  fi
  rd "$_p"; _before=$v
  _err=$({ echo "$_val" > "$_p"; } 2>&1); _rc=$?
  rd "$_p"; _after=$v
  if [ "$_rc" -eq 0 ] && [ "$_after" = "$_val" ]; then
    [ -n "$_ek" ] && rm -f "$ERRDIR/$_ek" 2>/dev/null
    dlog "[NODE] $_lbl ($_p): ${_before:-?} -> $_val (ok, read=$_after)"
    v=$_after
    return 0
  fi
  if [ -n "$_err" ]; then
    _err=$(printf '%s' "$_err" | tr '\n' ' ')
    _msg="[ERR] write $_lbl ($_p): ${_before:-?} -> $_val (FAIL rc=$_rc, read=${_after:-?}, err=$_err)"
  else
    _msg="[ERR] write $_lbl ($_p): ${_before:-?} -> $_val (FAIL rc=$_rc, read=${_after:-?})"
  fi
  if [ -n "$_ek" ]; then log_once "$_ek" "$_msg"; else log "$_msg"; fi
  v=$_after
  return 1
}

# $1: 1 = idle, 0 = charge, [$2: err_key]. Succeeds only if the node reads the value back.
set_node() {
  wr_node "$NODE" "$1" "force_charging_disable" "${2:-}"
}

set_desc() {
  [ -f "$MODDIR/module.prop" ] || return 0
  sed -i "s|^description=.*|description=$1|" "$MODDIR/module.prop" 2>/dev/null
  dlog "desc: $1"
}

save_conf() {
  touch "$CONF" 2>/dev/null || return 1
  sed -i "/^$1=/d" "$CONF" 2>/dev/null
  echo "$1=$2" >> "$CONF" 2>/dev/null || return 1
  dlog "conf: set $1=$2"
}

# Numeric PID check (kept simple for compatibility across Android and mock tests)
watcher_alive() {
  rd "$WATCHPID"
  case $v in ''|*[!0-9]*) return 1 ;; esac
  kill -0 "$v" 2>/dev/null
}

# Battery percent. Fails if it can't be read or isn't a number.
level() {
  rd "$BAT/capacity"
  case $v in ''|*[!0-9]*) return 1 ;; esac
  echo "$v"
}

# Keeps the phone from sleeping past the limit. Expires after 30 s on its own,
# so it can't stay stuck if the loop dies. Logs only state changes and errors.
wake_on() {
  _err=$({ echo "idle_charge 30000000000" > "$WAKELOCK"; } 2>&1); _rc=$?
  if [ "$_rc" -ne 0 ]; then
    log_once wake_on "[ERR] wake_lock on failed (rc=$_rc${_err:+, err=$_err})"
    return 1
  fi
  rm -f "$ERRDIR/wake_on" 2>/dev/null
  rd "$WAKESTATE"
  if [ "$v" != 1 ]; then
    echo 1 > "$WAKESTATE" 2>/dev/null
    dlog "[NODE] wake_lock: off -> on (30s lease)"
  fi
}

wake_off() {
  rd "$WAKESTATE"; _was=$v
  if [ "$_was" != 1 ]; then
    [ "$_was" = 0 ] || echo 0 > "$WAKESTATE" 2>/dev/null
    rm -f "$ERRDIR/wake_off" 2>/dev/null
    return 0
  fi
  _err=$({ echo idle_charge > "$WAKEUNLOCK"; } 2>&1); _rc=$?
  if [ "$_rc" -ne 0 ]; then
    # Android returns -EINVAL if the self-expiring wakelock already expired
    if ! grep -qw idle_charge "$WAKELOCK" 2>/dev/null; then
      echo 0 > "$WAKESTATE" 2>/dev/null
      rm -f "$ERRDIR/wake_off" 2>/dev/null
      dlog "[NODE] wake_unlock: already expired/released"
      return 0
    fi
    log_once wake_off "[ERR] wake_unlock failed (rc=$_rc${_err:+, err=$_err})"
    return 1
  fi
  rm -f "$ERRDIR/wake_off" 2>/dev/null
  echo 0 > "$WAKESTATE" 2>/dev/null
  dlog "[NODE] wake_unlock: 1 -> off"
}

# ---- per-app idle (service.sh, webui.sh, action.sh) ----
APPS=/data/adb/idle_charge_apps.txt
OVR=/dev/.idle_charge_app        # package currently forcing idle
TOP=/dev/cpuset/top-app/cgroup.procs

# ---- charger status. Read-only: the one charging node this module writes is $NODE ----
PG=/sys/devices/platform/soc/soc:qcom,pmic_glink
QB=$PG/soc:qcom,pmic_glink:qcom,battery_charger
QG=$PG/soc:qcom,pmic_glink:mmi,qti-glink-charger
MMI=/sys/devices/platform/soc/soc:mmi,charger
CAPS="icl pd hvdcp dcp suspend"
[ -d "$ERRDIR" ] || mkdir -p "$ERRDIR" 2>/dev/null

capinfo() {  # path and firmware default (genevn)
  case $1 in
    icl) p=$QG/force_pmic_icl d=0 ;;
    pd) p=$MMI/pd_pmax d=20000 ;;
    hvdcp) p=$MMI/hvdcp_pmax d=15000 ;;
    dcp) p=$MMI/dcp_pmax d=10000 ;;
    suspend) p=$QB/force_charger_suspend d=0 ;;
  esac
}

# Logs a compact snapshot of live charger & control nodes for debugging
log_snap() {
  [ "${DEBUG:-1}" = 1 ] || return 0
  rd "$USB/online"; _uon=$v
  rd "$USB/voltage_now"; _uv=$v
  rd "$USB/current_now"; _ui=$v
  rd "$USB/input_current_limit"; _uicl=$v
  rd "$BAT/status"; _bst=$v
  rd "$BAT/current_now"; _bi=$v
  rd "$NODE"; _nd=$v
  rd "$QB/force_charger_suspend"; _cs=$v
  rd "$QG/force_usb_suspend"; _us=$v
  rd "$QG/force_pmic_icl"; _ficl=$v
  rd "$QC/restrict_chg"; _rcg=$v
  rd "$QC/restrict_cur"; _rcr=$v
  rd "$MMI/pd_pmax"; _pd=$v
  log "[DBG] [SNAP:$1] usb_on=${_uon:-?} uv=${_uv:-?} ui=${_ui:-?} uicl=${_uicl:-?} bat=${_bst:-?}/${_bi:-?} node=${_nd:-?} sus=${_cs:-?} usb_sus=${_us:-?} icl=${_ficl:-?} rchg=${_rcg:-?} rcur=${_rcr:-?} pd=${_pd:-?}"
}

fg_app() {
  app=
  [ -s "$APPS" ] && [ -r "$TOP" ] || return 1
  cr=$(printf '\r')
  list=" "
  while read -r a; do
    a=${a%"$cr"}
    [ -n "$a" ] && list="$list$a "
  done < "$APPS"
  while read -r pid; do
    pid=${pid%"$cr"}
    [ -n "$pid" ] || continue
    c=; read -r c 2>/dev/null < "/proc/$pid/cmdline"
    c=${c%%:*}
    [ -n "$c" ] || continue
    case $list in *" $c "*) app=$c; return 0 ;; esac
  done < "$TOP"
  return 1
}

# Returns 0 while a listed app is in front (or its restore is still pending)
app_tick() {
  if fg_app; then
    rd "$NODE"
    if [ "$v" != 1 ]; then
      set_node 1 "app_node" || return 0
    else
      rm -f "$ERRDIR/app_node" 2>/dev/null
    fi
    rd "$OVR"; prev_app=$v
    [ "$prev_app" = "$app" ] && return 0
    echo "$app" > "$OVR"; wake_off
    rd "$STATE"; cur_s=$v
    set_desc "⚡ IDLE for $app. Action = next mode."
    log "app: idle for $app (prev=${prev_app:-none}, saved_mode=${cur_s:-idle})"
    return 0
  fi
  [ -f "$OVR" ] || return 1
  rd "$OVR"; old_app=$v
  rd "$STATE"; cur_s=$v
  case $cur_s in
    cap)
      # Avoid 1 -> 0 -> 1 flicker if battery is already at/above LIMIT when leaving the app
      l=$(level) || l=
      if [ -z "$l" ] || [ "$l" -ge "$LIMIT" ]; then
        rd "$NODE"; [ "$v" = 1 ] || set_node 1 "app_node" || return 0
        echo idle > "$STATE"
        wake_off
        set_desc "$DESC_DONE"
        rm -f "$OVR"
        log "app: left ${old_app:-?}, cap limit ${l:-?}% reached (limit=${LIMIT}%) -> idle"
        return 0
      fi
      set_node 0 "app_node" || return 0
      set_desc "$DESC_CAP"
      rm -f "$OVR"
      log "app: left ${old_app:-?}, restored mode=cap (level=${l}%, limit=${LIMIT}%)"
      return 1 ;;
    normal)
      set_node 0 "app_node" || return 0
      set_desc "$DESC_NORMAL"
      rm -f "$OVR"
      log "app: left ${old_app:-?}, restored mode=normal"
      return 1 ;;
    *)
      set_desc "$DESC_IDLE"
      rm -f "$OVR"
      log "app: left ${old_app:-?}, restored mode=idle"
      return 1 ;;
  esac
}
