#!/bin/bash
# Sets a copied Mac's Docket data aside, so the copy can be set up as a
# computer of its own (docs/agents/several-computers.md "The 16-inch, once").
#
# A Mac made by Migration Assistant holds the other Mac's Docket identity,
# its key to the box and every sign-in. One launch of Docket or Aliax there
# can refresh the shared sign-ins and sign the other Mac out. Run this on
# the copy BEFORE opening either app, with Wi-Fi off and no cable in:
#
#   bash start-fresh.sh            asks for this computer's name, then moves
#   bash start-fresh.sh --dry-run  says what it would move; changes nothing
#
# It needs no network. Nothing of his is deleted: Docket's data, the Aliax
# vault, the CLI sign-in files and the backup job's plist are moved to
# ~/Docket-set-aside-<date>/, to be moved back by hand. The Claude Code
# sign-ins in the Keychain are written there first and only then removed
# (macOS may ask for the password). His folders, checkouts and ~/.docket stay.
#
# It refuses, changing nothing:
#   - on the computer the data was made on (environment.json carries this
#     hardware's stamp, src/main/hardwareId.ts);
#   - where Docket's data changed in the last three days: a copy that was
#     never opened is older, the Mac he uses never is;
#   - unless he types this computer's name.
set -euo pipefail
umask 077
# START_FRESH_TOOLS is the test's seam (scripts/mac/startFresh.test.ts): stand-ins for the macOS tools.
export PATH="${START_FRESH_TOOLS:+$START_FRESH_TOOLS:}/usr/bin:/bin:/usr/sbin:/sbin"

SALT='docket-hardware-v1' # src/shared/hardware.ts HARDWARE_SALT
FRESH_DAYS=3
BACKUP_LABEL=dev.landon.tempcode.backup

