import { layoutWords } from "../../lib/layoutWords";
import { RUNTIME_MODE_HINT, RUNTIME_MODE_LABEL, type RuntimeMode } from "../../lib/session";

/**
 * Access in Work's words (docs/agents/new-thread-access.md "In a Work thread"): what a Work thread does on its own in
 * each mode. The modes are the code picker's three; only their words change. What reaches other people waits for his
 * press in every mode (the Outbox's hold), which the list's last line says once.
 */
export const WORK_ACCESS_LABEL: Record<RuntimeMode, string> = {
  supervised: "Asks first",
  "auto-accept-edits": "Edits on its own",
  auto: "Edits on its own",
  "full-access": "Works on its own",
};

/** A mode's name here: Work's own in Classic; in One Docket the one every thread's picker and Settings say. */
export const workAccessLabel = (mode: RuntimeMode): string => (layoutWords().oneSet ? RUNTIME_MODE_LABEL : WORK_ACCESS_LABEL)[mode];

export const WORK_ACCESS_HINT: Record<RuntimeMode, string> = {
  supervised: "Asks before it changes a file or runs a program.",
  "auto-accept-edits": "Changes files on its own, asks before it runs a program.",
  auto: "Changes files on its own, asks before it runs a program.",
  "full-access": "Changes files and runs programs without asking.",
};

/** A mode's line here: in One Docket every thread's, less its clause on sends, which the list's last line says. */
export const workAccessHint = (mode: RuntimeMode): string =>
  !layoutWords().oneSet ? WORK_ACCESS_HINT[mode] : mode === "full-access" ? "Asks before nothing" : RUNTIME_MODE_HINT[mode];

/** The hold, said once under the modes: no mode sends anything for him. */
export const WORK_ACCESS_HOLD = "Sending, posting and sharing always wait for your press.";

/** The same line while his job approves everything automatically: the hold is his setting's to lift, and it is lifted. */
export const WORK_ACCESS_AUTO = "This job approves everything automatically: sending, posting and sharing go without your press.";
