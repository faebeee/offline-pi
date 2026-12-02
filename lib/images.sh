#!/usr/bin/env bash
# lib/images.sh - get the container images: download the ones CI built for
# this exact commit (.github/workflows/images.yml), or build them here.
#
# compose.yml names every image $OUTPOST_REGISTRY/outpost-<service>:$OUTPOST_TAG
# (images_init in lib/common.sh): OUTPOST_TAG is sha-<commit> of the
# checkout, so code and images always match. Building locally (10-30 minutes on a Pi) happens only when
#   - asked for (--build, or OUTPOST_BUILD=true in .env),
#   - the checkout has local changes to tracked files or is not a git clone,
#   - or the registry has no image for this commit (a fork, an unpushed
#     commit, CI still running): then each missing image is built.

# images_local_reason - why images must be built here; empty = they can be pulled.
images_local_reason() {
  if [[ "${IMAGES_BUILD:-}" == true || "$(get_env OUTPOST_BUILD)" == true ]]; then
    echo "building was asked for"
  elif [[ "$OUTPOST_TAG" == local ]]; then
    echo "this folder is not a git clone"
  elif [[ "$OUTPOST_TAG" == *-local ]]; then
    echo "the checkout has local changes"
  fi
}

# The images CI signs (cosign, keyless): this repository's images.yml on
# main or a release tag, through GitHub's OIDC issuer.
IMAGES_DEFAULT_REGISTRY="ghcr.io/faebeee"
IMAGES_DEFAULT_IDENTITY='^https://github\.com/faebeee/offline-pi/\.github/workflows/images\.yml@refs/(heads/main|tags/v[0-9].*)$'
IMAGES_ISSUER="https://token.actions.githubusercontent.com"

# images_verify_on - whether downloaded images are checked against CI's
# signature (OUTPOST_VERIFY_IMAGES: auto = when cosign is installed, true =
# always, false = never). Fails with a message for "true" without cosign
# or without a known signer.
images_verify_on() {
  local mode identity
  mode="$(get_env OUTPOST_VERIFY_IMAGES)"
  mode="${mode:-auto}"
  [[ "$mode" == false ]] && return 1
  identity="$(images_identity)"
  if ! command -v cosign >/dev/null 2>&1 || [[ -z "$identity" ]]; then
    if [[ "$mode" == true ]]; then
      log_error "OUTPOST_VERIFY_IMAGES=true, but $([[ -z "$identity" ]] && echo "OUTPOST_IMAGES_IDENTITY is not set for $OUTPOST_REGISTRY" || echo "cosign is not installed")."
      exit 1
    fi
    if [[ -z "${IMAGES_VERIFY_NOTED:-}" ]]; then
      IMAGES_VERIFY_NOTED=1
      [[ -z "$identity" ]] || log_info "Install cosign to check the images' signatures (see docs: Updating)."
    fi
    return 1
  fi
  return 0
}

# images_identity - the signer's identity (a regexp) for the registry in use.
images_identity() {
  local identity
  identity="$(get_env OUTPOST_IMAGES_IDENTITY)"
  if [[ -z "$identity" && "$OUTPOST_REGISTRY" == "$IMAGES_DEFAULT_REGISTRY" ]]; then
    identity="$IMAGES_DEFAULT_IDENTITY"
  fi
  printf '%s' "$identity"
}

