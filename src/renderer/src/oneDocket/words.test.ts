import { afterEach, describe, expect, it } from "vitest";
import { CROSS_JOB_CHATS } from "@shared/work/ids";
import { ONE_WORDS } from "./words";
import { threadHintFor } from "../surfaces/threads/threadTypes";
import { workAccessHint, workAccessLabel } from "../work/composer/access";
import { CLASSIC_WORDS, layoutWords, setLayoutWords } from "../lib/layoutWords";
import { RUNTIME_MODE_HINT, RUNTIME_MODE_LABEL } from "../lib/session";
import { settingsGroupLabel, visibleKeybindingGroups, KEYBINDING_SCOPE_LABEL } from "../lib/settings";
import { settingEntry, settingWords } from "../lib/settings/map";

let back = () => {};
const one = () => void (back = setLayoutWords(ONE_WORDS));
afterEach(() => {
  back();
  back = () => {};
});

const window = { web: false, platform: "darwin" };
const linked = () => settingWords(settingEntry("job.code").section);
const searchRow = () => visibleKeybindingGroups(false, true).find((g) => g.work)!.bindings[1]!.name;

describe("the words a layout brings", () => {
  it("are Classic's own with no layout to bring any", () => {
    expect(layoutWords()).toBe(CLASSIC_WORDS);
    expect([layoutWords().chats, settingsGroupLabel("workspaces", window), linked(), searchRow(), KEYBINDING_SCOPE_LABEL["work-search"]]).toEqual([
      "Work Chats", "Code workspaces", "Linked code workspaces", "Search Work", "In Work search",
    ]);
    expect(workAccessLabel("full-access")).toBe("Works on its own");
    expect(threadHintFor("planning", true)).not.toBe(threadHintFor("planning", false));
  });

  it("are One Docket's once its root brings them, wherever a shared part reads one", () => {
    one();
    expect([layoutWords().chats, settingsGroupLabel("workspaces", window), linked(), searchRow(), KEYBINDING_SCOPE_LABEL["work-search"]]).toEqual([
      "Chats across jobs", "Repos", "Linked repos", "Search jobs", "In job search",
    ]);
  });

  it("name the chats outside every job as the host does", () => {
    expect(ONE_WORDS.chats).toBe(CROSS_JOB_CHATS);
  });

  it("say one set of access names and type hints in every One Docket thread", () => {
    one();
    for (const mode of ["supervised", "auto-accept-edits", "full-access"] as const) {
      expect(workAccessLabel(mode)).toBe(RUNTIME_MODE_LABEL[mode]);
      // The clause on sends is the list's last line there, said once.
      expect(RUNTIME_MODE_HINT[mode].startsWith(workAccessHint(mode))).toBe(true);
      expect(workAccessHint(mode)).not.toMatch(/send/i);
    }
    for (const type of ["chat", "planning", "project-plan", "research"] as const) expect(threadHintFor(type, true)).toBe(threadHintFor(type, false));
    expect(threadHintFor("chat", false)).not.toMatch(/code/i);
  });
});
