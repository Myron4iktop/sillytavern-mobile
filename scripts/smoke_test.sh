#!/usr/bin/env bash
# Runs inside the Android emulator job: installs the x86_64 test APK, launches it,
# and checks that the bundled SillyTavern server starts and can reach the internet.
set -uo pipefail
APK="$1"
PKG=com.stmobile.app
# Fixed password baked into the x86_64 test build only (STM_TEST_AUTH_PASSWORD in build.yml).
AUTH="-u stmobile:smoke-test-only"
fail() { echo "SMOKE FAIL: $*"; adb logcat -d -s STServer:* STWeb:* AndroidRuntime:* | tail -150; exit 1; }

adb install -r "$APK" || fail "install"
adb shell pm grant $PKG android.permission.POST_NOTIFICATIONS || true
adb shell am start -n $PKG/.MainActivity || fail "launch"

echo "Waiting for server…"
adb forward tcp:18000 tcp:18000
up=0
for i in $(seq 1 150); do
  if curl -s -m 3 $AUTH http://127.0.0.1:18000/csrf-token | grep -q token; then up=1; echo "server up after ~$((i*4))s"; break; fi
  sleep 4
done
[ $up = 1 ] || fail "server never came up"

# The server must refuse requests without this install's credentials (other apps on the phone).
code=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:18000/csrf-token)
echo "no-credentials HTTP $code"; [ "$code" = 401 ] || fail "server answered without credentials"

J=/tmp/cj
TOKEN=$(curl -s $AUTH -c $J -b $J http://127.0.0.1:18000/csrf-token | python3 -c 'import sys,json;print(json.load(sys.stdin)["token"])')
code=$(curl -s $AUTH -o /dev/null -w '%{http_code}' -b $J http://127.0.0.1:18000/mobile/)
echo "mobile UI HTTP $code"; [ "$code" = 200 ] || fail "mobile UI not served"
code=$(curl -s $AUTH -o /dev/null -w '%{http_code}' -b $J http://127.0.0.1:18000/lib.js)
echo "lib.js HTTP $code"; [ "$code" = 200 ] || fail "lib.js not served"

echo "Testing outbound HTTPS through the server (OpenRouter model list)…"
models=$(curl -s $AUTH -b $J -c $J -H "X-CSRF-Token: $TOKEN" -H 'Content-Type: application/json' \
  -d '{"chat_completion_source":"custom","custom_url":"https://openrouter.ai/api/v1"}' \
  http://127.0.0.1:18000/api/backends/chat-completions/status)
echo "$models" | head -c 300; echo
echo "$models" | grep -q '"id"' || fail "HTTPS request from the server failed"

curl -s $AUTH -b $J -H "X-CSRF-Token: $TOKEN" -H 'Content-Type: application/json' -d '{}' \
  http://127.0.0.1:18000/api/characters/all | head -c 200; echo

# Bring the app to the front again (first boot can leave the launcher on top) and give the UI time to load.
adb shell input keyevent 82 || true
adb shell am start -n $PKG/.MainActivity
sleep 15
adb shell dumpsys activity activities | grep -E "mResumedActivity|topResumedActivity" | head -3
adb logcat -d -s STWeb:* AndroidRuntime:* | tail -40
adb logcat -d | grep -E "FATAL|chromium.*(Error|error)" | tail -20
adb exec-out screencap -p > /tmp/screen.png
python3 - <<'EOF'
import base64, io
from PIL import Image
im = Image.open('/tmp/screen.png').convert('RGB')
im = im.resize((min(im.width, 540), int(im.height * min(im.width, 540) / im.width)))
b = io.BytesIO(); im.save(b, 'JPEG', quality=70)
s = base64.b64encode(b.getvalue()).decode()
print("SCREENSHOT_B64_BEGIN")
for i in range(0, len(s), 3000): print(s[i:i+3000])
print("SCREENSHOT_B64_END")
EOF
adb logcat -d -s STServer:* | tail -40
echo "SMOKE OK"
