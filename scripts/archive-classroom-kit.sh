#!/bin/sh
set -eu

if [ "$#" -ne 2 ]; then
  printf 'Usage: %s CLASSROOM_KIT_DIR NEW_LOCAL_ARCHIVE\n' "$0" >&2
  exit 2
fi

kit=$(CDPATH='' cd "$1" && pwd -P)
out_dir=$(CDPATH='' cd "$(dirname "$2")" && pwd -P)
destination="$out_dir/$(basename "$2")"
script_dir=$(CDPATH='' cd "$(dirname "$0")" && pwd -P)
case "$destination" in
  *.zip) format=zip ;;
  *.tar.xz) format=tar.xz ;;
  *) printf '%s\n' 'The destination must end in .zip or .tar.xz.' >&2; exit 2 ;;
esac
if [ -e "$destination" ] || [ -L "$destination" ]; then
  printf '%s\n' 'Choose a new output archive path.' >&2
  exit 2
fi

# Stage only the pilot payload. The Arduino CLI recreates its local inventory
# on the destination Mac, and the user's app profile lives outside this kit.
scratch=$(mktemp -d "$out_dir/.abl-archive.XXXXXX")
trap 'rm -rf "$scratch"' EXIT
trap 'exit 1' HUP INT TERM
kit_name='Arduino Blocks Lab Classroom Pilot'
stage="$scratch/$kit_name"
mkdir -p "$stage/Arduino/data" "$stage/Arduino/downloads" "$stage/Arduino/sketchbook"
cp -cRp "$kit/Arduino Blocks Lab.app" "$kit/Start Arduino Blocks Lab.command" \
  "$kit/README.md" "$kit/Tools" "$kit/Toolchain notes" "$stage/"
cp -cRp "$kit/Arduino/data/packages" "$stage/Arduino/data/"
cp -cRp "$kit/Arduino/sketchbook/libraries" "$stage/Arduino/sketchbook/"
for index in package_index.json package_index.json.sig library_index.json library_index.json.sig; do
  cp -p "$kit/Arduino/data/$index" "$stage/Arduino/data/"
done

codesign --verify --deep --strict "$stage/Arduino Blocks Lab.app"
"$stage/Start Arduino Blocks Lab.command" --check
archive="$scratch/classroom-kit.$format"
case "$format" in
  zip)
    ditto -c -k --sequesterRsrc --keepParent "$stage" "$archive"
    unzip -tq "$archive"
    ;;
  tar.xz)
    if command -v xz >/dev/null 2>&1; then
      tar -C "$scratch" --use-compress-program 'xz -T4 -7' -cf "$archive" "$kit_name"
    else
      tar -C "$scratch" --options 'xz:compression-level=7' -cJf "$archive" "$kit_name"
    fi
    ;;
esac
python3 -B "$script_dir/verify-classroom-kit-contents.py" "$stage" "$archive"
# Link only a verified archive. os.link also fails if a directory or symlink
# appears at the requested path while compression is running.
python3 -B -c 'import os, sys; os.link(sys.argv[1], sys.argv[2])' "$archive" "$destination"
shasum -a 256 "$destination"
