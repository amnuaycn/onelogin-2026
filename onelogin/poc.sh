#!/usr/bin/env bash
# Start/stop the OneLogin POC services locally: backend (:4102), web over HTTPS (:3102), Metro (:8083)
# and, optionally, the iOS app on a booted simulator.
# Usage: ./poc.sh start|stop|restart|status [backend|web|metro|ios|android|all]
#        ./poc.sh logs [backend|web|metro] [--events]   (follow a log; --events = audit events only)
set -uo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
LOGS="$ROOT/.logs"
NODE_VERSION="22.14.0"
SIM_UDID="${SIM_UDID:-264685EC-0638-4748-9046-70307D1392EC}"
APP_ID="com.example.finalpoc.onelogin"
AVD="${AVD:-Pixel_9_Pro_API_35}"
ANDROID_SDK="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
ADB="$ANDROID_SDK/platform-tools/adb"
mkdir -p "$LOGS"

# Backend uses --env-file-if-exists, which Node older than 22.9 rejects; pin the version the POC was validated on.
NODE_BIN="$HOME/.nvm/versions/node/v$NODE_VERSION/bin"
if [ -x "$NODE_BIN/node" ]; then export PATH="$NODE_BIN:$PATH"; else echo "warning: Node $NODE_VERSION not found under nvm; using $(node --version 2>/dev/null)" >&2; fi

port_of() { case "$1" in backend) echo 4102 ;; web) echo 3102 ;; metro) echo 8083 ;; esac; }
running() { lsof -ti "tcp:$(port_of "$1")" -sTCP:LISTEN >/dev/null 2>&1; }

wait_for() {
  local name=$1 url=$2
  for _ in $(seq 1 60); do curl -sk -o /dev/null "$url" && { echo "  $name ready"; return 0; }; sleep 1; done
  echo "  $name did not become ready — see $LOGS/$name.log" >&2; return 1
}

# Detach fully (no inherited stdin/stdout) so callers piping this script's output are not held open.
launch() {
  local dir=$1 name=$2; shift 2
  ( cd "$dir" || exit 1; nohup "$@" </dev/null >"$LOGS/$name.log" 2>&1 & ) </dev/null >/dev/null 2>&1
}

start_one() {
  local name=$1
  if [ "$name" = ios ]; then start_ios; return; fi
  if [ "$name" = android ]; then start_android; return; fi
  if running "$name"; then echo "  $name already running on :$(port_of "$name")"; return 0; fi
  case "$name" in
    backend) launch "$ROOT" backend npm run backend; wait_for backend http://127.0.0.1:4102/health ;;
    web)     launch "$ROOT/web" web npx next dev --experimental-https --hostname 127.0.0.1 --port 3102; wait_for web https://localhost:3102/ ;;
    metro)   launch "$ROOT/mobile" metro npx react-native start --port 8083; wait_for metro http://localhost:8083/status ;;
  esac
}

stop_one() {
  local name=$1
  if [ "$name" = ios ]; then xcrun simctl terminate "$SIM_UDID" "$APP_ID" >/dev/null 2>&1; echo "  ios app terminated"; return; fi
  if [ "$name" = android ]; then "$ADB" shell am force-stop "$APP_ID" >/dev/null 2>&1; echo "  android app stopped"; return; fi
  local pids; pids=$(lsof -ti "tcp:$(port_of "$name")" -sTCP:LISTEN 2>/dev/null)
  if [ -z "$pids" ]; then echo "  $name not running"; return 0; fi
  kill $pids 2>/dev/null; sleep 1
  pids=$(lsof -ti "tcp:$(port_of "$name")" -sTCP:LISTEN 2>/dev/null); [ -n "$pids" ] && kill -9 $pids 2>/dev/null
  echo "  $name stopped"
}

start_ios() {
  xcrun simctl boot "$SIM_UDID" >/dev/null 2>&1
  running metro || start_one metro
  xcrun simctl terminate "$SIM_UDID" "$APP_ID" >/dev/null 2>&1
  if xcrun simctl launch "$SIM_UDID" "$APP_ID" >/dev/null 2>&1; then echo "  ios app launched on simulator $SIM_UDID"
  else echo "  ios app not installed — build once with: (cd mobile && npm run ios)" >&2; fi
}

start_android() {
  running metro || start_one metro
  if ! "$ADB" devices | grep -q 'emulator-'; then
    nohup "$ANDROID_SDK/emulator/emulator" -avd "$AVD" -no-snapshot-save -no-boot-anim >"$LOGS/emulator.log" 2>&1 </dev/null &
    "$ADB" wait-for-device
    for _ in $(seq 1 90); do [ "$("$ADB" shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = "1" ] && break; sleep 2; done
  fi
  if ! "$ADB" shell pm path "$APP_ID" >/dev/null 2>&1; then
    echo "  android app not installed — build once with: (cd mobile/android && ./gradlew :app:installDebug -PreactNativeDevServerPort=8083)" >&2; return 1
  fi
  local activity; activity=$("$ADB" shell cmd package resolve-activity --brief "$APP_ID" | tail -1 | tr -d '\r')
  "$ADB" shell am start -n "$activity" >/dev/null && echo "  android app launched on $("$ADB" devices | awk '/emulator-/{print $1; exit}')"
}

status() {
  for name in backend web metro; do
    if running "$name"; then printf '  %-8s up   :%s\n' "$name" "$(port_of "$name")"; else printf '  %-8s down :%s\n' "$name" "$(port_of "$name")"; fi
  done
  if running backend; then
    curl -s http://127.0.0.1:4102/api/capabilities | python3 -c 'import json,sys; d=json.load(sys.stdin); print("  capabilities", {k: d[k] for k in ("oidcConfigured","samlConfigured","apiConfigured","mobileApiConfigured")})' 2>/dev/null
  fi
}

if [ "${1:-}" = logs ]; then
  name=${2:-backend}; file="$LOGS/$name.log"
  [ -f "$file" ] || { echo "no log for $name at $file" >&2; exit 1; }
  if [ "${3:-}" = "--events" ]; then tail -n 200 -f "$file" | grep --line-buffered '"event"'; else tail -n 50 -f "$file"; fi
  exit 0
fi

action=${1:-status}; target=${2:-all}
case "$target" in all) targets="backend web metro" ;; backend|web|metro|ios|android) targets=$target ;; *) echo "unknown target: $target" >&2; exit 2 ;; esac

case "$action" in
  start)   for t in $targets; do start_one "$t"; done; status ;;
  stop)    for t in $targets; do stop_one "$t"; done ;;
  restart) for t in $targets; do stop_one "$t"; done; for t in $targets; do start_one "$t"; done; status ;;
  status)  status ;;
  *) echo "usage: $0 start|stop|restart|status [backend|web|metro|ios|android|all] | $0 logs [backend|web|metro] [--events]" >&2; exit 2 ;;
esac
