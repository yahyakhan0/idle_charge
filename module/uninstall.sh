#!/system/bin/sh
NODE=/sys/devices/platform/soc/soc:qcom,pmic_glink/soc:qcom,pmic_glink:qcom,battery_charger/force_charging_disable
WATCHPID=/dev/.idle_charge_watch

# Stop the watcher first so it doesn't re-apply idle right after we reset the nodes
pid=
read -r pid 2>/dev/null < "$WATCHPID"
case $pid in
  ''|*[!0-9]*) ;;
  *)
    if tr '\0' ' ' < "/proc/$pid/cmdline" 2>/dev/null | grep -q 'idle_charge/service.sh'; then
      kill "$pid" 2>/dev/null
      sleep 1
    fi ;;
esac

# Restore normal charging before removal
{ echo 0 > "$NODE"; } 2>/dev/null
{ echo idle_charge > /sys/power/wake_unlock; } 2>/dev/null

rm -f /data/adb/idle_charge.conf /data/adb/idle_charge_apps.txt
rm -rf /dev/.idle_charge_want /dev/.idle_charge_mode /dev/.idle_charge_app /dev/.idle_charge_watch /dev/.idle_charge_err /dev/.idle_charge_wake
