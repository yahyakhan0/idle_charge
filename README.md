# Idle Charge Toggle (Motorola `genevn`)

Root module for true **idle / bypass charging** on the **Motorola Moto G Stylus 5G 2023 (`genevn`)** using `force_charging_disable` (`mmi_vote_charging_disable("MMI_USER", ...)`).

> **Device-specific:** Sysfs paths and driver bounds are verified against `genevn`'s `mmi_charger`, `qti_glink_charger`, `qti_battery_charger_main`, and `qpnp_adaptive_charge` kernel modules. See [docs/charger_notes.md](docs/charger_notes.md) for architecture details.

## Features
- **Boots directly into Idle mode** (`post-fs-data.sh` + `service.sh` retry/watchdog loop).
- **Three charging modes** via the WebUI or Action button:
  - **Idle** — pauses battery charging, powers the device directly from USB VBUS.
  - **Cap** — charges up to your configured limit (`40–95%`), then switches to Idle and holds (uses a self-expiring 30 s wakelock while charging).
  - **Normal** — standard charging with optional speed/input limits.
- **Per-app Idle override** — automatically forces Idle whenever a ticked user app/game is in the foreground, then restores your selected mode on exit.
- **Automatic limit release in Idle** — charging speed (`restrict_chg`/`restrict_cur`) and input caps (`force_pmic_icl`, `pd_pmax`, `hvdcp_pmax`, `dcp_pmax`, `force_charger_suspend`) are disabled/released during Idle and restored when charging resumes.
- **Live battery & USB input telemetry** — charger input pills smoothly expand when USB is plugged in and hide when disconnected.
- **Manager-independent WebUI & Liquid Glass** — works across KernelSU, BakaSU, SukiSU, KernelSU Next, APatch, KsuWebUI, and WebUI-X / MMRL (dynamic module path, `ksu.pm()` / legacy / `pm` fallbacks, safe Monet & inset fallbacks, `webroot/config.json` permissions, `mksh`-safe shell backend, and self-contained Liquid Glass with selectable **iOS**, **Miuix**, **Frost**, **Crystal**, and **Off** styles).
- **Hot-install support** on root managers that support `MODULE_HOT_INSTALL_REQUEST`.

## Repository Layout
```text
├── .github/workflows/build.yml   # GitHub Actions CI & release workflow
├── docs/charger_notes.md         # genevn charging architecture notes
├── module/                       # Flashable module payload
│   ├── webroot/
│   │   ├── config.json           # WebUI-X / MMRL permissions manifest
│   │   └── index.html            # WebUI frontend
│   ├── action.sh                 # Action button handler
│   ├── common.sh                 # Shared helpers & sysfs paths
│   ├── customize.sh              # Install-time node check & hot-install flags
│   ├── hotinstall.sh             # Live reload & legacy cleanup
│   ├── module.prop               # Module metadata & version
│   ├── post-fs-data.sh           # Early-boot idle hook
│   ├── service.sh                # Watchdog, Cap enforcement, per-app polling
│   ├── uninstall.sh              # Node reset & state cleanup
│   └── webui.sh                  # WebUI shell backend
├── scripts/build.sh              # Validation, test runner & ZIP packager
└── tests/test_module.py          # Mock-sysfs functional tests
```

## Building with GitHub Actions
Every push to `main`, pull request, or manual **Actions → Build Idle Charge Module → Run workflow** run:
1. Validates all shell scripts (`sh -n`, and `mksh -n` when available).
2. Validates the WebUI JavaScript (`node --check`) and `webroot/config.json`.
3. Runs `tests/test_module.py` against a mock `genevn` sysfs tree.
4. Packages `dist/idle-charge-genevn-<version>.zip` + `.sha256` for releases, and uploads `module/` directly as a ready-to-flash workflow artifact `idle-charge-genevn-<version>`.

Versioning follows SemVer (`vMAJOR.MINOR.PATCH`) with `versionCode = MAJOR*10000 + MINOR*100 + PATCH` (e.g., `v1.5.1` → `10501`). The internal module `id` stays `idle_charge` so upgrades install cleanly over existing versions.

To publish a GitHub Release automatically (tag must match `module/module.prop` `version`):
```bash
git tag v1.5.1
git push origin v1.5.1
```

## Building Locally
Requirements: `bash`, `sh`, `python3`, `node`, `zip`.
```bash
./scripts/build.sh
```
The flashable module ZIP and SHA-256 checksum are written to `dist/idle-charge-genevn-v<X.Y.Z>.zip`.
