#!/usr/bin/env bash
# R-09 — the browser matrix with the multilingual Laya: two repetitions per browser, each one the
# harness (bench/harness/) over the library (engine=core-som) with the product model, and the parity
# of every run against the oracle of the multilingual Laya (tests/fixtures/laya-multilingual/).
#
#   # the bench server, in another terminal (it serves the model cache at /models/)
#   cd bench/spike-mobile && node serve.mjs --port 8392 --no-compress
#
#   bash bench/spike-mobile/matrix-r09.sh                     # Chrome stable, Edge, Canary and Firefox
#   bash bench/spike-mobile/matrix-r09.sh --browsers android  # the Chromium of the Android emulator
#   bash bench/spike-mobile/matrix-r09.sh --browsers stable --warm 20 --reps 1   # a quick check
#
# Options: --browsers stable,edge,canary,firefox,android (default the four desktop ones) · --warm N
#          (default 200) · --reps N (default 2) · --port N (default 8392) · --date YYYY-MM-DD (default
#          today) · --tag PREFIX (default "laya-multilingue") · --dry-run
#
# Each run is `<date>-r09-<tag>-<browser>-r<k>.json` in bench/results/, measured with
# warm=200, warmup=3, sessions=2 and sessionDecisions=3, over the whole bench corpus (66 requests,
# 156 questions: 80 English, 76 Portuguese). Repetition 1 is a first visit (clean profile, the click
# the download needs through the DevTools protocol); repetition 2 reuses the profile, with the model
# already in the browser's storage, and checks repeatability (the methodology's CV of p50 ≤ 10%).
#
# Firefox is driven by run-firefox.mjs (WebDriver BiDi; the Firefox of this machine is
# %LOCALAPPDATA%\Programs\Firefox\firefox.exe), with dom.webgpu.enabled written to the profile.
#
# --browsers android needs the emulator of the android-agent-skill, booted with the host GPU:
#   & "$env:LOCALAPPDATA\Android\Sdk\emulator\emulator.exe" -avd jev_playstore_36 -port 5554 \
#     -no-boot-anim -no-snapshot -accel on -netfast -no-metrics -no-audio -gpu host -feature Vulkan,GLDirectMem
# and the Chromium 160 snapshot installed as org.chromium.chrome (EMULADOR.md, section 7). The runner
# opens it with --enable-unsafe-webgpu --enable-features=Vulkan --ignore-gpu-blocklist.
set -u
HERE="$(cd "$(dirname "$0")" && (pwd -W 2>/dev/null || pwd))"
ROOT="$(cd "$HERE/../.." && (pwd -W 2>/dev/null || pwd))"
PYTHON="${PYTHON:-python3}"

BROWSERS="stable,edge,canary,firefox"
WARM=200
REPS=2
PORT=8392
DATE="$(date +%F)"
TAG="laya-multilingue"
DRY=0
while [ $# -gt 0 ]; do
  case "$1" in
    --browsers) BROWSERS="$2"; shift 2 ;;
    --warm) WARM="$2"; shift 2 ;;
    --reps) REPS="$2"; shift 2 ;;
    --port) PORT="$2"; shift 2 ;;
    --date) DATE="$2"; shift 2 ;;
    --tag) TAG="$2"; shift 2 ;;
    --dry-run) DRY=1; shift ;;
    *) echo "Erro: opção desconhecida: $1 — Solução: veja o cabeçalho deste script" >&2; exit 2 ;;
  esac
done
QUERY="engine=core-som&model=laya-multilingual&preference=capability&warm=$WARM&warmup=3&sessions=2&sessionDecisions=3"
# The name tag of each browser in the result files (the browser field of the run says the version).
tag_of() {
  case "$1" in
    stable) echo "chrome-stable" ;;
    edge) echo "edge-stable" ;;
    canary) echo "chrome-canary" ;;
    firefox) echo "firefox-160" ;;
    *) echo "$1" ;;
  esac
}
# A run that did not post a result leaves a timeout JSON from the runner, not a report: say so.
parity() {
  local name="$1"
  local file="$ROOT/bench/results/$name.json"
  if [ ! -f "$file" ]; then echo "  sem resultado: $name.json" >&2; return 1; fi
  "$PYTHON" -I "$ROOT/bench/harness/parity.py" "$file" laya-multilingual | sed 's/^/  /'
}
check_once() { [ "$DRY" = "1" ] && return 0; "$@"; }

run_desktop() {
  local browser="$1" rep="$2" name args
  name="$DATE-r09-$TAG-$(tag_of "$browser")-r$rep"
  local url="http://localhost:$PORT/harness/?$QUERY&name=$name"
  local profile="${TEMP:-${TMPDIR:-/tmp}}/som-r09-$browser"
  echo "=== $name ==="
  args=(--browser "$browser" --no-api --profile "$profile" --timeout 1800 --result "$name" --url "$url")
  [ "$rep" = "1" ] && args+=(--fresh --click "#go")
  check_once node "$HERE/run-desktop.mjs" "${args[@]}"
  check_once parity "$name"
}
run_firefox() {
  local rep="$1" name args
  name="$DATE-r09-$TAG-firefox-160-r$rep"
  local url="http://localhost:$PORT/harness/?$QUERY&name=$name"
  local profile="${TEMP:-${TMPDIR:-/tmp}}/som-r09-firefox"
  echo "=== $name ==="
  args=(--profile "$profile" --timeout 1800 --result "$name" --url "$url" --prefs '{"dom.webgpu.enabled": true}')
  [ "$rep" = "1" ] && args+=(--fresh --click "#go")
  check_once node "$HERE/run-firefox.mjs" "${args[@]}"
  check_once parity "$name"
}
run_android() {
  local rep="$1" name args
  name="$DATE-r09-$TAG-emulador-chromium160-r$rep"
  local path="/harness/?$QUERY&name=$name"
  echo "=== $name ==="
  args=(--package org.chromium.chrome --flags "--enable-unsafe-webgpu --enable-features=Vulkan --ignore-gpu-blocklist"
        --port "$PORT" --timeout 1800 --result "$name" --path "$path")
  if [ "$rep" = "1" ]; then args+=(--click "#go"); else args+=(--keep-data); fi
  check_once node "$HERE/run-android.mjs" "${args[@]}"
  check_once parity "$name"
}

if [ "$DRY" = "1" ]; then
  echo "# dry run: no page is opened and no result is written"
  echo "# server expected at http://localhost:$PORT (node bench/spike-mobile/serve.mjs --port $PORT --no-compress)"
  echo "# parity: $PYTHON -I bench/harness/parity.py <resultado> laya-multilingual"
fi
IFS=',' read -r -a LIST <<< "$BROWSERS"
for browser in "${LIST[@]}"; do
  case "$browser" in
    firefox) for rep in $(seq 1 "$REPS"); do run_firefox "$rep"; done ;;
    stable|edge|canary) for rep in $(seq 1 "$REPS"); do run_desktop "$browser" "$rep"; done ;;
    android) for rep in $(seq 1 "$REPS"); do run_android "$rep"; done ;;
    *) echo "Erro: navegador desconhecido: $browser — Solução: use stable, edge, canary, firefox ou android" >&2; exit 2 ;;
  esac
done
echo "pronto: bench/results/$DATE-r09-$TAG-*.json"
