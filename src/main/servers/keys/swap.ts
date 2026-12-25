/**
 * How a file of a login's own is written anew on a server (docs/agents/servers.md "2. Keys"): its list of keys, its
 * SSH settings. The new text is made beside it, with its mode, and moved into place, so a cut line or a full disk
 * leaves the old one whole. Someone else may write to it meanwhile, a cloud's agent as well as a person:
 *   - what they put in place before the move is seen, and the new text is made again from it;
 *   - a line they add while it goes is still in the old file, which is held by a second name, and follows it over.
 *
 * `next` makes the new text from the old, on its streams. `swap <file>` answers 0; 1, it could not be written; 2, a link
 * that leads nowhere; 3, it was never still.
 */
export const SWAP = `same() { [ "$(cat "$1" 2>/dev/null; echo .)" = "$(cat "$2" 2>/dev/null; echo .)" ]; }
swap() {
  sf=$1
  if [ -L "$sf" ]; then sf=$(readlink -f "$sf" 2>/dev/null); [ -n "$sf" ] || return 2; fi
  st=$sf.docket-$$
  trap 'rm -f "$st" "$st.was" "$st.old"' EXIT
  sn=0
  while [ $sn -lt 20 ]; do
    sn=$((sn + 1))
    rm -f "$st" "$st.was" "$st.old"
    cp "$sf" "$st.was" && cp -p "$sf" "$st" && next <"$st.was" >"$st" || return 1
    ln "$sf" "$st.old" 2>/dev/null || cp -p "$sf" "$st.old" || return 1
    same "$st.old" "$st.was" || continue
    mv -f "$st" "$sf" || return 1
    same "$st.old" "$st.was" || tail -c "+$(($(wc -c <"$st.was") + 1))" "$st.old" >>"$sf"
    return 0
  done
  return 3
}
`
