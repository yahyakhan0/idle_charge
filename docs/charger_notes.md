# Charging Control & Idle Mode Architecture Notes: Motorola Moto G Stylus 5G 2023 (`genevn`)

## 1. Hardware & Kernel Architecture
- **SoC / PMIC:** Qualcomm SM6450 platform via `pmic_glink` (ADSP firmware interface).
- **Core Kernel Modules:**
  - `qti_battery_charger_main.ko`: Registers `soc:qcom,pmic_glink:qcom,battery_charger`, `/sys/class/qcom-battery/`, and `/sys/class/power_supply/battery/`. Interfaces with ADSP firmware.
  - `mmi_charger.ko`: Motorola's policy and voting manager (`soc:mmi,charger`). Controls multi-voter arbitration for `CDIS` (charge disable / idle) and `CSUS` (charger suspend).
  - `qti_glink_charger.ko`: Registers `soc:qcom,pmic_glink:mmi,qti-glink-charger` for low-level PMIC ICL (input current limit) and USB suspend.
  - `qpnp_adaptive_charge.ko`: Qualcomm/Motorola autonomous charging hysteresis driver; also the backend used by the Lineage/Bliss Health HAL.
- **Unused/Stub Drivers:**
  - `sgm4154x_charger_lite.ko` and `bq27426_fg_mmi.ko` are loaded in memory but have no matched I2C hardware on `genevn`.
  - Wireless charging interfaces (`wls_*`, `rx_*`, `tx_*`) are inactive (`qcom,wireless-charging-not-supported` in DT).

---

## 2. Idle Mode (Bypass) vs. Input Suspend Switches

### A. Primary Verified Idle Switch (True Bypass)
- **Path:** `/sys/devices/platform/soc/soc:qcom,pmic_glink/soc:qcom,pmic_glink:qcom,battery_charger/force_charging_disable`
- **Permissions:** `system:system` `0664`
- **Values:** `1` = Idle (charging stopped, phone runs off USB VBUS), `0` = Normal charging.
- **Mechanism:** Triggers `mmi_vote_charging_disable(CDIS, MMI_USER)`.
- **Status:** **Verified working live.** Managed by the installed `idle_charge` module. USB remains online (`usb/online=1`), battery status transitions to `Not charging`, and charging current drops to 0.

### B. ROM Health HAL & Autonomous Kernel Limits
- **Path:** `/sys/module/qpnp_adaptive_charge/parameters/charging_enabled`
  - **Values:** `1` = Allow charging, `0` = Stop charging.
  - **Permissions:** `system:system` `0660`
  - **Notes:** Direct sysfs node manipulated by `/vendor/bin/hw/vendor.lineage.health-service.default` for Android Charging Control settings.
- **Kernel-Autonomous Hysteresis (Zero-Daemon Idle Cap):**
  - **Upper Limit:** `/sys/module/qpnp_adaptive_charge/parameters/upper_limit` (`-1` to disable, or `1-100` %)
  - **Lower Limit:** `/sys/module/qpnp_adaptive_charge/parameters/lower_limit` (`-1` to disable, or `1-100` %)
  - **Permissions:** `system:system` `0644`
  - **Mechanism:** Monitored directly in kernel context via `power_supply_reg_notifier`. Once capacity reaches `upper_limit`, the driver votes to halt charging; once battery drops below `lower_limit`, it resumes charging automatically without needing userspace polling.

### C. Input Suspend Switches (Discharges Battery Even When Plugged In)
- **Path:** `/sys/devices/platform/soc/soc:qcom,pmic_glink/soc:qcom,pmic_glink:qcom,battery_charger/force_charger_suspend`
  - **Mechanism:** Triggers `mmi_vote_charger_suspend(CSUS)`. Suspends input power; device runs off battery power.
- **Path:** `/sys/devices/platform/soc/soc:qcom,pmic_glink/soc:qcom,pmic_glink:mmi,qti-glink-charger/force_usb_suspend`
  - Direct PMIC Glink USB input cutoff.

---

## 3. Charging Current, Thermal & Power Controls

### A. Thermal Mitigation FCC Steps (Fast Charge Current)
- **Sysfs Paths:**
  - `/sys/class/power_supply/battery/charge_control_limit` (`0664`)
  - `/sys/class/thermal/cooling_device36/cur_state` (`type=battery`, `max_state=10`)
- **Device Tree Step Table (`qcom,thermal-mitigation`):**
  - Level `0`: 4000 mA (Unthrottled)
  - Level `1`: 3800 mA
  - Level `2`: 3500 mA
  - Level `3`: 3000 mA
  - Level `4`: 2500 mA
  - Level `5`: 2000 mA
  - Level `6`: 1500 mA
  - Level `7`: 1000 mA
  - Level `8`: 500 mA
  - Level `9`: 300 mA
  - Level `10`: 200 mA

