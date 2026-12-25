# Idle Charge (Motorola `genevn`)

Root module for true **idle / bypass charging** on the **Motorola Moto G Stylus 5G 2023 (`genevn`)**.

> **Single writable charging node:** The module writes **only** `force_charging_disable` (`mmi_vote_charging_disable("MMI_USER", ...)`). It never modifies input current limits, PD/QC/DCP caps, fast-charge current limits, or charger suspend. See [docs/charger_notes.md](docs/charger_notes.md) for the `genevn` charging architecture notes.

## Features
- **Boots directly into Idle mode** (`post-fs-data.sh` + `service.sh` retry/watchdog loop).
- **Three charging modes** via the WebUI or Action button:
  - **Idle** — pauses battery charging and powers the phone directly from USB VBUS (`force_charging_disable=1`).
  - **Cap** — charges up to your configured limit (`40–95%` in WebUI, default `60%`; backend accepts `20–100%`), then switches to Idle and holds (uses a self-expiring 30 s wakelock while charging).
  - **Normal** — standard charging (`force_charging_disable=0`).
- **Per-app Idle override** — automatically forces Idle while a ticked user app/game is in the foreground, then restores your selected mode when you leave (polled ~1×/s).
- **Live battery & USB input telemetry** — current, power, temperature, charger type, and negotiated input limit on the Home tab (input pills expand automatically when USB is plugged in).
- **4-tab Miuix + Liquid Glass WebUI**:
  - **Home** — status hero card, live telemetry, mode switcher, and module summary.
  - **Apps** — searchable, sortable, filterable per-app Idle list.
  - **Battery** — Cap mode target percentage (`40–95%`).
  - **Settings** — Theme sub-page (light/dark/system, Monet colors, pure black, blur, page scale, Default / iOS floating bottom bar), debug logging toggle, and inline log viewer (`Refresh`, `120`/`400 lines`, `Copy`, `Clear`).
- **Native-like paging & back navigation** — history-backed navigation stack across tabs, Theme sub-page, Search overlay, dialogs, and dropdowns, with Android Back / gesture support, swipe-to-dismiss on Theme, and top-bar Back buttons on sub-tabs (Back exits the module only from Home).
- **Debug logging enabled by default** — logs every `force_charging_disable` write (before, target, exit code, readback), wakelock transitions, per-app overrides, charger snapshots, and WebUI actions to `log.txt` (auto-rotated at 512 KiB).
- **Manager-independent WebUI** — works across KernelSU, BakaSU, SukiSU, KernelSU Next, APatch, KsuWebUI, and WebUI-X / MMRL (dynamic module path, `ksu.pm()` / legacy / `pm` fallbacks, safe Monet & inset fallbacks, `webroot/config.json` permissions, `mksh`-safe shell backend, and WebView 144+ scroll/padding fixes).
- **Hot-install support** — swaps the running watcher live on managers that support `MODULE_HOT_INSTALL_REQUEST` and releases any leftover charger limits from older builds.

## Repository Layout
```text
├── .github/workflows/build.yml   # GitHub Actions CI & release workflow
├── docs/charger_notes.md         # genevn charging architecture notes
├── module/                       # Flashable module payload
│   ├── webroot/
│   │   ├── app.js                # WebUI controller & navigation stack
│   │   ├── config.json           # WebUI-X / MMRL permissions manifest
│   │   ├── icons.js              # Miuix SVG icon set
│   │   ├── index.html            # 4-tab WebUI markup
│   │   ├── liquid.js             # Miuix / Liquid Glass physics & overlays
│   │   ├── miuix.css             # Styling, scroll & inset rules
│   │   └── theme.js              # Theme & Monet palette engine
│   ├── action.sh                 # Action button handler (Idle -> Cap -> Normal)
│   ├── common.sh                 # Shared helpers, logging & sysfs paths
│   ├── customize.sh              # Install-time node check & hot-install flags
│   ├── hotinstall.sh             # Live reload & legacy limit cleanup
│   ├── module.prop               # Module metadata & version
│   ├── post-fs-data.sh           # Early-boot idle hook
│   ├── service.sh                # Watchdog, Cap enforcement & per-app polling
│   ├── uninstall.sh              # Restores force_charging_disable=0 & cleans state
│   └── webui.sh                  # WebUI shell backend (read-only charger status)
├── scripts/build.sh              # Validation, test runner & ZIP packager
└── tests/test_module.py          # Mock-sysfs functional tests
```

## Building with GitHub Actions
Every push to `main`, pull request, or manual **Actions → Build Idle Charge Module → Run workflow** run:
1. Validates all shell scripts (`sh -n`, and `mksh -n` when available).
2. Validates the WebUI JavaScript (`node --check`) and `webroot/config.json`.
3. Runs `tests/test_module.py` against a mock `genevn` sysfs tree.
4. Packages `dist/idle-charge-genevn-<version>.zip` + `.sha256` for releases, and uploads `module/` directly as a ready-to-flash workflow artifact `idle-charge-genevn-<version>`.

Versioning follows SemVer (`vMAJOR.MINOR.PATCH`) with `versionCode = MAJOR*10000 + MINOR*100 + PATCH` (e.g., `v1.0.0` → `10000`). The internal module `id` stays `idle_charge` so upgrades install cleanly over existing versions.

To publish a GitHub Release automatically (tag must match `module/module.prop` `version`):
```bash
git tag v1.0.0
git push origin v1.0.0
```

## Building Locally
Requirements: `bash`, `sh`, `python3`, `node`, `zip`.
```bash
./scripts/build.sh
```
The flashable module ZIP and SHA-256 checksum are written to `dist/idle-charge-genevn-v<X.Y.Z>.zip`.
