#!/usr/bin/env bash
# lib/modules/knowledge.sh - Kiwix library (apps/knowledge). Which books to
# download is chosen on the Library screen of the web app (stored in
# selection.txt in the content dir). Core downloads them and runs
# kiwix-serve itself (domain library), so these commands go through core's
# API (core_api in lib/modules.sh).

# The books folder is set by install.sh's storage step (lib/storage.sh).
knowledge_configure() {
  mkdir -p "$(get_env KNOWLEDGE_CONTENT_DIR)/zim"
}

knowledge_usage() {
  cat <<USAGE
  knowledge list              installed ZIMs, which are served, what's missing
  knowledge sync              download missing selected books (choose them on the Library screen)
  knowledge update            download newer versions (old ones kept until prune)
  knowledge prune             delete outdated / unselected ZIMs (asks first)
USAGE
}

# knowledge_api METHOD PATH [JSON] - core_api: the response body on success;
# on an error core's message and exit 1.
knowledge_api() {
  local out msg
  if out="$(core_api "$@" 2>&1)"; then
    printf '%s' "$out"
    return 0
  fi
  msg="$(sed -n 's/.*"message":"\([^"]*\)".*/\1/p' <<<"$out")"
  log_error "Library: ${msg:-${out:-core did not answer; is Outpost running? (./start.sh)}}"
  exit 1
}

# knowledge_size BYTES - human readable
knowledge_size() {
  awk -v b="$1" 'BEGIN { split("B KB MB GB TB", u, " "); i = 1
    while (b >= 1024 && i < 5) { b /= 1024; i++ }; printf "%.1f %s", b, u[i] }'
}

# knowledge_prunable JSON - "SIZE<TAB>PATH" per file prune would delete
knowledge_prunable() {
  local rows path size
  rows="$(grep -o '"path":"[^"]*","size":[0-9]*' <<<"$1" || true)"
  [[ -n "$rows" ]] || return 0
  while IFS= read -r row; do
    path="$(sed 's/^"path":"\([^"]*\)".*/\1/' <<<"$row")"
    size="$(sed 's/.*"size":\([0-9]*\)$/\1/' <<<"$row")"
    printf '%s\t%s\n' "$(knowledge_size "$size")" "$path"
  done <<<"$rows"
}

knowledge_list() {
  local json rows row file size served selected status missing
  json="$(knowledge_api GET /api/library/files)" || exit 1
  rows="$(grep -o '"file":"[^"]*","size":[0-9]*,"served":[a-z]*,"selected":[a-z]*' <<<"$json" || true)"
  if [[ -z "$rows" ]]; then
    log_warn "No ZIM files installed yet."
  else
    printf '%-55s %10s  %s\n' "FILE" "SIZE" "STATUS"
    while IFS= read -r row; do
      file="$(sed 's/^"file":"\([^"]*\)".*/\1/' <<<"$row")"
      size="$(sed 's/.*"size":\([0-9]*\),.*/\1/' <<<"$row")"
      served="$(sed 's/.*"served":\([a-z]*\),.*/\1/' <<<"$row")"
      selected="$(sed 's/.*"selected":\([a-z]*\)$/\1/' <<<"$row")"
      status="old version"
      [[ "$served" == true ]] && status="served"
      [[ "$selected" == true ]] || status="$status, not selected"
      printf '%-55s %10s  %s\n' "$file" "$(knowledge_size "$size")" "$status"
    done <<<"$rows"
  fi
  missing="$(sed -n 's/.*"missing":\[\([^]]*\)\].*/\1/p' <<<"$json" | tr -d '"' | sed 's/,/ /g')"
  if [[ -n "$missing" ]]; then
    echo
    log_info "Not downloaded yet: $missing"
  fi
}

knowledge_manage() {
  local json plan
  case "${1:-}" in
    list) knowledge_list ;;
    sync)
      knowledge_api POST /api/library/sync '{"update":false}' >/dev/null
      log_ok "Sync started; follow it on the Library screen or with './manage.sh logs core'."
      ;;
    update)
      knowledge_api POST /api/library/sync '{"update":true}' >/dev/null
      log_ok "Update started; follow it on the Library screen or with './manage.sh logs core'."
      log_info "Old versions are kept but no longer served; './manage.sh knowledge prune' removes them."
      ;;
    prune)
      json="$(knowledge_api GET /api/library/files)" || exit 1
      plan="$(knowledge_prunable "$json")"
      if [[ -z "$plan" ]]; then
        log_ok "Nothing to prune."
        return
      fi
      echo "These files would be deleted (relative to $(get_env KNOWLEDGE_CONTENT_DIR)):"
      printf '%s\n' "$plan" | sed 's/^/  /'
      if ! ui_confirm "Delete them? This cannot be undone." n; then
        log_warn "Cancelled; nothing was deleted."
        return
      fi
      json="$(knowledge_api POST /api/library/prune)" || exit 1
      knowledge_prunable "$json" | sed 's/^/  deleted /'
      ;;
    *) return 2 ;;
  esac
}
