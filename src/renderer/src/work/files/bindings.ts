import { keyCaps } from "../../lib/keys";
import { IS_MAC } from "../../lib/platform";
import { addKeybindingGroup } from "../../lib/settings";

/**
 * The Files place's keys, as Settings → Keybindings lists them and `shortcutFor("Files (Work)", …)` reads them.
 * While focus is inside the Files view the tab chords are its own (lib/filesKeys.ts, chords.ts); the tree beside
 * the editor is the app's "Files" group. The table rides the Files view's chunk and the settings chunk, never the
 * first paint: importing this file lists the group.
 */
const [CMD, SHF, CTL, DEL, RET] = keyCaps("mod+shift+ctrl+delete+enter");

addKeybindingGroup({
  title: "Files (Work)",
  work: true,
  bindings: [
    { name: "New tab", keys: [[CMD, "T"]] },
    { name: "Close tab", keys: [[CMD, "W"]] },
    { name: "Reopen closed tab", keys: [[CMD, SHF, "T"]] },
    { name: "Next tab", keys: [[CTL, "Tab"], [CMD, SHF, "]"]] },
    { name: "Previous tab", keys: [[CTL, SHF, "Tab"], [CMD, SHF, "["]] },
    { name: "Back", keys: [[CMD, "["]] },
    { name: "Forward", keys: [[CMD, "]"]] },
    { name: "Go to", keys: [[CMD, "P"]] },
    { name: "Search", keys: [[CMD, "F"], ["/"]] },
    { name: "Open", keys: [[RET]] },
    { name: "Quick Look", keys: [["Space"]] },
    { name: "Parent folder", keys: [[CMD, "↑"]] },
    { name: "New folder", keys: [[CMD, SHF, "N"]] },
    { name: "Rename", keys: [["F2"]] },
    // ⌘⌫ on a Mac, as in Finder; a PC's Delete alone, as in Explorer.
    { name: "Delete", keys: [IS_MAC ? [CMD, DEL] : [DEL]] },
    { name: "Select all", keys: [[CMD, "A"]] },
    { name: "Leave full window", keys: [["Esc"]] },
  ],
});
