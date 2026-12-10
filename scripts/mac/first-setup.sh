#!/bin/bash
# The part of a new Mac's first setup that needs its password
# (docs/agents/several-computers.md "First setup of a Mac"). Run it once on
# that Mac, in Terminal, signed in as the user Docket runs as:
#
#   bash first-setup.sh            asks the password once, then sets each step
#   bash first-setup.sh --dry-run  says each step and whether it is done; changes nothing
#
# Each step reads first and does nothing where it is done already, so it is
# safe to run twice. A step that fails says where to do it by hand and the
# rest go on. It sets:
#   - sleep never, and start after a power cut (pmset);
#   - the screen lock off (computer use stops at a locked screen);
#   - Remote Login and Screen Sharing on: doors that work where Docket cannot;
#   - the Command Line Tools, Homebrew, bun, node, git and gh.
# What only hands can do (automatic login, FileVault, a display, the
# Accessibility and Screen Recording grants, gh auth login, Xcode) is left to
# the computer's "Ready for work" section in Docket, which says each.
set -uo pipefail
# FIRST_SETUP_TOOLS is the test's seam (scripts/mac/firstSetup.test.ts): stand-ins for the macOS tools.
export PATH="${FIRST_SETUP_TOOLS:+$FIRST_SETUP_TOOLS:}/opt/homebrew/bin:/usr/local/bin:$HOME/.bun/bin:/usr/bin:/bin:/usr/sbin:/sbin"

DRY=0
case ${1:-} in
  --dry-run) DRY=1 ;;
  '') ;;
  *) echo "first-setup: unknown argument $1 (try --dry-run)" >&2; exit 2 ;;
esac

[[ $(uname) == Darwin ]] || { echo 'first-setup: this is for a Mac.' >&2; exit 1; }
[[ $EUID -ne 0 ]] || { echo 'first-setup: run it as the user Docket runs as, not with sudo; it asks for the password itself.' >&2; exit 1; }

LEFT=()
# One step: its name, a test that it is done, and the command that does it, with where to do it by hand.
step() {
  local name=$1 done_test=$2 run=$3 by_hand=$4
  if eval "$done_test" >/dev/null 2>&1; then
    echo "  done     $name"
    return
  fi
  if ((DRY)); then
    echo "  to do    $name"
    return
  fi
  if eval "$run" && eval "$done_test" >/dev/null 2>&1; then
    echo "  set      $name"
  else
    echo "  failed   $name: $by_hand"
    LEFT+=("$name: $by_hand")
  fi
}

if ((!DRY)); then
  echo 'first-setup: the password, once, for the steps under sudo.'
  sudo -v || { echo 'first-setup: no password, nothing was changed.' >&2; exit 1; }
  # Keep sudo's ticket while the installers run; it ends with this script.
  while true; do sudo -n true; sleep 50; kill -0 "$$" 2>/dev/null || exit; done 2>/dev/null &
  KEEP=$!
  trap 'kill "$KEEP" 2>/dev/null' EXIT
fi

echo 'Power'
step 'Never sleeps' \
  'pmset -g | grep -Eq "^[[:space:]]*sleep[[:space:]]+0([^0-9]|$)"' \
  'sudo pmset -a sleep 0 disksleep 0' \
  'System Settings › Energy'
step 'Starts after a power cut' \
  'pmset -g | grep -Eq "^[[:space:]]*autorestart[[:space:]]+1"' \
  'sudo pmset -a autorestart 1' \
  'System Settings › Energy › Start up automatically after a power failure'

echo 'Screen'
step 'Screen lock off' \
  'sysadminctl -screenLock status 2>&1 | grep -qi "screenLock is off"' \
  'sysadminctl -screenLock off -password -' \
  'System Settings › Lock Screen › Require password: Never'

echo 'Doors'
step 'Remote Login' \
  'launchctl print system/com.openssh.sshd' \
  'sudo systemsetup -f -setremotelogin on' \
  'System Settings › General › Sharing › Remote Login'
step 'Screen Sharing' \
  'launchctl print system/com.apple.screensharing' \
  'sudo launchctl enable system/com.apple.screensharing; sudo launchctl bootstrap system /System/Library/LaunchDaemons/com.apple.screensharing.plist' \
  'System Settings › General › Sharing › Screen Sharing'

echo 'Tools'
# The Command Line Tools with no dialog: softwareupdate lists them while this marker is there.
clt_install() {
  local marker=/tmp/.com.apple.dt.CommandLineTools.installondemand.in-progress label
  touch "$marker"
  label=$(softwareupdate -l 2>/dev/null | sed -n 's/^\* Label: \(Command Line Tools.*\)$/\1/p' | tail -1)
  [[ -n $label ]] && sudo softwareupdate -i "$label"
  local ok=$?
  rm -f "$marker"
  [[ -n $label ]] && return "$ok"
  return 1
}
step 'Command Line Tools' \
  'xcode-select -p' \
  'clt_install' \
  'run xcode-select --install and press Install'
step 'Homebrew' \
  'command -v brew' \
  'NONINTERACTIVE=1 /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"' \
  'see brew.sh'
step 'bun' \
  'command -v bun' \
  'curl -fsSL https://bun.sh/install | bash' \
  'see bun.sh'
for tool in node git gh; do
  step "$tool" \
    "command -v $tool && $tool --version" \
    "brew install $tool" \
    "brew install $tool"
done

if ((DRY)); then
  echo 'Nothing was changed.'
  exit 0
fi
if ((${#LEFT[@]})); then
  echo 'Left to do by hand:'
  printf '  %s\n' "${LEFT[@]}"
fi
echo "Next: Docket's Ready for work section on this computer's page says what only hands can do."
((${#LEFT[@]} == 0))
