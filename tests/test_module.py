#!/usr/bin/env python3
"""Mock-sysfs functional test suite for idle_charge (Motorola genevn)."""

import os
import pathlib
import shutil
import subprocess
import tempfile

ROOT = pathlib.Path(__file__).resolve().parent.parent
MOD = ROOT / "module"


def run_suite(shell_cmd: list[str], shebang: str) -> None:
    tmp = pathlib.Path(tempfile.mkdtemp(prefix="ic_test_"))
    try:
        for rel in [
            "sys/pg/qb",
            "sys/pg/qg",
            "sys/mmi",
            "sys/bat",
            "sys/qc",
            "sys/usb",
            "sys/ac",
            "dev/top",
            "data/adb",
            "mod",
        ]:
            (tmp / rel).mkdir(parents=True, exist_ok=True)

        # Seed mock sysfs nodes matching Motorola genevn defaults
        (tmp / "sys/pg/qb/force_charging_disable").write_text("0\n")
        (tmp / "sys/pg/qb/force_charger_suspend").write_text("0\n")
        (tmp / "sys/pg/qb/factory_image_mode").write_text("0\n")
        (tmp / "sys/pg/qg/force_pmic_icl").write_text("0\n")
        (tmp / "sys/pg/qg/force_usb_suspend").write_text("0\n")
        (tmp / "sys/mmi/pd_pmax").write_text("20000\n")
        (tmp / "sys/mmi/hvdcp_pmax").write_text("15000\n")
        (tmp / "sys/mmi/dcp_pmax").write_text("10000\n")
        (tmp / "sys/qc/restrict_chg").write_text("0\n")
        (tmp / "sys/qc/restrict_cur").write_text("1000000\n")
        (tmp / "sys/bat/capacity").write_text("50\n")
        (tmp / "sys/bat/status").write_text("Charging\n")
        (tmp / "sys/bat/current_now").write_text("1500000\n")
        (tmp / "sys/bat/voltage_now").write_text("3900000\n")
        (tmp / "sys/bat/temp").write_text("320\n")
        (tmp / "sys/bat/charge_control_limit").write_text("0\n")
        (tmp / "sys/usb/online").write_text("1\n")
        (tmp / "sys/usb/current_now").write_text("2000000\n")
        (tmp / "sys/usb/voltage_now").write_text("9000000\n")
        (tmp / "sys/usb/input_current_limit").write_text("2000000\n")
        (tmp / "sys/usb/usb_type").write_text("Unknown SDP [PD] PD_PPS\n")
        (tmp / "sys/ac/upper_limit").write_text("80\n")
        (tmp / "sys/ac/lower_limit").write_text("60\n")
        (tmp / "dev/wake_lock").write_text("")
        (tmp / "dev/wake_unlock").write_text("")
        (tmp / "mod/module.prop").write_text("description=old\n")

        for name in ["common.sh", "webui.sh", "action.sh", "uninstall.sh", "hotinstall.sh"]:
            s = (MOD / name).read_text(encoding="utf-8")
            s = s.replace("#!/system/bin/sh", shebang)
            s = s.replace(
                "/sys/devices/platform/soc/soc:qcom,pmic_glink/soc:qcom,pmic_glink:qcom,battery_charger/force_charging_disable",
                str(tmp / "sys/pg/qb/force_charging_disable"),
            )
            s = s.replace("/sys/devices/platform/soc/soc:qcom,pmic_glink", str(tmp / "sys/pg"))
            s = s.replace("soc:qcom,pmic_glink:qcom,battery_charger", "qb")
            s = s.replace("soc:qcom,pmic_glink:mmi,qti-glink-charger", "qg")
            s = s.replace("/sys/devices/platform/soc/soc:mmi,charger", str(tmp / "sys/mmi"))
            s = s.replace("/sys/class/power_supply/battery", str(tmp / "sys/bat"))
            s = s.replace("/sys/class/qcom-battery", str(tmp / "sys/qc"))
            s = s.replace("/sys/class/power_supply/usb", str(tmp / "sys/usb"))
            s = s.replace(
                "/sys/module/qpnp_adaptive_charge/parameters",
                str(tmp / "sys/ac"),
            )
            s = s.replace("/data/adb/idle_charge.conf", str(tmp / "data/adb/idle_charge.conf"))
            s = s.replace("/data/adb/idle_charge_apps.txt", str(tmp / "data/adb/idle_charge_apps.txt"))
            s = s.replace("/dev/.idle_charge_mode", str(tmp / "dev/mode"))
            s = s.replace("/dev/.idle_charge_watch", str(tmp / "dev/watch"))
            s = s.replace("/dev/.idle_charge_app", str(tmp / "dev/app"))
            s = s.replace("/dev/.idle_charge_want", str(tmp / "dev/want"))
            s = s.replace("/dev/cpuset/top-app/cgroup.procs", str(tmp / "dev/top"))
            s = s.replace("/sys/power/wake_lock", str(tmp / "dev/wake_lock"))
            s = s.replace("/sys/power/wake_unlock", str(tmp / "dev/wake_unlock"))
            p = tmp / "mod" / name
            p.write_text(s, encoding="utf-8")
            p.chmod(0o755)

        # Stub service.sh so hotinstall.sh tests don't spawn a background daemon loop
        stub_svc = tmp / "mod" / "service.sh"
        stub_svc.write_text(f"{shebang}\nexit 0\n", encoding="utf-8")
        stub_svc.chmod(0o755)

        # Mock alive watcher PID
        (tmp / "dev/watch").write_text(f"{os.getpid()}\n")

        def run(script: str, *args: str) -> tuple[int, str, str]:
            r = subprocess.run(
                [*shell_cmd, str(tmp / "mod" / script), *args],
                capture_output=True,
                text=True,
            )
            return r.returncode, r.stdout.strip(), r.stderr.strip()

        # 1. status reads all telemetry and read-only charger nodes, parses bracketed USB type
        rc, out, err = run("webui.sh", "status")
        assert rc == 0 and "in_type=PD" in out, (rc, out, err)
        for expected in [
            "capacity=50",
            "status=Charging",
            "usb=1",
            "speed=0",
            "icl=0",
            "pd=20000",
            "hvdcp=15000",
            "dcp=10000",
            "suspend=0",
            "debug=1",
        ]:
            assert expected in out, (expected, out, err)
        for removed in ["demo=", "boot=", "cust="]:
            assert removed not in out, (removed, out)

        # 2. status reports restrict_cur when restrict_chg=1, else 0
        (tmp / "sys/qc/restrict_chg").write_text("1\n")
        (tmp / "sys/qc/restrict_cur").write_text("1500000\n")
        rc, out, err = run("webui.sh", "status")
        assert rc == 0 and "speed=1500000" in out, (rc, out, err)
        (tmp / "sys/qc/restrict_chg").write_text("0\n")
        (tmp / "sys/qc/restrict_cur").write_text("1000000\n")

        # 3. removed charger limit controls, boot, and demo are rejected and never mutate sysfs
        for k, val in [
            ("pd", "15000"),
            ("hvdcp", "7500"),
            ("dcp", "5000"),
            ("icl", "1500"),
            ("speed", "1500000"),
            ("suspend", "1"),
            ("boot", "1"),
            ("demo", "1"),
        ]:
            rc, out, _ = run("webui.sh", "set", k, val)
            assert rc == 1 and "Unknown setting" in out, (k, rc, out)
        assert (tmp / "sys/mmi/pd_pmax").read_text().strip() == "20000"
        assert (tmp / "sys/mmi/hvdcp_pmax").read_text().strip() == "15000"
        assert (tmp / "sys/mmi/dcp_pmax").read_text().strip() == "10000"
        assert (tmp / "sys/pg/qg/force_pmic_icl").read_text().strip() == "0"
        assert (tmp / "sys/qc/restrict_chg").read_text().strip() == "0"
        assert (tmp / "sys/pg/qb/force_charger_suspend").read_text().strip() == "0"

        # 4. mode idle/normal only writes force_charging_disable and leaves other nodes untouched
        (tmp / "sys/mmi/pd_pmax").write_text("15000\n")
        (tmp / "sys/qc/restrict_chg").write_text("1\n")
        (tmp / "sys/qc/restrict_cur").write_text("1500000\n")
        rc, out, _ = run("webui.sh", "set", "mode", "idle")
        assert rc == 0 and "idle=1" in out and "mode=idle" in out, (rc, out)
        assert (tmp / "sys/pg/qb/force_charging_disable").read_text().strip() == "1"
        assert (tmp / "sys/mmi/pd_pmax").read_text().strip() == "15000"
        assert (tmp / "sys/qc/restrict_chg").read_text().strip() == "1"
        assert (tmp / "sys/qc/restrict_cur").read_text().strip() == "1500000"
        assert "pd=15000" in out and "speed=1500000" in out, out

        # 5. limit validates bounds (20-100) and updates module.prop description in cap mode
        rc, out, _ = run("webui.sh", "set", "limit", "10")
        assert rc == 1 and "Bad value" in out, (rc, out)
        rc, out, _ = run("webui.sh", "set", "limit", "101")
        assert rc == 1 and "Bad value" in out, (rc, out)
        rc, out, _ = run("webui.sh", "set", "limit", "75")
        assert rc == 0 and "limit=75" in out, (rc, out)
        rc, out, _ = run("webui.sh", "set", "mode", "cap")
        assert rc == 0 and "mode=cap" in out and "idle=0" in out, (rc, out)
        assert "75%" in (tmp / "mod/module.prop").read_text()

        # 6. cap blocked when capacity >= limit
        (tmp / "sys/bat/capacity").write_text("80\n")
        rc, out, _ = run("webui.sh", "set", "mode", "cap")
        assert rc == 1 and "already at 80%" in out, (rc, out)

        # 7. exiting idle switches back to normal and logs [SNAP:mode_normal]
        rc, out, _ = run("webui.sh", "set", "mode", "normal")
        assert rc == 0 and "mode=normal" in out and "idle=0" in out, (rc, out)
        rc, log_out, _ = run("webui.sh", "log", "100")
        assert "[SNAP:mode_normal]" in log_out and "uicl=" in log_out and "usb_sus=" in log_out, log_out

        # 8. per-app override respected by webui.sh and action.sh
        (tmp / "dev/app").write_text("com.example.game\n")
        (tmp / "sys/pg/qb/force_charging_disable").write_text("1\n")
        rc, out, _ = run("webui.sh", "set", "mode", "normal")
        assert rc == 0 and "app=com.example.game" in out and "idle=1" in out and "mode=normal" in out, out
        rc, out, _ = run("action.sh")
        assert rc == 0 and "stays active for com.example.game" in out, (rc, out)
        assert (tmp / "dev/mode").read_text().strip() == "idle"
        (tmp / "dev/app").unlink(missing_ok=True)

        # 9. bare usb_type (no brackets) handled cleanly
        (tmp / "sys/usb/usb_type").write_text("DCP\n")
        rc, out, _ = run("webui.sh", "status")
        assert rc == 0 and "in_type=DCP" in out, out

        # 10. uninstall resets only force_charging_disable and removes config/state
        (tmp / "sys/pg/qb/force_charging_disable").write_text("1\n")
        (tmp / "sys/pg/qb/force_charger_suspend").write_text("1\n")
        (tmp / "sys/mmi/pd_pmax").write_text("15000\n")
        (tmp / "data/adb/idle_charge.conf").write_text("LIMIT=80\n")
        (tmp / "data/adb/idle_charge_apps.txt").write_text("com.example.game\n")
        rc, _, err = run("uninstall.sh")
        assert rc == 0, err
        assert (tmp / "sys/pg/qb/force_charging_disable").read_text().strip() == "0"
        assert (tmp / "sys/pg/qb/force_charger_suspend").read_text().strip() == "1"
        assert (tmp / "sys/mmi/pd_pmax").read_text().strip() == "15000"
        assert not (tmp / "data/adb/idle_charge.conf").exists()
        assert not (tmp / "data/adb/idle_charge_apps.txt").exists()

        # 11. hotinstall.sh resets lower_limit before upper_limit, avoids mksh 'r' alias,
        #     releases limits left by older versions, and strips s_*/BOOT= from conf
        hi = (MOD / "hotinstall.sh").read_text(encoding="utf-8")
        assert hi.index("lower_limit") < hi.index("upper_limit"), "lower_limit must be reset before upper_limit"
        assert "r()" not in (MOD / "common.sh").read_text(encoding="utf-8")
        (tmp / "dev/want").mkdir(parents=True, exist_ok=True)
        (tmp / "dev/want/pd").write_text("15000\n")
        (tmp / "sys/mmi/pd_pmax").write_text("15000\n")
        (tmp / "sys/pg/qb/force_charger_suspend").write_text("1\n")
        (tmp / "sys/qc/restrict_chg").write_text("1\n")
        (tmp / "sys/qc/restrict_cur").write_text("1500000\n")
        (tmp / "data/adb/idle_charge.conf").write_text(
            "LIMIT=70\nBOOT=1\ns_speed=1500000\ns_pd=15000\ns_lower=1\ns_upper=1\n"
        )
        rc, _, err = run("hotinstall.sh")
        assert rc == 0, err
        assert (tmp / "sys/ac/lower_limit").read_text().strip() == "-1"
        assert (tmp / "sys/ac/upper_limit").read_text().strip() == "-1"
        assert (tmp / "sys/mmi/pd_pmax").read_text().strip() == "20000"
        assert (tmp / "sys/pg/qb/force_charger_suspend").read_text().strip() == "0"
        assert (tmp / "sys/qc/restrict_chg").read_text().strip() == "0"
        assert (tmp / "sys/qc/restrict_cur").read_text().strip() == "1000000"
        assert not (tmp / "dev/want").exists()
        conf_after = (tmp / "data/adb/idle_charge.conf").read_text()
        assert "LIMIT=70" in conf_after
        assert "BOOT=" not in conf_after and "s_" not in conf_after, conf_after

        # 12. debug logging is on by default, records node writes, supports log N & logclear & debug toggle
        rc, out, _ = run("webui.sh", "status")
        assert rc == 0 and "debug=1" in out, out
        rc, out, _ = run("webui.sh", "set", "mode", "idle")
        assert rc == 0
        rc, log_out, _ = run("webui.sh", "log", "200")
        assert rc == 0 and "[NODE]" in log_out and "-> 1" in log_out, log_out
        rc, _, _ = run("webui.sh", "set", "debug", "0")
        assert rc == 0
        rc, out, _ = run("webui.sh", "status")
        assert "debug=0" in out, out
        rc, _, _ = run("webui.sh", "set", "debug", "1")
        assert rc == 0
        rc, clr, _ = run("webui.sh", "logclear")
        assert rc == 0 and "log cleared" in clr, clr

        # 13. app_tick exits cap mode straight to idle when battery >= LIMIT (no 1 -> 0 -> 1 flicker)
        (tmp / "dev/app").write_text("com.example.game\n")
        (tmp / "dev/mode").write_text("cap\n")
        (tmp / "sys/bat/capacity").write_text("80\n")
        (tmp / "sys/pg/qb/force_charging_disable").write_text("1\n")
        rc = subprocess.run(
            [*shell_cmd, "-c", f'MODDIR="{tmp / "mod"}"; . "$MODDIR/common.sh"; app_tick'],
            capture_output=True,
            text=True,
        ).returncode
        assert rc == 0, "app_tick should return 0 when cap limit already reached"
        assert (tmp / "dev/mode").read_text().strip() == "idle"
        assert (tmp / "sys/pg/qb/force_charging_disable").read_text().strip() == "1"
        assert not (tmp / "dev/app").exists()

        # 14. wake_off when wake_on was never called should succeed without logging error
        (tmp / "dev/wake_state").unlink(missing_ok=True)
        r = subprocess.run(
            [*shell_cmd, "-c", f'MODDIR="{tmp / "mod"}"; . "$MODDIR/common.sh"; WAKESTATE="{tmp / "dev/wake_state"}"; wake_off'],
            capture_output=True,
            text=True,
        )
        assert r.returncode == 0, r.stderr
        rc, log_out, _ = run("webui.sh", "log", "20")
        assert "wake_unlock failed" not in log_out, log_out
    finally:
        shutil.rmtree(tmp)


def main() -> None:
    shells: list[tuple[str, list[str], str]] = [("sh", ["sh"], "#!/bin/sh")]
    if shutil.which("mksh"):
        shells.append(("mksh", ["mksh"], "#!/usr/bin/mksh"))
    if shutil.which("busybox"):
        shells.append(("busybox sh", ["busybox", "sh"], "#!/bin/sh"))

    for label, cmd, shebang in shells:
        run_suite(cmd, shebang)
        print(f"    OK: all 14 functional tests passed ({label})")


if __name__ == "__main__":
    main()
