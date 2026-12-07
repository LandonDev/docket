// Fixtures for `bun run ui:preview src/renderer/src/chrome/Composer.tsx#Composer`:
// the box before a first message (its draft row open), three lines in the
// field, the meter amber, a draft with its row under the box, and drafts
// with the type choice (Chat, Master, a type from the other control) and
// the name field (one with its folder, where the name gives way first). The docked footer of a
// thread with messages (the slot, the queue, attachments) is
// Composer.preview.tsx#DockedComposerPreview. Sending and dismissal need interaction.
import type { ComponentProps } from "react";
import type { Composer } from "./Composer";

const noop = () => {};
export const composerFixtureBase: ComponentProps<typeof Composer> = {
  focused: false,
  harness: "claude",
  model: "claude:opus-5.5",
  runtimeMode: "supervised",
  cwd: "/srv/agents/work/temp-code",
  executionCwd: "/srv/agents/work/temp-code",
  sessionId: "fixture-thread",
  recents: [],
  onFocus: noop,
  onCwdChange: noop,
  onModelChange: noop,
  onRuntimeModeChange: noop,
  onSubmit: noop,
};
const base = composerFixtureBase;

export default [
  { name: "At rest, before the first message", props: { ...base, context: { used: 84_000, window: 200_000 } } },
  {
    name: "Three lines",
    props: {
      ...base,
      sessionId: "fixture-three-lines",
      context: { used: 84_000, window: 200_000 },
      initialDraft: "Rework the login flow so a lapsed token asks once\nKeep the remembered draft\nThen run the tests you touched",
    },
  },
  { name: "Context amber", props: { ...base, sessionId: "fixture-amber", context: { used: 176_000, window: 200_000 } } },
  { name: "Draft", props: { ...base, sessionId: undefined, shell: true, hideProjectPicker: true } },
  {
    name: "Draft, Master chosen",
    props: { ...base, sessionId: undefined, shell: true, hideProjectPicker: true, threadType: "chat", onThreadTypeChange: noop, master: true, onMasterChange: noop },
  },
  {
    // A type from the other control: the switch holds no choice, the control names the type.
    name: "Draft, another type",
    props: { ...base, sessionId: undefined, shell: true, hideProjectPicker: true, threadType: "planning", onThreadTypeChange: noop, master: false, onMasterChange: noop, draftTitle: "", onDraftTitleChange: noop },
  },
  {
    name: "Chat draft, unnamed",
    props: { ...base, sessionId: undefined, shell: true, hideProjectPicker: true, threadType: "chat", onThreadTypeChange: noop, master: false, onMasterChange: noop, draftTitle: "", onDraftTitleChange: noop },
  },
  {
    name: "Chat draft, named",
    props: { ...base, sessionId: undefined, shell: true, hideProjectPicker: true, threadType: "chat", onThreadTypeChange: noop, master: false, onMasterChange: noop, draftTitle: "Gateway deadline audit", onDraftTitleChange: noop },
  },
  {
    // The row's whole set in a narrow column: the name field gives way before the folder does.
    name: "Chat draft with its folder, unnamed",
    props: { ...base, sessionId: undefined, shell: true, threadType: "chat", onThreadTypeChange: noop, master: false, onMasterChange: noop, draftTitle: "", onDraftTitleChange: noop },
  },
  {
    // The widest row: the folder, the branch's word, the switch and a type from the other control. Look at it at the pane's 360px floor.
    name: "Draft of another type with its folder",
    props: { ...base, sessionId: undefined, shell: true, threadType: "planning", onThreadTypeChange: noop, master: false, onMasterChange: noop, draftTitle: "", onDraftTitleChange: noop },
  },
  {
    name: "Inbox card",
    props: { ...base, inboxCard: { provider: "linear", kind: "linear", identifier: "NOTES-24", title: "Keep the table visible on refresh", url: "https://tracker.example/notes-24", source: "Field Notes", labels: [], prompt: "Keep the last page visible." } },
  },
  {
    name: "Note card",
    props: { ...base, noteCard: { id: "preview-note", slug: "cache-notes", title: "Cache notes", body: "Keep the last page visible while the next one loads." } },
  },
  {
    name: "Handoff card",
    props: { ...base, handoffCard: { from: "claude", to: "codex", brief: "Read the cache and test the refresh state.", request: "Check the notes list", files: 2 } },
  },
];
