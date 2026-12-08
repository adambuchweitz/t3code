#!/usr/bin/env bash
# Prepare the frozen archive and cached Rust binaries before invoking the desktop builder.

rust_toolchain=rust@1.99.1
rust_target=x86_64-unknown-linux-gnu
rust_crates=(resource-monitor hyprland-snap-shot)

sha256() {
  sha256sum < "$1" | cut -d ' ' -f 1
}

rust_build_environment() {
  local dir config
  dir=$(dirname "$1")
  {
    mise exec "$rust_toolchain" -- rustc -vV || return
    mise exec "$rust_toolchain" -- cargo --version || return
    getconf GNU_LIBC_VERSION || return
    cc --version || return
    ld --version || return
    env | LC_ALL=C sort | grep -E '^(RUST[^=]*|CARGO_(BUILD|TARGET|PROFILE|ENCODED|INCREMENTAL)[^=]*|CC[^=]*|CXX[^=]*|CFLAGS[^=]*|AR[^=]*|LD[^=]*|PKG_CONFIG[^=]*|LIBRARY_PATH|CPATH)=' || :
    # Cargo reads configuration above the exported checkout and in CARGO_HOME.
    while [[ $dir != / ]]; do
      for config in "$dir/.cargo/config" "$dir/.cargo/config.toml"; do
        if [[ -f $config ]]; then sha256 "$config"; fi
      done
      dir=$(dirname "$dir")
    done
    for config in /{.cargo/config,.cargo/config.toml} "${CARGO_HOME:-$HOME/.cargo}"/{config,config.toml}; do
      if [[ -f $config ]]; then sha256 "$config"; fi
    done
  } | sha256sum | cut -d ' ' -f 1
}

rust_cache_key() {
  local repo=$1 commit=$2 crate=$3 environment=$4 crate_tree config_tree manifest
  crate_tree=$(git -C "$repo" rev-parse "$commit:native/$crate") || return
  config_tree=$(git -C "$repo" rev-parse --verify "$commit:.cargo" 2>/dev/null || printf 'none')
  manifest=$(git -C "$repo" show "$commit:native/$crate/Cargo.toml") || return
  # If these standalone crates gain a workspace or path dependency, invalidate on all source edits.
  if [[ $manifest =~ (^|[[:space:]{,])(path|workspace)[[:space:]]*= ]] ||
     git -C "$repo" cat-file -e "$commit:Cargo.toml" 2>/dev/null; then
    crate_tree=$(git -C "$repo" rev-parse "$commit^{tree}") || return
  fi
  printf '%s\n' "$crate" "$crate_tree" "$config_tree" "$environment" "$rust_target" |
    sha256sum | cut -d ' ' -f 1
}

cached_binary_is_valid() {
  local entry=$1
  [[ -x $entry/binary && -f $entry/sha256 && $(sha256 "$entry/binary") == "$(cat "$entry/sha256")" ]]
}

publish_cached_binary() (
  local crate_cache=$1 key=$2 binary=$3 staged
  mkdir -p "$crate_cache"
  staged=$(mktemp -d "$crate_cache/.new.XXXXXX")
  trap 'rm -f -- "$staged/binary" "$staged/sha256"; rmdir "$staged" 2>/dev/null || :' EXIT
  install -m 755 "$binary" "$staged/binary"
  sha256 "$staged/binary" > "$staged/sha256"
  if [[ -d $crate_cache/$key ]]; then
    rm -f -- "$crate_cache/$key/binary" "$crate_cache/$key/sha256"
    rmdir "$crate_cache/$key"
  fi
  mv -T "$staged" "$crate_cache/$key"
)

retain_cached_binaries() {
  local crate_cache=$1 timestamp key count=0
  while read -r timestamp key; do
    [[ $key =~ ^[0-9a-f]{64}$ ]] || continue
    ((++count <= 2)) && continue
    rm -f -- "$crate_cache/$key/binary" "$crate_cache/$key/sha256"
    rmdir "$crate_cache/$key"
  done < <(find "$crate_cache" -mindepth 1 -maxdepth 1 -type d -printf '%T@ %f\n' | sort -nr)
}

rust_window_remaining() {
  local hour cutoff
  hour=$(TZ=America/Chicago date +%H)
  case $hour in
    00|01|02|03|04|05) cutoff='today 06:00' ;;
    18|19|20|21|22|23) cutoff='tomorrow 06:00' ;;
    *) return 1 ;;
  esac
  printf '%s\n' "$(( $(TZ=America/Chicago date -d "$cutoff" +%s) - $(date +%s) ))"
}

