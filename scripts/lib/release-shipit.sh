# Sourced by scripts/release-publish.sh (and its test).
#
# The installed copies of the app, for the publish's ShipIt check. Squirrel's
# ShipIt holds an update to the designated requirement of the app ALREADY
# INSTALLED, so that app is the reference: the new zip checked against the
# app it was made from proves nothing about whether an install will take it
# (the Mac mini's app is in ~/Applications; the check looked in /Applications
# alone and fell back to comparing the new app with itself).
#
# installed_apps PRODUCT ROOT...: each installed copy, one real path a line,
# no path twice:
#   - $TEMP_CODE_INSTALLED_APP, the bundle the app that started this publish
#     runs from (hostJobs.ts `installedAppOf`), when it is a bundle;
#   - in each ROOT (/Applications and ~/Applications): PRODUCT.app, and
#     TempCode.app from before the rename (the same identifier and team, so
#     the same requirement).
# Nothing printed means no installed copy: the caller says the check against
# one is skipped, in so many words, and never compares in silence.
installed_apps() {
  ia_product=$1
  shift
  ia_seen=
  {
    [ -z "${TEMP_CODE_INSTALLED_APP:-}" ] || printf '%s\n' "$TEMP_CODE_INSTALLED_APP"
    for ia_root in "$@"; do
      printf '%s\n' "$ia_root/$ia_product.app" "$ia_root/TempCode.app"
    done
  } | while IFS= read -r ia; do
    [ -d "$ia/Contents" ] || continue
    ia_real=$(cd "$ia" 2>/dev/null && pwd -P) || continue
    case "
$ia_seen
" in
      *"
$ia_real
"*) continue ;;
    esac
    ia_seen="$ia_seen
$ia_real"
    printf '%s\n' "$ia_real"
  done
}

# shipit_holds CHECKER INSTALLED NEW: 0 when NEW satisfies INSTALLED's
# designated requirement. CHECKER is the compiled scripts/sqrlcheck.swift
# (ShipIt's own call); empty, the same question through codesign: the
# installed app's requirement read with `codesign -d -r-`, and the new app
# verified against it, nested code and all.
shipit_holds() {
  if [ -n "$1" ]; then
    "$1" "$2" "$3"
    return $?
  fi
  sh_req=$(codesign -d -r- "$2" 2>&1 | sed -n 's/^designated => //p')
  [ -n "$sh_req" ] || { echo "no designated requirement could be read from $2" >&2; return 2; }
  echo "designated requirement of $2:"
  echo "  $sh_req"
  codesign --verify --deep --strict -R="$sh_req" "$3"
}
