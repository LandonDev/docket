# Sourced ahead of an agent's shell command on the Linux host (src/main/server/findIndex.ts, docs/box.md "Finding a
# file by name"). It wraps `find`: a by-name search from a folder that holds the home or every checkout goes to
# find-index.mjs, which answers from the file-name index; every other find, and any it will not answer (exit 99,
# nothing printed), runs as it would have. `command find` never comes here.
if [ -n "${BASH_VERSION:-}" ] && ! declare -F _docket_wide >/dev/null; then
  _docket_find_dir=${BASH_SOURCE[0]%/*}
  # What the call's own stderr is, before a `2>/dev/null` of the command: the line about the index's age goes there.
  _docket_err=$(readlink "/proc/$$/fd/2") || true
  # Claude Code has a `find` function of its own (its built-in bfs): kept, under another name.
  if declare -F find >/dev/null; then
    _docket_find=$(declare -f find)
    eval "_docket_$_docket_find"
    unset _docket_find
  else
    _docket_find() { command find "$@"; }
  fi

  # Wide: the folder is in one that holds the home (/, /usr, /srv/agents/work, ~, ~/.m2), or it holds this checkout and
  # more. Not a checkout or a folder of one, and not a place the index leaves out or that changes by the minute.
  _docket_wide() {
    local d=$1 p
    case $d in
      . | ./) d=$PWD ;;
      /*) ;;
      *) return 1 ;;
    esac
    while [[ $d == */ ]]; do d=${d%/}; done
    case $d/ in /tmp/* | /proc/* | /sys/* | /dev/* | /run/*) return 1 ;; esac
    [[ $HOME/ == "${d%/*}"/* || $PWD == "$d"/* ]] || return 1
    p=$d
    while [[ -n $p ]]; do
      [[ ! -e $p/.git ]] || return 1
      p=${p%/*}
    done
  }

  find() {
    local a wide=1 named=
    for a in "$@"; do
      case $a in
        -name | -iname | -path | -ipath | -wholename | -iwholename) named=1 ;;
      esac
    done
    if [[ -n $named ]]; then
      for a in "$@"; do
        case $a in [-\(!]*) break ;; esac
        _docket_wide "$a" || { wide=; break; }
      done
      if [[ -n $wide && $1 != -* ]] && /usr/bin/env node "$_docket_find_dir/find-index.mjs" "$$" "$_docket_err" "$@"; then return 0; fi
    fi
    _docket_find "$@"
  }
fi