# image_signed_digest REF - the digest CI signed for REF (a tag), or fails.
# Pulling that digest afterwards means the tag can't be moved in between.
image_signed_digest() {
  local out
  out="$(cosign verify --certificate-identity-regexp "$(images_identity)" \
    --certificate-oidc-issuer "$IMAGES_ISSUER" "$1" 2>>"${UI_LOG:-/dev/null}")" || return 1
  [[ "$out" =~ \"docker-manifest-digest\":\"(sha256:[0-9a-f]{64})\" ]] || return 1
  printf '%s\n' "${BASH_REMATCH[1]}"
}

# pull_image SERVICE REF - download REF; with verification on, only the
# digest CI signed, then tagged as REF. Fails when it can't (the caller
# builds the image here instead).
pull_image() {
  local s="$1" ref="$2" digest
  if images_verify_on; then
    if ! digest="$(image_signed_digest "$ref")"; then
      log_warn "The signature of the $(service_label "$s") image can't be confirmed; building it here instead."
      return 1
    fi
    ui_run "Downloading $(service_label "$s") (signed)" podman pull "${ref%:*}@$digest" \
      && podman tag "${ref%:*}@$digest" "$ref"
  else
    ui_run "Downloading $(service_label "$s")" podman pull "$ref"
  fi
}

# load_package_image SERVICE REF - REF from images/outpost-SERVICE.tar of an
# install package, unless it is here already; succeeds when REF is here.
# The tarball came from this checkout's own Outpost (its tag is the
# checkout's), so it isn't checked against CI's signature.
load_package_image() {
  local tar="$ROOT_DIR/images/outpost-$1.tar"
  [[ -f "$tar" ]] || return 1
  if ! podman image exists "$2" 2>/dev/null; then
    ui_run "Loading the $(service_label "$1") image from the install package" podman load -i "$tar" || return 1
  fi
  podman image exists "$2" 2>/dev/null
}

# get_images LOG_LABEL SERVICES... - make every service's image available:
# already here, downloaded, or built. Returns non-zero when one is missing.
get_images() {
  local reason s ref
  local -a build=()
  [[ -n "${OUTPOST_TAG:-}" ]] || images_init
  reason="$(images_local_reason)"
  for s in "$@"; do
    ref="$(image_ref "$s")"
    # an install package (System screen) brings the image of its checkout:
    # loaded instead of downloaded or built, for a device without internet
    if [[ "${IMAGES_BUILD:-}" != true ]] && load_package_image "$s" "$ref"; then
      continue
    fi
    if [[ -n "$reason" ]]; then
      build+=("$s")
    elif podman image exists "$ref" 2>/dev/null; then
      continue
    elif podman manifest inspect "$ref" >/dev/null 2>&1; then
      # published: download it, with progress (and its signature checked)
      pull_image "$s" "$ref" || build+=("$s")
    elif ! images_verify_on && podman pull -q "$ref" >>"${UI_LOG:-/dev/null}" 2>&1; then
      # an older Podman that can't inspect a remote image
      log_ok "Downloaded $(service_label "$s")"
    else
      log_info "No ready-made $(service_label "$s") image for this version yet; building it here."
      build+=("$s")
    fi
  done
  [[ ${#build[@]} -eq 0 ]] && return 0
  [[ -n "$reason" ]] && log_info "Building the images here: $reason."
  is_pi && ui_note "Building takes a while on a Pi (10-30 minutes the first time); later builds reuse the cache."
  local no_cache=()
  [[ "${IMAGES_NO_CACHE:-}" == true ]] && no_cache=(--no-cache)
  for s in "${build[@]}"; do
    if ! ui_run "Building $(service_label "$s")" compose build "$s" ${no_cache[@]+"${no_cache[@]}"}; then
      log_error "Building $(service_label "$s") failed (see the log)."
      return 1
    fi
  done
}

# service_label SERVICE - "Core" for core, else the module label.
service_label() {
  if [[ "$1" == core ]]; then echo "Core"; else module_label "$1"; fi
}

# remove_old_images - images of earlier versions (other tags, the old local
# names), to free the disk. Images still used by a container stay.
remove_old_images() {
  local s img
  for s in core $(all_modules); do
    has_container "$s" 2>/dev/null || [[ "$s" == core ]] || continue
    for img in $(podman images --format '{{.Repository}}:{{.Tag}}' "$OUTPOST_REGISTRY/outpost-$s" 2>/dev/null); do
      [[ "$img" == "$(image_ref "$s")" ]] && continue
      podman rmi "$img" >/dev/null 2>&1 || true
    done
  done
  # built locally before images were published (localhost/outpost-*:latest)
  for img in $(podman images --format '{{.Repository}}:{{.Tag}}' 2>/dev/null); do
    case "$img" in
      localhost/outpost-*) podman rmi "$img" >/dev/null 2>&1 || true ;;
    esac
  done
  podman image prune -f >/dev/null 2>&1 || true
}