verify_appimage() (
  local image=$1 version=$2 source_dir=$3 scratch key value asar actual
  scratch=$(mktemp -d)
  trap 'rm -rf -- "$scratch"' EXIT
  cd "$scratch"
  "$image" --appimage-extract > /dev/null
  asar=squashfs-root/resources/app.asar
  [[ -s $asar && ! -e squashfs-root/resources/kde-capture ]]
  [[ -x squashfs-root/resources/hyprland-capture/t3-hyprland-snap-shot ]]
  [[ -x squashfs-root/resources/resource-monitor/t3-resource-monitor ]]
  for key in T3CODE_CLERK_PUBLISHABLE_KEY T3CODE_CLERK_JWT_TEMPLATE T3CODE_CLERK_CLI_OAUTH_CLIENT_ID T3CODE_RELAY_URL; do
    value=$(sed -n "s/^$key=//p" "$source_dir/.env.example")
    value=${value#\"}
    value=${value%\"}
    value=${value#\'}
    value=${value%\'}
    if [[ -z $value ]] || ! grep -aFq -- "$value" "$asar"; then
      printf 'Missing packaged public setting %s\n' "$key" >&2
      exit 1
    fi
  done
  mkdir "$scratch/home"
  actual=$(HOME="$scratch/home" XDG_CONFIG_HOME="$scratch/home/config" \
    XDG_CACHE_HOME="$scratch/home/cache" ELECTRON_RUN_AS_NODE=1 \
    "$scratch/squashfs-root/t3code" "$scratch/$asar/apps/server/dist/bin.mjs" --version)
  [[ $actual == "t3 v$version" ]]
  printf 'Verified AppImage version, public T3 Connect configuration and native helpers.\n'
)

main() {
  set -euo pipefail
  umask 077
  if (($# != 3)) || [[ $(uname -s)-$(uname -m) != Linux-x86_64 ]]; then
    printf 'Usage on Omarchy: %s <reference-checkout> <build-directory> <rust-cache>\n' "$0" >&2
    return 2
  fi
  local repo build cache source_dir commit tree version archive_sha environment
  local crate entry binary remaining corepack node_version pnpm_version start packaged image
  local -A keys
  local -a misses=()
  repo=$(realpath -e "$1")
  build=$(realpath -e "$2")
  mkdir -p "$3"
  cache=$(realpath -e "$3")
  exec 9>"$cache/build.lock"
  flock -n 9 || { printf 'Omarchy AppImage build already running.\n' >&2; return 1; }
  source_dir="$build/source"
  commit=$(jq -er .sourceCommit "$build/metadata.json")
  tree=$(jq -er .sourceTree "$build/metadata.json")
  version=$(jq -er .version "$build/metadata.json")
  archive_sha=$(jq -er .archiveSha256 "$build/metadata.json")
  [[ $commit =~ ^[0-9a-f]{40}$ && $version =~ ^[0-9][0-9A-Za-z.-]+$ ]]
  [[ $(git -C "$repo" rev-parse "$commit^{tree}") == "$tree" ]]
  [[ $(git get-tar-commit-id < "$build/source.tar") == "$commit" ]]
  [[ $(sha256 "$build/source.tar") == "$archive_sha" ]]
  [[ ! -e $source_dir && ! -e $build/artifact && ! -e $build/tools ]]
  unset CARGO_TARGET_DIR CARGO_BUILD_TARGET_DIR
  environment=$(rust_build_environment "$source_dir")
  for crate in "${rust_crates[@]}"; do
    keys[$crate]=$(rust_cache_key "$repo" "$commit" "$crate" "$environment")
    entry="$cache/$crate/${keys[$crate]}"
    if cached_binary_is_valid "$entry"; then
      printf 'Rust cache hit for %s.\n' "$crate"
    else
      printf 'Rust cache miss for %s: no verified binary matches its build inputs.\n' "$crate"
      misses+=("$crate")
    fi
  done
  if ((${#misses[@]})) && ! rust_window_remaining >/dev/null; then
    printf 'Rust build deferred until 18:00 America/Chicago.\n' >&2
    return 75
  fi

  mkdir "$source_dir" "$build/artifact" "$build/tools"
  tar -xf "$build/source.tar" -C "$source_dir"
  cd "$source_dir"
  start=$SECONDS
  for crate in "${rust_crates[@]}"; do
    entry="$cache/$crate/${keys[$crate]}"
    binary="native/$crate/target/$rust_target/release/t3-$crate"
    if cached_binary_is_valid "$entry"; then
      install -D -m 755 "$entry/binary" "$binary"
    else
      remaining=$(rust_window_remaining) || return 75
      ((remaining > 0)) || return 75
      printf 'Building %s within the evening Rust window.\n' "$crate"
      timeout "${remaining}s" mise exec "$rust_toolchain" -- cargo build --locked --release \
        --manifest-path "native/$crate/Cargo.toml" --target "$rust_target" --target-dir "native/$crate/target"
      [[ -x $binary ]]
      publish_cached_binary "$cache/$crate" "${keys[$crate]}" "$binary"
    fi
    touch "$entry"
    retain_cached_binaries "$cache/$crate"
  done
  printf 'Rust preparation: %ss.\n' "$((SECONDS - start))"

  node_version=$(jq -er .engines.node package.json)
  pnpm_version=$(jq -er '.packageManager | sub("^pnpm@"; "")' package.json)
  corepack=$(command -v corepack)
  printf '#!/usr/bin/env bash\nexec %q %q "$@"\n' "$corepack" "pnpm@$pnpm_version" > "$build/tools/pnpm"
  chmod +x "$build/tools/pnpm"
  export PATH="$build/tools:$PWD/node_modules/.bin:$PATH"
  [[ $(mise exec "node@$node_version" -- "$build/tools/pnpm" --version) == "$pnpm_version" ]]
  start=$SECONDS
  mise exec "node@$node_version" -- "$build/tools/pnpm" install --frozen-lockfile
  printf 'Frozen dependency install: %ss.\n' "$((SECONDS - start))"

  cp .env.example .env
  export T3CODE_FLEET_LINUX_APPIMAGE=true
  export T3CODE_DESKTOP_REUSE_RESOURCE_MONITOR=true T3CODE_DESKTOP_REUSE_LINUX_CAPTURE_HELPERS=true
  export T3CODE_GLIBC_BUILD_CEILING="$(getconf GNU_LIBC_VERSION | awk '{print $2}')"
  # The example contains the public production Connect settings.
  set -a
  source ./.env
  set +a
  start=$SECONDS
  mise exec "node@$node_version" "$rust_toolchain" -- node scripts/build-desktop-artifact.ts \
    --platform linux --target AppImage --arch x64 --build-version "$version" --output-dir "$build/artifact"
  printf 'Desktop build and packaging: %ss.\n' "$((SECONDS - start))"
  image="$build/artifact/T3-Code-$version-x86_64.AppImage"
  if [[ -f $build/artifact/builder-debug.yml ]]; then
    mv "$build/artifact/builder-debug.yml" "$build/builder-debug.yml"
  fi
  packaged=$(find "$build/artifact" -mindepth 1 -maxdepth 1 -print)
  [[ -x $image && $packaged == "$image" ]]
  start=$SECONDS
  verify_appimage "$image" "$version" "$source_dir"
  sha256sum "$image" > "$build/appimage.sha256"
  sha256sum --check "$build/appimage.sha256"
  printf 'AppImage verification: %ss.\n' "$((SECONDS - start))"
}

if [[ ${BASH_SOURCE[0]} == "$0" ]]; then
  main "$@"
fi
