#!/usr/bin/env bash
# lib/backup.sh - ./manage.sh backup / restore. The backup is made by core
# (System screen, the same zip): this asks for it through core's API and
# copies the file core wrote. A restore needs no running core: the zip is
# put where core looks at its start (CORE_DATA_DIR/restore/pending.zip),
# then Outpost is restarted and core applies it before anything else
# (domains/system/application/backup.ts). Sourced by manage.sh after
# lib/common.sh and lib/modules.sh.

# The data folder core keeps its files in, absolute.
core_data_dir() {
  local dir
  dir="$(get_env CORE_DATA_DIR)"; dir="${dir:-./data/core}"
  [[ "$dir" == /* ]] || dir="$ROOT_DIR/${dir#./}"
  printf '%s\n' "$dir"
}

# json_str JSON KEY - a string field of a flat JSON answer ("" if null/missing)
json_str() {
  printf '%s\n' "$1" | sed -n "s/.*\"$2\":\"\\([^\"]*\\)\".*/\\1/p" | head -n 1
}

# json_raw JSON KEY - a number/true/false/null field
json_raw() {
  printf '%s\n' "$1" | sed -n "s/.*\"$2\":\\([-0-9.a-z]*\\).*/\\1/p" | head -n 1
}

# cmd_backup [--files] [DEST] - make a backup and copy it to DEST (a folder
# or a file name; relative to where manage.sh was called). Without DEST it
# stays in CORE_DATA_DIR/backup/.
cmd_backup() {
  local files=false dest="" body out state progress name error dir src target
  while [[ $# -gt 0 ]]; do
    case "$1" in
      --files) files=true ;;
      -*) log_error "Unknown option $1"; return 2 ;;
      *) dest="$1" ;;
    esac
    shift
  done
  body="{\"files\":$files}"
  if ! out="$(core_api POST /api/system/backup "$body" 2>&1)"; then
    log_error "Core did not make a backup: ${out:-is it running? (./start.sh)}"
    return 1
  fi
  log_info "Making the backup$([[ $files == true ]] && echo ' (with the shared files)')..."
  while :; do
    if ! out="$(core_api GET /api/system/backup 2>&1)"; then
      log_error "Core stopped answering: $out"
      return 1
    fi
    state="$(json_str "$out" state)"
    case "$state" in
      building)
        progress="$(json_raw "$out" progress)"
        if [[ "$progress" =~ ^[0-9.]+$ ]]; then
          printf '\r  %s %%   ' "$(awk -v p="$progress" 'BEGIN { printf "%d", p * 100 }')" >&2
        fi
        sleep 2
        ;;
      ready) printf '\r' >&2; break ;;
      *)
        printf '\r' >&2
        error="$(json_str "$out" error)"
        log_error "No backup: ${error:-core says $state}"
        return 1
        ;;
    esac
  done
  name="$(json_str "$out" fileName)"
  dir="$(core_data_dir)"
  src="$dir/backup/$name"
  if [[ -z "$dest" ]]; then
    log_ok "Backup made: $src"
    log_info "Copy it to another disk (a USB stick): keep it private, it holds password hashes and keys."
    return 0
  fi
  [[ "$dest" == /* ]] || dest="$CALLER_DIR/$dest"
  target="$dest"
  [[ -d "$dest" ]] && target="${dest%/}/$name"
  # plain cp: exFAT sticks refuse modes and owners
  if ! cp "$src" "$target"; then
    log_error "Could not copy it to $target; it is still in $src."
    return 1
  fi
  log_ok "Backup saved: $target"
  log_info "Keep it private: it holds password hashes, pairing secrets and the HTTPS key."
}

# cmd_restore FILE - restore a backup: stop Outpost, put the zip where core
# finds it, start Outpost; core applies it and keeps the replaced data in
# CORE_DATA_DIR/before-restore-<time>/.
cmd_restore() {
  local file="${1:-}" dir magic result ok error kept
  if [[ -z "$file" ]]; then
    log_error "Usage: ./manage.sh restore FILE.zip"
    return 2
  fi
  [[ "$file" == /* ]] || file="$CALLER_DIR/$file"
  if [[ ! -f "$file" || ! -r "$file" ]]; then
    log_error "No readable file $file"
    return 1
  fi
  magic="$(head -c 2 "$file" 2>/dev/null || true)"
  if [[ "$magic" != PK ]]; then
    log_error "$file is not a zip file."
    return 1
  fi
  dir="$(core_data_dir)"
  echo "This replaces the accounts, notes, missions, places, board, supplies, sync"
  echo "pairings and settings with the backup's. The data now in $dir"
  echo "is kept in $dir/before-restore-<time>/. Shared files in the backup are"
  echo "written over; other shared files stay. Outpost restarts."
  if ! ui_confirm "Restore $(basename "$file")?" n; then
    log_info "Nothing changed."
    return 0
  fi

  "$ROOT_DIR/stop.sh"
  mkdir -p "$dir/restore"
  chmod 700 "$dir/restore" 2>/dev/null || true
  rm -f "$dir/restore/result.json"
  if ! cp "$file" "$dir/restore/pending.zip.part" || ! mv "$dir/restore/pending.zip.part" "$dir/restore/pending.zip"; then
    rm -f "$dir/restore/pending.zip.part"
    log_error "Could not copy the backup into $dir/restore/ (full disk?). Nothing changed; start Outpost again with ./start.sh."
    return 1
  fi
  chmod 600 "$dir/restore/pending.zip" 2>/dev/null || true
  printf '{"at":%s000,"by":null,"ip":null}\n' "$(date +%s)" > "$dir/restore/pending.json"
  "$ROOT_DIR/start.sh"

  result="$(cat "$dir/restore/result.json" 2>/dev/null || true)"
  ok="$(json_raw "$result" ok)"
  error="$(json_str "$result" error)"
  kept="$(json_str "$result" keptAs)"
  if [[ "$ok" == true ]]; then
    log_ok "Backup restored. The data it replaced is in $dir/$kept"
    error="$(json_str "$result" warning)"
    [[ -z "$error" ]] || log_warn "$error"
    log_info "Log in with an account from the backup."
  elif [[ -n "$result" ]]; then
    log_error "Not restored: ${error:-see ./manage.sh logs}. Nothing was changed."
    return 1
  else
    log_warn "Core has not reported the restore yet: see ./manage.sh logs (lines with [restore])."
    return 1
  fi
}
