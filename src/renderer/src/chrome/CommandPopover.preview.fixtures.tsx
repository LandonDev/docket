// Fixtures for `bun run ui:preview src/renderer/src/chrome/CommandPopover.preview.tsx#SlashMenuPreview`.
// Static capture shows the visible rows. Typing and keyboard selection need interaction.
import { previewProject, previewSession } from "../lib/previewHost.preview";

const cmd = (name: string, description: string, source: string, scope = "user") => ({ name, description, source, scope });

export default [
  {
    name: "The slash menu open on /re",
    props: {
      active: 0,
      matches: {
        mode: "command",
        rows: [
          cmd("review", "Review the current diff for correctness bugs", "command"),
          cmd("release", "Cut and publish a release", "command", "project"),
          cmd("refactor", "Restructure code without changing behaviour", "skill"),
          cmd("research", "Investigate a question across the codebase", "skill"),
        ],
      },
    },
  },
  { name: "No match on /zzz", props: { active: 0, typed: "/zzz", matches: { mode: "command", rows: [], query: "zzz" } } },
  { name: "Nothing to list on a bare /", props: { active: 0, typed: "/", matches: { mode: "command", rows: [], query: "" } } },
  { name: "Commands could not load", props: { active: 0, typed: "/", matches: { mode: "command", rows: [], failed: true } } },
  {
    name: "Files, threads and notes",
    props: {
      active: 1, typed: "@notes",
      matches: { mode: "file", rows: [
        { kind: "file", file: { name: "notes.ts", path: "/projects/field-notes/src/notes.ts", relative: "src/notes.ts" } },
        { kind: "thread", session: previewSession({ id: "preview-at-thread", title: "Speed up the notes list" }) },
        { kind: "note", file: { name: "Notes for the next release", path: "release-notes", relative: "Notes for the next release" } },
      ] },
    },
  },
  { name: "An @ while the project's files are read", props: { active: 0, typed: "@", matches: { mode: "file", rows: [], loading: true } } },
  {
    name: "An @ whose file read failed, with names in hand",
    props: {
      active: 0, typed: "@notes",
      matches: { mode: "file", note: "Couldn't search files", failed: true, rows: [
        { kind: "file", file: { name: "notes.ts", path: "/projects/field-notes/src/notes.ts", relative: "src/notes.ts" } },
      ] },
    },
  },
  { name: "An @ whose file read failed, nothing in hand", props: { active: 0, typed: "@zzz", matches: { mode: "file", rows: [], note: "Couldn't search files", failed: true } } },
  {
    name: "Long names: a file, a note, and a thread of another project",
    props: {
      active: 0, typed: "@migrat", projectId: previewProject.id,
      matches: { mode: "file", rows: [
        { kind: "file", file: { name: "a.ts", path: "/p/a.ts", relative: "src/main/server/work/office/vm/migrations/2026-11-24-split-the-office-helper-door-from-the-guest-agent.ts" } },
        { kind: "file", file: { name: "split-helper-door.ts", path: "/p/split-helper-door.ts", relative: "src/main/server/work/office/vm/migrations/split-helper-door.ts" } },
        { kind: "file", file: { name: "index.ts", path: "/p/canvas/index.ts", relative: "src/renderer/src/work/office/live/guests/canvas/index.ts" } },
        { kind: "file", file: { name: "index.ts", path: "/p/forms/index.ts", relative: "src/renderer/src/work/office/live/guests/forms/index.ts" } },
        { kind: "note", file: { name: "Migration checklist for the office helper door and the guest agent, with every step", path: "migration-notes", relative: "Migration checklist" } },
        { kind: "thread", session: previewSession({ id: "preview-at-foreign", title: "Migrate the office helper door to its own process", projectId: "other" }) },
      ] },
    },
  },
];
