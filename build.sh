#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "$0")" && pwd)"
cd "$root"
sdk_root="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
android_jar="${ANDROID_JAR:-$sdk_root/platforms/android-35/android.jar}"
build_tools="${ANDROID_BUILD_TOOLS:-$sdk_root/build-tools/35.0.0}"
build_dir="$root/.build"
out="${APK_OUTPUT:-$root/MangaShelf.apk}"
key="${MANGASHELF_KEYSTORE:-$build_dir/mangashelf-local.p12}"
alias="${MANGASHELF_KEY_ALIAS:-mangashelf}"
password="${MANGASHELF_KEY_PASSWORD:-local-mangashelf-key}"
export MANGASHELF_BUILD_PASSWORD="$password"

mkdir -p "$build_dir" "$(dirname "$out")"
work="$(mktemp -d "$build_dir/work.XXXXXX")"
trap 'rm -rf "$work"' EXIT
mkdir "$work/classes" "$work/dex"
cp -R assets "$work/assets"
if [[ "${MANGAPOLKA_PRIVATE_PROFILE:-0}" == 1 ]]; then
    for private_asset in chief-reader.webp chief-reader-url.txt; do
        if [[ -f "$build_dir/private-profile/$private_asset" ]]; then
            cp "$build_dir/private-profile/$private_asset" "$work/assets/$private_asset"
        fi
    done
fi
repo_pattern='^[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$'
for pair in "MANGAPOLKA_RELEASE_REPO:release-repo.txt" "MANGAPOLKA_CATALOG_REPO:catalog-repo.txt"; do
    setting="${pair%%:*}"
    value="${!setting:-}"
    if [[ -n "$value" ]]; then
        [[ "$value" =~ $repo_pattern ]] || { echo "Invalid repository in $setting" >&2; exit 1; }
        printf '%s\n' "$value" > "$work/assets/${pair#*:}"
    fi
done
"$build_tools/aapt2" compile --dir res -o "$work/res.zip"
"$build_tools/aapt2" link -I "$android_jar" --manifest AndroidManifest.xml \
    -A "$work/assets" -o "$work/base.apk" "$work/res.zip"
jars=("$root/vendor/junrar-8.1.2.jar" "$root/vendor/slf4j-api-2.0.17.jar")
classpath="$android_jar:${jars[0]}:${jars[1]}"
mapfile -t sources < <(find src -type f -name '*.java' | sort)
if [[ -n "${ECJ_JAR:-}" ]]; then
    java -jar "$ECJ_JAR" -nowarn -1.8 -proc:none -encoding UTF-8 -classpath "$classpath" \
        -d "$work/classes" "${sources[@]}"
else
    javac --release 8 -encoding UTF-8 -classpath "$classpath" -d "$work/classes" "${sources[@]}"
fi
mapfile -t classes < <(find "$work/classes" -type f -name '*.class' | sort)
"$build_tools/d8" --min-api 26 --lib "$android_jar" --output "$work/dex" "${classes[@]}" "${jars[@]}"
zip -q -j "$work/base.apk" "$work/dex/classes.dex"
"$build_tools/zipalign" -f 4 "$work/base.apk" "$work/aligned.apk"

if [[ ! -f "$key" && "${REQUIRE_SIGNING_KEY:-0}" == 1 ]]; then
    echo "Required release signing key is missing" >&2
    exit 1
fi
if [[ ! -f "$key" ]]; then
    keytool -genkeypair -storetype PKCS12 -keystore "$key" -storepass:env MANGASHELF_BUILD_PASSWORD \
        -alias "$alias" -keyalg RSA -keysize 2048 -validity 3650 -dname "CN=MangaShelf Local"
fi
"$build_tools/apksigner" sign --ks "$key" --ks-pass env:MANGASHELF_BUILD_PASSWORD \
    --ks-key-alias "$alias" --v4-signing-enabled false --out "$out" "$work/aligned.apk"
"$build_tools/apksigner" verify "$out"
