#!/system/bin/sh
# Run by root manager right after a hot install: swap the old watcher for the new one.
MODDIR=${0%/*}
[ -f "$MODDIR/common.sh" ] || MODDIR=/data/adb/modules/idle_charge
. "$MODDIR/common.sh"

log "hotinstall: start"
rd "$WATCHPID"; pid=$v
if [ -n "$pid" ] && tr '\0' ' ' < "/proc/$pid/cmdline" 2>/dev/null | grep -q 'idle_charge/service.sh'; then
  kill "$pid" 2>/dev/null && { log "hotinstall: stopped old watcher pid=$pid"; echo "- Stopped old watcher"; }
  sleep 1   # let its current loop finish so it can't re-apply a limit below
fi

# The new module.prop has the default text, so restore the current mode's
rd "$STATE"
case $v in
  cap) set_desc "$DESC_CAP" ;;
  normal) set_desc "$DESC_NORMAL" ;;
  idle) set_desc "$DESC_IDLE" ;;
  *) rd "$NODE"; [ "$v" = 1 ] && set_desc "$DESC_IDLE" ;;
esac

# Settings left live by previous versions
has() { grep -q "^s_$1=" "$CONF" 2>/dev/null; }
has step && wr_node "$BAT/charge_control_limit" 0 "charge_control_limit (legacy cleanup)"
# qpnp_adaptive_charge requires lower_limit=-1 BEFORE upper_limit=-1 (otherwise upper becomes 100)
has lower && wr_node /sys/module/qpnp_adaptive_charge/parameters/lower_limit -1 "lower_limit (legacy cleanup)"
has upper && wr_node /sys/module/qpnp_adaptive_charge/parameters/upper_limit -1 "upper_limit (legacy cleanup)"
for f in "$QG/force_usb_suspend" "$QB/factory_image_mode"; do
  rd "$f"; [ "$v" = 1 ] && wr_node "$f" 0 "$f (legacy cleanup)"
done

# Charger limit controls were removed in v1.6.0. Release anything an older version
# left active, since nothing can clear it from the UI now (a reboot would too).
OLD_WANT=/dev/.idle_charge_want
for k in $CAPS; do
  capinfo "$k"; rd "$p"
  [ -n "$v" ] && [ "$v" != "$d" ] || continue
  if [ "$k" = suspend ] || [ -f "$OLD_WANT/$k" ] || has "$k"; then
    wr_node "$p" "$d" "$k (release old limit)"
  fi
done
rd "$QC/restrict_chg"
if [ "$v" = 1 ] && { [ -f "$OLD_WANT/speed" ] || has speed; }; then
  wr_node "$QC/restrict_chg" 0 "restrict_chg (release old limit)"
  wr_node "$QC/restrict_cur" 1000000 "restrict_cur (release old limit)"
fi
rm -rf "$OLD_WANT" 2>/dev/null
[ -f "$CONF" ] && sed -i '/^s_/d; /^BOOT=/d' "$CONF" 2>/dev/null

sh "$MODDIR/service.sh" </dev/null >/dev/null 2>&1 &
log "hotinstall: started new watcher"
echo "- Watcher started, no reboot needed"
