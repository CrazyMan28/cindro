#!/usr/bin/env bash
#
# E03.09 gate: no ELF file inside an AppDir (or extracted AppImage) may need a
# glibc symbol version newer than the baseline. The baseline is Debian trixie's
# glibc 2.41 (the Proxmox host and the oldest distro we promise to run on);
# Fedora 42+ and Debian trixie both satisfy it.
#
#   packaging/check-glibc-baseline.sh <AppDir|squashfs-root|file.AppImage> [max=2.41]
#
# Exit 0 = every ELF needs <= max; 1 = at least one needs more (each offender is
# printed with the version it needs); 2 = usage / tooling error.
set -euo pipefail

usage() { echo "usage: $0 <AppDir|squashfs-root|file.AppImage> [max-glibc, default 2.41]" >&2; exit 2; }
[ $# -ge 1 ] || usage
TARGET="$1"
MAX="${2:-2.41}"
command -v objdump >/dev/null 2>&1 || command -v readelf >/dev/null 2>&1 \
  || { echo "need objdump or readelf (binutils)" >&2; exit 2; }

CLEANUP=""
trap '[ -n "$CLEANUP" ] && rm -rf "$CLEANUP"' EXIT
if [ -f "$TARGET" ] && [[ "$TARGET" == *.AppImage ]]; then
  IMG="$(readlink -f "$TARGET")"
  CLEANUP="$(mktemp -d)"
  ( cd "$CLEANUP" && APPIMAGE_EXTRACT_AND_RUN=1 "$IMG" --appimage-extract >/dev/null )
  TARGET="$CLEANUP/squashfs-root"
fi
[ -d "$TARGET" ] || [ -f "$TARGET" ] || usage

# Highest GLIBC_x.y[.z] version a single ELF file references (empty if none).
needs_of() {
  local f="$1"
  if command -v objdump >/dev/null 2>&1; then
    objdump -T "$f" 2>/dev/null
  else
    readelf -V --wide "$f" 2>/dev/null
  fi | grep -oE 'GLIBC_[0-9]+\.[0-9]+(\.[0-9]+)?' | sed 's/^GLIBC_//' | sort -V | tail -n1 || true
}

# a <= b for dotted versions
ver_le() { [ "$(printf '%s\n%s\n' "$1" "$2" | sort -V | head -n1)" = "$1" ]; }

checked=0; worst="0"; worst_file=""; bad=0
while IFS= read -r -d '' f; do
  # ELF magic only (skip scripts, data, python bytecode, ...)
  [ "$(head -c4 "$f" 2>/dev/null | od -An -c | tr -d ' ')" = '177ELF' ] || continue
  checked=$((checked + 1))
  need="$(needs_of "$f")"
  [ -n "$need" ] || continue
  if ver_le "$worst" "$need"; then worst="$need"; worst_file="$f"; fi
  if ! ver_le "$need" "$MAX"; then
    echo "TOO NEW  GLIBC_$need  ${f#"$TARGET"/}"
    bad=$((bad + 1))
  fi
done < <(find "$TARGET" -type f -print0)

echo "checked $checked ELF files under $TARGET; highest glibc needed: $worst (${worst_file#"$TARGET"/}); baseline $MAX"
if [ "$bad" -gt 0 ]; then
  echo "FAIL: $bad file(s) need a glibc newer than $MAX — build the AppImage on the baseline image (fedora:42, glibc 2.41)" >&2
  exit 1
fi
echo "OK: runs on glibc >= $MAX (Debian trixie, Fedora 42+)"
