#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MOD="$ROOT/module"
DIST="$ROOT/dist"

# Extract version from module.prop (e.g. v1.5.0)
VERSION="$(sed -n 's/^version=//p' "$MOD/module.prop" | tr -d '\r')"
if [[ ! "$VERSION" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  echo "ERROR: module.prop version must follow SemVer vX.Y.Z (got: '$VERSION')" >&2
  exit 1
fi

BASENAME="idle-charge-genevn-${VERSION}"
OUT_ZIP="$DIST/${BASENAME}.zip"

echo "==> Building ${BASENAME}..."
echo "==> Validating shell scripts..."
for f in "$MOD"/*.sh; do
  sh -n "$f"
  if command -v mksh >/dev/null 2>&1; then
    mksh -n "$f"
  fi
  echo "    OK: $(basename "$f")"
done

echo "==> Validating WebUI JavaScript & config..."
python3 -m json.tool "$MOD/webroot/config.json" >/dev/null
echo "    OK: webroot/config.json"
python3 - "$MOD/webroot" <<'PY'
import pathlib, re, subprocess, sys, tempfile
webroot = pathlib.Path(sys.argv[1])
html = (webroot / 'index.html').read_text(encoding='utf-8')
blocks = [b for b in re.findall(r'<script(?:\s[^>]*)?>(.*?)</script>', html, re.S) if b.strip()]
if not blocks:
    raise SystemExit('No inline <script> block found in webroot/index.html')
for i, code in enumerate(blocks, 1):
    with tempfile.NamedTemporaryFile('w', suffix='.js', delete=False, encoding='utf-8') as tf:
        tf.write(code)
        tmp_path = pathlib.Path(tf.name)
    try:
        r = subprocess.run(['node', '--check', str(tmp_path)], capture_output=True, text=True)
        if r.returncode != 0:
            raise SystemExit(f'index.html <script> #{i}: {r.stderr}')
    finally:
        tmp_path.unlink(missing_ok=True)
print('    OK: webroot/index.html')
for js in sorted(webroot.glob('*.js')):
    r = subprocess.run(['node', '--check', str(js)], capture_output=True, text=True)
    if r.returncode != 0:
        raise SystemExit(f'{js.name}: {r.stderr}')
    print(f'    OK: webroot/{js.name}')
PY

echo "==> Running mock-sysfs functional tests..."
python3 "$ROOT/tests/test_module.py"

echo "==> Packaging $OUT_ZIP..."
rm -rf "$DIST"
mkdir -p "$DIST"

chmod 755 "$MOD"/*.sh "$MOD/webroot"
chmod 644 "$MOD/module.prop" "$MOD/webroot"/*

(
  cd "$MOD"
  zip -r -9 -X "$OUT_ZIP" . -x '*.git*' 'log.txt'
)

(
  cd "$DIST"
  sha256sum "$(basename "$OUT_ZIP")" > "$(basename "$OUT_ZIP").sha256"
)

echo "==> Build complete:"
ls -lh "$DIST"
cat "$OUT_ZIP.sha256"
