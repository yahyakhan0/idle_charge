# Install-time check, sourced by the root manager installer after extraction.
NODE=$(sed -n 's/^NODE=//p' "$MODPATH/common.sh")
VER=$(sed -n 's/^version=//p' "$MODPATH/module.prop")
[ -e "$NODE" ] || abort "! force_charging_disable node not found on this device"

ui_print "- Idle Charge (genevn) ${VER}"
ui_print "- Charging node verified"
ui_print "- Every boot starts in IDLE (runs off charger)"
ui_print "- Action button cycles IDLE -> CAP -> NORMAL until next reboot"
ui_print "- Open WebUI for per-app idle, cap limit, and charger status"

# Apply without a reboot on managers that support hot install
export MODULE_HOT_INSTALL_REQUEST=true
export MODULE_HOT_RUN_SCRIPT=hotinstall.sh
[ "$KSU_HAS_HOT_INSTALL" = true ] || ui_print "- This manager has no hot install: reboot to apply"