die() { echo "start-fresh: $*" >&2; echo 'Nothing was changed.' >&2; exit 1; }
# A path as he reads it: his home as ~.
tilde() {
  case $1 in
    "$HOME"/*) printf '~%s\n' "${1#"$HOME"}" ;;
    *) printf '%s\n' "$1" ;;
  esac
}

# The stamp of a platform id, as hardwareId.ts makes it: sha256 of the salt, a colon and the id in lower case.
stamp_of() {
  local id
  id=$(printf '%s' "$1" | tr '[:upper:]' '[:lower:]' | tr -d '[:space:]')
  printf '%s' "$SALT:$id" | shasum -a 256 | cut -d' ' -f1
}

if [[ ${1:-} == --stamp ]]; then
  [[ -n ${2:-} ]] || die 'usage: start-fresh.sh --stamp <platform id>'
  stamp_of "$2"
  exit 0
fi
dry=0
case ${1:-} in
  '') ;;
  --dry-run) dry=1 ;;
  *) die "unknown argument: $1 (usage: start-fresh.sh [--dry-run])" ;;
esac

[[ $(uname -s) == Darwin ]] || die 'this is for a Mac'
[[ -n ${HOME:-} && -d $HOME ]] || die 'no home folder'
support="$HOME/Library/Application Support"

# ── what is here ────────────────────────────────────────────────────────
# Docket's data folder under each name it has had; a link (temp-code → Docket) is moved as the link it is.
data=()
for name in Docket temp-code TempCode; do
  if [[ -e "$support/$name" || -L "$support/$name" ]]; then data+=("$support/$name"); fi
done
vault="$support/aliax"
signins=()
for file in .claude/.credentials.json .codex/auth.json .config/muse/auth.json; do
  if [[ -f "$HOME/$file" ]]; then signins+=("$file"); fi
done
# Muse keeps a copy of its sign-in beside it when it moves it to the Keychain.
for path in "$HOME"/.config/muse/auth.json.keychain-backup-*; do
  if [[ -f $path ]]; then signins+=("${path#"$HOME"/}"); fi
done
backup_plist="$HOME/Library/LaunchAgents/$BACKUP_LABEL.plist"
# Claude Code's sign-ins in the login Keychain: the plain one, and one per config folder Docket made.
keychain=()
while IFS= read -r service; do
  if [[ -n $service ]]; then keychain+=("$service"); fi
done < <(security dump-keychain 2>/dev/null | sed -n 's/^ *"svce"<blob>="\(Claude Code-credentials[^"]*\)"$/\1/p' | sort -u)

if [[ ${#data[@]} -eq 0 && ! -e $vault && ${#signins[@]} -eq 0 && ! -e $backup_plist && ${#keychain[@]} -eq 0 ]]; then
  echo "Nothing of Docket's is on this computer. It is ready to be set up."
  exit 0
fi

# ── the two refusals ────────────────────────────────────────────────────
platform_id=$(ioreg -rd1 -c IOPlatformExpertDevice 2>/dev/null | sed -n 's/.*"IOPlatformUUID" = "\([^"]*\)".*/\1/p' || true)
platform_id=${platform_id%%$'\n'*}
[[ -n $platform_id ]] || die "could not read this computer's hardware id, so it cannot be told from the one the data was made on"
this_stamp=$(stamp_of "$platform_id")
[[ $this_stamp =~ ^[0-9a-f]{64}$ ]] || die "could not make this computer's stamp"
model=$(sysctl -n hw.model 2>/dev/null || true)

for dir in ${data[@]+"${data[@]}"}; do
  if [[ -L $dir ]]; then continue; fi
  record="$dir/environment.json"
  held=''
  if [[ -f $record ]]; then
    held=$(sed -n 's/.*"hardware"[[:space:]]*:[[:space:]]*"\([0-9a-f]\{64\}\)".*/\1/p' "$record" || true)
    held=${held%%$'\n'*}
  fi
  if [[ -n $held && $held == "$this_stamp" ]]; then
    die "Docket's data here was made on this computer. This is not a copy."
  fi
  fresh=$(find "$dir" -maxdepth 1 -type f -mtime "-$FRESH_DAYS" -print -quit 2>/dev/null || true)
  if [[ -n $fresh ]]; then
    die "Docket's data here changed in the last $FRESH_DAYS days ($(basename "$fresh")). A copy that was never opened is older: this looks like the Mac you use."
  fi
done

# ── his word ────────────────────────────────────────────────────────────
name=$(scutil --get ComputerName 2>/dev/null || true)
[[ -n $name ]] || die 'this computer has no name to check against'
today=$(date +%Y-%m-%d)
aside="$HOME/Docket-set-aside-$today"
n=2
while [[ -e $aside ]]; do aside="$HOME/Docket-set-aside-$today-$n"; n=$((n + 1)); done

echo "This computer: \"$name\"${model:+ ($model)}"
echo "To be moved to $(tilde "$aside"):"
for dir in ${data[@]+"${data[@]}"}; do echo "  $(tilde "$dir")"; done
if [[ -e $vault ]]; then echo "  $(tilde "$vault")"; fi
for file in ${signins[@]+"${signins[@]}"}; do echo "  ~/$file"; done
if [[ -e $backup_plist ]]; then echo "  $(tilde "$backup_plist") (the nightly backup job, stopped)"; fi
if [[ ${#keychain[@]} -gt 0 ]]; then echo "  ${#keychain[@]} Claude Code sign-in(s) in the Keychain, written there and then removed"; fi
echo 'Docket and Aliax are quit first. Folders, checkouts and ~/.docket stay.'

if [[ $dry -eq 1 ]]; then
  echo 'Dry run: nothing was changed.'
  exit 0
fi

printf "Type this computer's name to go on: "
IFS= read -r typed || typed=''
[[ $typed == "$name" ]] || die "that is not this computer's name"

# ── quit what would write ───────────────────────────────────────────────
# By signal, never by AppleScript: asking an app to quit can open it first, and one launch is the harm.
uid=$(id -u)
# The copied backup job would put this Mac's data under the other Mac's label. Aliax's shim (com.aliax.shim) is left
# alone: it only forwards requests and holds no sign-in.
launchctl bootout "gui/$uid/$BACKUP_LABEL" 2>/dev/null || true
apps='/Applications/(Docket|TempCode|Aliax)\.app/Contents/MacOS/'
if pgrep -f "$apps" >/dev/null 2>&1; then
  pkill -TERM -f "$apps" 2>/dev/null || true
  for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15; do
    pgrep -f "$apps" >/dev/null 2>&1 || break
    sleep 1
  done
  if pgrep -f "$apps" >/dev/null 2>&1; then
    die 'Docket or Aliax did not quit. Quit them from the Dock (do not open them) and run this again.'
  fi
fi

# ── move ────────────────────────────────────────────────────────────────
mkdir -p "$aside/Application Support" "$aside/home" "$aside/LaunchAgents" "$aside/Keychain"
moved() { echo "moved $(tilde "$1")"; }
# Real folders first, then the links that pointed at them.
for dir in ${data[@]+"${data[@]}"}; do
  if [[ -L $dir ]]; then continue; fi
  mv "$dir" "$aside/Application Support/"
  moved "$dir"
done
for dir in ${data[@]+"${data[@]}"}; do
  if [[ ! -L $dir ]]; then continue; fi
  mv "$dir" "$aside/Application Support/"
  moved "$dir"
done
if [[ -e $vault ]]; then
  mv "$vault" "$aside/Application Support/"
  moved "$vault"
fi
for file in ${signins[@]+"${signins[@]}"}; do
  mkdir -p "$aside/home/$(dirname "$file")"
  mv "$HOME/$file" "$aside/home/$file"
  moved "$HOME/$file"
done
if [[ -e $backup_plist ]]; then
  mv "$backup_plist" "$aside/LaunchAgents/"
  moved "$backup_plist"
fi

# The Keychain cannot be moved: each sign-in is written aside, and removed only once that file holds it.
kept=0
left=0
i=0
for service in ${keychain[@]+"${keychain[@]}"}; do
  i=$((i + 1))
  out="$aside/Keychain/$i.json"
  if secret=$(security find-generic-password -s "$service" -w 2>/dev/null) && [[ -n $secret ]]; then
    printf '%s\n' "$secret" > "$out"
    printf '%s\n' "$service" > "$aside/Keychain/$i.name"
    if [[ -s $out ]] && security delete-generic-password -s "$service" >/dev/null 2>&1; then
      kept=$((kept + 1))
      continue
    fi
  fi
  left=$((left + 1))
  echo "left in the Keychain: $service" >&2
done
unset secret
if [[ $kept -gt 0 ]]; then echo "moved $kept Claude Code sign-in(s) out of the Keychain"; fi

echo
echo "Done. Docket's data from the other computer is in $(tilde "$aside")."
if [[ $left -gt 0 ]]; then
  echo "$left Claude Code sign-in(s) are still in the Keychain: open Keychain Access, search \"Claude Code-credentials\" and delete them before using Claude Code here."
fi
echo 'This computer can now be set up as its own: open Docket and paste a setup link made on your other Mac.'
echo 'Sign in to Claude Code, Codex and Muse again here before using them in a terminal.'
