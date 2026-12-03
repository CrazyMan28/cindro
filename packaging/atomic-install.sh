#!/usr/bin/env bash
# Source-install executables by rename, including when the old inode is running.
# This helper does not start services or read/write user configuration.
atomic_install_executable() {
  local source="$1" destination="$2" temporary
  temporary="$(mktemp "${destination}.install.XXXXXX")" || return 1
  if ! install -m 0755 "$source" "$temporary"; then
    rm -f "$temporary"; return 1
  fi
  if ! mv -f "$temporary" "$destination"; then
    rm -f "$temporary"; return 1
  fi
}
