#!/usr/bin/env bash
# What threads build with, the same on every worker, at the versions tempcode-box has (read there 2026-12-27).
set -euo pipefail
source "$(dirname "$0")/lib.sh"
RUST=1.99.1 CARGO_XWIN=0.25.0 WASM_PACK=0.15.1 UV=0.13.7
JDK=21.0.12.1 JDK_BUILD=1
JDK_SHA=ce79869e1307ed8ee1e2baa86a412b1eb5b75d10a01006d788a6f968bcfaee94
if ((!DRY_RUN)); then apt-get update -q; fi
packages "${AGENT_PACKAGES[@]}" "${ELECTRON_PACKAGES[@]}" git-lfs pkg-config zstd plocate smartmontools
# What a game or desktop crate links and builds with (sound, input, graphics, windows).
packages libasound2-dev libudev-dev libssl-dev libvulkan-dev libx11-dev libxkbcommon-dev libwayland-dev clang mold cmake ffmpeg
# A clone or push that receives nothing for 90 s ends with an error a thread can answer, not a wait with no end.
for want in 'http.lowSpeedLimit 1' 'http.lowSpeedTime 90'; do
  read -r key value <<<"$want"
  if [[ $(git config --system "$key" 2>/dev/null) == "$value" ]]; then skip "git $want"; else run git config --system "$key" "$value"; fi
done
REPOS_CHANGED=0
node_repo
if ((REPOS_CHANGED && !DRY_RUN)); then apt-get update -q; fi
packages nodejs
bun_for root
bun_for agents
# Login shells, a thread's among them, find the agents user's own programs.
put /etc/profile.d/docket-worker.sh <<'EOT'
for dir in "$HOME/.cargo/bin" "$HOME/.npm-global/bin" "$HOME/.bun/bin" "$HOME/.local/bin"; do
  case ":$PATH:" in *":$dir:"*) ;; *) [ -d "$dir" ] && PATH="$dir:$PATH" ;; esac
done
export PATH
EOT

# Java: Temurin, whose files stay root's.
java=$AGENTS_HOME/.jdks/jdk-$JDK+$JDK_BUILD
if [[ -x $java/bin/java ]]; then skip "JDK $JDK"
elif ((DRY_RUN)); then would "install JDK $JDK in $java"
else
  curl -fsSL -o "$STATE/jdk.tar.gz" "https://github.com/adoptium/temurin21-binaries/releases/download/jdk-$JDK%2B$JDK_BUILD/OpenJDK21U-jdk_x64_linux_hotspot_${JDK}_$JDK_BUILD.tar.gz"
  echo "$JDK_SHA  $STATE/jdk.tar.gz" | sha256sum -c --status || die 'The JDK download does not match its checksum'
  install -d -o agents -g agents "$AGENTS_HOME/.jdks"
  rm -rf "$STATE/jdk"; mkdir "$STATE/jdk"
  tar -xzf "$STATE/jdk.tar.gz" -C "$STATE/jdk" --no-same-owner
  mv "$STATE/jdk/jdk-$JDK+$JDK_BUILD" "$java"
  rm -rf "$STATE/jdk" "$STATE/jdk.tar.gz"
  changed "JDK $JDK"
fi
for tool in java javac jar javadoc; do
  [[ $(readlink "/usr/local/bin/$tool") == "$java/bin/$tool" ]] || run ln -sfn "$java/bin/$tool" "/usr/local/bin/$tool"
done

# Rust: the pinned release and stable, with the targets the box builds for.
if [[ -x $AGENTS_HOME/.cargo/bin/rustup ]]; then skip 'rustup'
elif ((DRY_RUN)); then would 'install rustup for agents'
else
  curl -fsSL https://sh.rustup.rs -o "$STATE/rustup-init.sh"; chmod 644 "$STATE/rustup-init.sh"
  as_agents bash "$STATE/rustup-init.sh" -y --no-modify-path --profile minimal --default-toolchain stable
  changed 'rustup'
fi
if ((DRY_RUN)); then would "Rust $RUST and stable, clippy and rustfmt, for Linux, Windows, wasm and the Mac; cargo-xwin $CARGO_XWIN, wasm-pack $WASM_PACK, uv $UV"
else
  as_agents rustup toolchain install "$RUST" stable --profile minimal -c clippy -c rustfmt -t x86_64-pc-windows-msvc -t wasm32-unknown-unknown --no-self-update
  as_agents rustup target add --toolchain stable aarch64-apple-darwin
  for want in "cargo-xwin $CARGO_XWIN" "wasm-pack $WASM_PACK"; do
    read -r crate version <<<"$want"
    if as_agents cargo install --list | grep -qx "$crate v$version:"; then skip "$want"
    else as_agents cargo install --quiet --locked "$crate@$version"; changed "$want"; fi
  done
  if [[ $(as_agents uv --version 2>/dev/null) == "uv $UV"* ]]; then skip "uv $UV"
  else
    curl -fsSL "https://astral.sh/uv/$UV/install.sh" -o "$STATE/uv-install.sh"; chmod 644 "$STATE/uv-install.sh"
    as_agents env UV_NO_MODIFY_PATH=1 sh "$STATE/uv-install.sh"; changed "uv $UV"
  fi
fi

# A thread's shell is no login shell and does not read profile.d: these it finds by name, as it finds java.
for tool in rustup cargo rustc rustdoc rustfmt cargo-fmt cargo-clippy clippy-driver cargo-xwin wasm-pack; do
  [[ $(readlink "/usr/local/bin/$tool") == "$AGENTS_HOME/.cargo/bin/$tool" ]] || run ln -sfn "$AGENTS_HOME/.cargo/bin/$tool" "/usr/local/bin/$tool"
done

# Gradle and Maven come by each project's own wrapper; these are their caches.
run install -d -o agents -g agents "$AGENTS_HOME/.gradle" "$AGENTS_HOME/.m2"
if [[ ! -e $AGENTS_HOME/.gradle/gradle.properties ]]; then
  # An idle Gradle daemon leaves after ten minutes, as on the box. A project's own token is added here by hand.
  put "$AGENTS_HOME/.gradle/gradle.properties" 600 agents agents <<<'org.gradle.daemon.idletimeout=600000'
else skip 'gradle.properties'; fi
