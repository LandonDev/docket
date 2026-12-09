// Fixtures for `bun run ui:preview src/renderer/src/surfaces/threads/NotesPanel.tsx#NotesView`. The harness parses markdown on the main thread. Editing needs a live page.
const now = Date.now();
const notes = `## Goal

Make the right panel's sections read as one surface.

## Decisions

- Branch folds into Changes as its lower group.
- Notes edit in place.

## State

Slice 1 landed; slice 4 in flight.
`;

const base = {
  loading: false,
  text: notes,
  updatedAt: now - 120_000,
  saving: "idle" as const,
  editing: false,
  draft: "",
  remoteChanged: false,
  title: "A5: the right panel",
  cwd: "/srv/agents/work/temp-code",
  onEdit: () => {},
  onDone: () => {},
  onChange: () => {},
  onLoadTheirs: () => {},
};

export default [
  { name: "notes", props: base },
  { name: "loading", props: { ...base, loading: true, text: "", updatedAt: null } },
  { name: "empty", props: { ...base, text: "", updatedAt: null } },
  { name: "read failed", props: { ...base, readFailed: true, onRetryRead: () => {}, text: "", updatedAt: null } },
  { name: "editing, the thread wrote meanwhile", props: { ...base, editing: true, draft: notes, remoteChanged: true, saving: "saved" as const } },
  { name: "save failed", props: { ...base, editing: true, draft: notes, saving: "failed" as const, why: "The box did not answer", onRetry: () => {} } },
  { name: "save failed, the key refused: the reason wraps", props: { ...base, editing: true, draft: notes, saving: "failed" as const, why: "This computer's key may not do that on the box", onRetry: () => {} } },
  { name: "save failed, the link down: the composer's line says why", props: { ...base, editing: true, draft: notes, saving: "failed" as const, why: null, onRetry: () => {} } },
];
