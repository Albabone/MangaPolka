#!/usr/bin/env bash
# Run only on a disposable, rootable API 35 emulator.
set -euo pipefail
previous="$1"
candidate="$2"
package=ru.shelf.reader
adb wait-for-device
adb root
adb wait-for-device
adb install "$previous"
adb shell am start -W -n "$package/.Reader"
verify_navigation() {
  for attempt in $(seq 1 12); do
    adb shell uiautomator dump /sdcard/window.xml >/dev/null
    adb shell cat /sdcard/window.xml > "$RUNNER_TEMP/window.xml"
    if python3 - "$RUNNER_TEMP/window.xml" <<'PY'
import sys
import xml.etree.ElementTree as ET
labels={node.get(attr) for node in ET.parse(sys.argv[1]).iter('node') for attr in ('text','content-desc')}
sys.exit(0 if {'Главная','Каталог','Моя полка','Профиль','Обновления'} <= labels else 1)
PY
    then return; fi
    sleep 1
  done
  return 1
}
verify_navigation
adb shell am force-stop "$package"
backup="/data/data/$package/files/library-backup.json"
adb shell mkdir -p "/data/data/$package/files"
printf '%s' '{"format":"MangaShelf-library","version":1,"saved":[{"title":"Проверка обновления","shelf":"Читаю"}],"history":[],"viewed":[],"settings":{}}' > "$RUNNER_TEMP/legacy.json"
adb push "$RUNNER_TEMP/legacy.json" "$backup"
adb shell "chown \$(stat -c %u /data/data/$package) $backup; restorecon $backup"
adb install -r "$candidate"
adb shell am start -W -n "$package/.Reader"
verify_navigation
adb exec-out cat "$backup" | cmp - "$RUNNER_TEMP/legacy.json"
expected=$("$ANDROID_HOME/build-tools/35.0.0/aapt" dump badging "$candidate" | sed -n "s/^package:.*versionName='\([^']*\)'.*/\1/p")
test -n "$expected"
adb shell dumpsys package "$package" | grep -F "versionName=$expected"