### B. USB Input Current Limit (ICL)
- **Path:** `/sys/class/power_supply/usb/input_current_limit` (uA, default `3000000` = 3.0A).
- **Override Path:** `/sys/devices/platform/soc/soc:qcom,pmic_glink/soc:qcom,pmic_glink:mmi,qti-glink-charger/force_pmic_icl` (mA, unsigned `kstrtoul`, sends `OEM_PROP_PMIC_ICL` directly to ADSP as a factory `TCMD` with no kernel clamp; unlike MTK's `force_pmic_icl_ma`, clearing a non-zero override back to `0` blocks ~1.35s over Glink and may leave USB input paused on some firmware until a cable replug/reboot).

### C. Power Delivery & Charger Max Wattage Caps
- **PD Max Power:** `/sys/devices/platform/soc/soc:mmi,charger/pd_pmax` (mW, default `20000` = 20W; `mmi_charger.c` accepts `15000–100000`, silently ignoring `< 15000` or `> 100000`).
- **HVDCP Max Power:** `/sys/devices/platform/soc/soc:mmi,charger/hvdcp_pmax` (mW, default `15000` = 15W; kernel accepts `7500–100000`).
- **DCP Max Power:** `/sys/devices/platform/soc/soc:mmi,charger/dcp_pmax` (mW, default `10000` = 10W; kernel accepts `5000–10000`).

### D. Restrict Charge
- **Path:** `/sys/class/qcom-battery/restrict_chg` (`0` or `1`).
- **Current Limit:** `/sys/class/qcom-battery/restrict_cur` (uA, default `1000000` = 1.0A; rejects values above active `thermal_fcc_ua` with `-EINVAL`).

---

## 4. Voltage Caps & Factory / Demo Profiles

- **Demo Mode:** `/sys/devices/platform/soc/soc:qcom,pmic_glink/soc:qcom,pmic_glink:qcom,battery_charger/force_demo_mode`
  - **Do NOT write `0` or `1`:** `mmi_charger.c` (`force_demo_mode_store`) expects a target SOC percentage in **`35–80`**. Any value outside that range (including both `0` and `1`) is **clamped to `35`**, which enables demo mode **irreversibly until reboot**.
  - Once `batt_soc >= demo_mode` (or voltage reaches `mmi,demo-fv-mv = 4000` mV tapered), it sets `demo_chrg_suspend = true` → **input suspend (`CSUS`)**, discharging the battery while plugged in, with `DEMO_MODE_HYS_SOC = 5`% hysteresis.
- **Factory Image Mode:** `/sys/devices/platform/soc/soc:qcom,pmic_glink/soc:qcom,pmic_glink:qcom,battery_charger/factory_image_mode`
  - Uses the DT capacity window (`mmi,lower-limit-capacity = 65%`, `mmi,upper-limit-capacity = 75%`).

---

## 5. Dangerous / Do-Not-Touch Nodes

- **`/sys/class/qcom-battery/ship_mode_en`**: DO NOT SET TO 1. Disconnects battery power FET (Factory Ship Mode). Device shuts off until connected to a power supply.
- **`/sys/class/qcom-battery/fake_soc`**: DO NOT OVERRIDE. Spoofs capacity and may cause sudden kernel battery-undervoltage shutdown if set below threshold.

---

## 6. Verification Status & Remaining Tests

1. **Autonomous Hysteresis Test:**
   - Test setting `/sys/module/qpnp_adaptive_charge/parameters/upper_limit` and `lower_limit` without the userspace `idle_charge` loop active to verify whether kernel-level cycling functions standalone.
   - Note: `qpnp_adaptive_charge` requires resetting `lower_limit=-1` **before** `upper_limit=-1` (otherwise `upper_limit` snaps to `100`).
2. **Dynamic Current Throttling Test:**
   - While actively charging, step `/sys/class/power_supply/battery/charge_control_limit` from `0` to `5` to `10` and measure whether `battery/current_now` drops to match the Device Tree table.
3. **Demo Mode Behavior (Audited via `mmi_charger.c`, NOT true bypass):**
   - `force_demo_mode` takes a target SOC in `35–80` (writing `0` or `1` clamps to `35` and enables demo mode irreversibly until reboot).
   - Because it votes `CSUS` (`demo_chrg_suspend`) rather than `CDIS`, it discharges the battery while plugged in and is **not** suitable for idle/bypass charging; not used by `idle_charge` (the module writes only `force_charging_disable`).

---

## 7. Shell & WebUI Runtime Notes (Android `mksh` vs BusyBox `ash`)

- KernelSU/BakaSU boot scripts (`post-fs-data.sh`, `service.sh`) typically run under BusyBox `ash` standalone mode, whereas WebUI `ksu.exec("sh ...")` and some managers invoke `/system/bin/sh` (**`mksh`**).
- In `mksh`, `r` is a built-in KornShell alias (`r='\\builtin fc -e -'`). Defining or calling a shell function named `r` silently fails under `mksh` while passing under BusyBox `ash` and Debian `dash`. All module scripts use `rd()` instead.
- WebUI frontend discovers `moduleDir` via `ksu.moduleInfo()` / `mod.path.moduleDir` (falling back to `/data/adb/modules/idle_charge`), supports `ksu.pm()` with `ksu.listPackages` and `pm list packages -3` fallbacks, declares WebUI-X permissions in `webroot/config.json`, and gracefully degrades when `/internal/colors.css` or `ksu://icon/` are absent.
