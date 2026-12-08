# Sourced by scripts/release-publish.sh (and its test).
#
# proofs_base VERSION FEED_VERSION: the release the publish's proofs are
# measured from (gate.ts --after-release: the rows whose paths changed since,
# and the line saying the computer code changed since). It is the version the
# feed served before this publish, read before the release was promoted, as
# its v-tag: a publish that pushed its tag and failed before the feed changed
# reached nobody, so its tag is no baseline. With the feed unread, or a
# version this checkout has no tag for, nothing: the baseline is unknown, so
# every row runs and the proofs say so (gate.ts `computerDueLine`), rather
# than count from a tag that may never have been published.
proofs_base() {
  if [ -n "$2" ] && [ "$2" != "$1" ] && git rev-parse -q --verify "refs/tags/v$2^{commit}" >/dev/null 2>&1; then
    echo "v$2"
  fi
  return 0
}
