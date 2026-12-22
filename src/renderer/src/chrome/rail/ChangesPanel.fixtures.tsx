// Fixtures for `bun run ui:preview src/renderer/src/chrome/rail/ChangesPanel.tsx#ChangesView`. Static folds hold their open state.
import type { GitDiffIndex } from "../../lib/fs";
import { BranchPicker } from "../BranchPicker";
import type { AgainstModel } from "./ChangesAgainst";
import { HELD, READ_ONLY, changesRules, type ChangesView, type ChangesActions } from "./ChangesPanel";

const noop = () => {};
const actions: ChangesActions = {
  open: noop,
  openInEditor: noop,
  stage: noop,
  unstage: noop,
  discard: noop,
  toggleHunks: noop,
  stageHunk: noop,
  unstageHunk: noop,
  stageAll: noop,
  unstageAll: noop,
  pull: noop,
  push: noop,
  stash: noop,
  sync: noop,
  createPr: noop,
  viewPr: noop,
  generate: noop,
  commit: noop,
};

const f = (relative: string, over: Partial<GitDiffIndex["files"][number]> = {}) => ({
  path: `/p/${relative}`,
  relative,
  status: "modified",
  additions: 12,
  deletions: 3,
  staged: false,
  unstaged: true,
  ...over,
});

const index = (over: Partial<GitDiffIndex> = {}): GitDiffIndex => ({
  branch: "a5-right-panel-sections",
  files: [],
  additions: 0,
  deletions: 0,
  remote: "origin",
  upstream: "origin/a5-right-panel-sections",
  defaultBranch: "master",
  ahead: 0,
  behind: 0,
  aheadOfDefault: 0,
  ...over,
});

const base = (ix: GitDiffIndex | null, message = "", over: Partial<Parameters<typeof ChangesView>[0]> = {}) => ({
  index: ix,
  pr: null,
  rules: changesRules(ix, null, message, false),
  selectedPath: undefined,
  busy: null,
  error: null,
  message,
  onMessage: noop,
  folds: {},
  editorLabel: () => "Open in VS Code",
  actions,
  rowsInFlow: true,
  ...over,
});

const unstaged = index({
  files: [
    f("src/renderer/src/chrome/rail/ChangesPanel.tsx"),
    f("src/renderer/src/surfaces/editorGit.ts", { additions: 18, deletions: 0 }),
    f("docs/LAYOUT.md", { status: "untracked" }),
  ],
});

const mixed = index({
  files: [
    f("src/renderer/src/chrome/rail/ChangesPanel.tsx", { staged: true, unstaged: false }),
    f("src/renderer/src/chrome/rail/BranchPanel.tsx", { status: "deleted", staged: true, unstaged: false, additions: 0, deletions: 409 }),
    f("src/renderer/src/surfaces/RightPanel.tsx", { additions: 4, deletions: 9 }),
    f("src/renderer/src/lib/rightPanel.ts", { additions: 1, deletions: 3 }),
  ],
});

const now = Date.now();
const against = (over: Partial<AgainstModel> = {}): AgainstModel => ({
  current: "a5-right-panel-sections",
  target: "master",
  locals: ["master", "stable"],
  remotes: ["origin/master"],
  compare: {
    target: "master",
    mergeBase: "base",
    ahead: 3,
    behind: 1,
    ours: [{ sha: "8b258389aa", subject: "A5 slice 1: the Notes section edits in place", authoredAt: now - 3_600_000 }],
    theirs: [{ sha: "2d4a9655bb", subject: "A3 docs: the usage meter", authoredAt: now - 600_000 }],
    files: [
      { path: "src/renderer/src/chrome/rail/ChangesPanel.tsx", adds: 640, dels: 420, status: "modified" },
      { path: "src/renderer/src/chrome/rail/ChangesAgainst.tsx", adds: 330, dels: 0, status: "added" },
      { path: "src/renderer/src/chrome/rail/BranchPanel.tsx", adds: 0, dels: 409, status: "deleted" },
    ],
  },
  branchesKnown: true,
  moving: null,
  blocked: false,
  conflicts: null,
  error: null,
  commitsOpen: false,
  onCommitsOpen: noop,
  onPick: noop,
  onMove: noop,
  onOpen: noop,
  ...over,
});

export const changesPreviewCases = [
  { name: "Host away, cached index: every control held", props: base(mixed, "Update panel", { busy: HELD, rules: changesRules(mixed, null, "Update panel", true) }) },
  { name: "Read-only key: no control that writes", props: base(mixed, "", { busy: READ_ONLY, rules: changesRules(mixed, null, "", true) }) },
  { name: "Failed index read, nothing cached: one red line with Retry", props: base(null, "", { failed: true, actions: { ...actions, retry: noop } }) },
  { name: "Failed index read over the last good rows", props: base(mixed, "", { failed: true, actions: { ...actions, retry: noop } }) },
];

const repoAgainst = against({ fixed: true, target: "main", locals: [], remotes: [] });
/** A repo a thread opened (RightPanel.preview.tsx `RepoPanelPreview`): its private branch goes nowhere by hand. */
export const repoPreviewCases = {
  working: base(unstaged, "", { local: true, against: repoAgainst }),
  committed: base(index({ upstream: null }), "", { local: true, against: repoAgainst }),
  own: base({ ...unstaged, ahead: 2, behind: 1 }, "", {
    pr: { number: 42, title: "A5", url: "https://github.com/o/r/pull/42", state: "open" },
    rules: { ...changesRules({ ...unstaged, ahead: 2, behind: 1 }, null, "", false), canViewPr: true },
    branchPicker: <BranchPicker variant="head" cwd="/p" branch={unstaged.branch ?? undefined} enabled={false} />,
  }),
  unread: base(null, "", { local: true, against: { ...repoAgainst, compare: undefined }, failed: true, actions: { ...actions, retry: noop } }),
  uncompared: base(index({ upstream: null }), "", { local: true, against: against({ fixed: true, target: "release/2026-12-long-running-integration-branch", locals: [], remotes: [], branchesKnown: false, compare: undefined, error: "Couldn't compare the branches", onRetry: noop }) }),
  read: base(index({ branch: null }), "", { local: true, busy: READ_ONLY }),
};

export default [
  ...changesPreviewCases,
  { name: "Committing", props: base(mixed, "Update panel", { busy: "commit", rules: changesRules(mixed, null, "Update panel", true) }) },
  { name: "Generating", props: base(mixed, "", { busy: "generate", rules: changesRules(mixed, null, "", true) }) },
  { name: "Hunk fold loading", props: base(mixed, "", { folds: { "u:src/renderer/src/surfaces/RightPanel.tsx": "loading" } }) },
  { name: "No hunks to stage", props: base(mixed, "", { folds: { "u:src/renderer/src/surfaces/RightPanel.tsx": { hunks: [] } } }) },
  { name: "loading", props: base(null) },
  { name: "empty", props: base(index()) },
  { name: "unstaged only", props: base(unstaged) },
  {
    name: "two files of one name: each says the end of the folder that parts them",
    props: base(index({ files: [f("src/main/index.ts"), f("src/renderer/index.ts"), f("src/renderer/src/lib/rightPanel.ts", { additions: 4, deletions: 0 })] })),
  },
  {
    name: "staged and unstaged, a hunk fold open, one selected",
    props: base(mixed, "Fold Branch into Changes", {
      selectedPath: "src/renderer/src/lib/rightPanel.ts",
      folds: {
        "u:src/renderer/src/surfaces/RightPanel.tsx": {
          hunks: [
            { from: 12, to: 14, additions: 2, deletions: 4, pos: 0 },
            { from: 198, to: 212, additions: 2, deletions: 5, pos: 0 },
          ],
        },
      },
    }),
  },
  {
    name: "ahead and behind, with a pull request",
    props: base(index({ ahead: 2, behind: 1 }), "", {
      pr: { number: 42, title: "A5", url: "https://github.com/o/r/pull/42", state: "open" },
      rules: { ...changesRules(index({ ahead: 2, behind: 1 }), null, "", false), canViewPr: true },
    }),
  },
  { name: "ready for a pull request", props: base(index({ aheadOfDefault: 3 })) },
  { name: "not published", props: base(index({ upstream: null })) },
  { name: "with the Against group", props: base(unstaged, "", { against: against() }) },
  { name: "against: the commits fold open", props: base(index(), "", { against: against({ commitsOpen: true }) }) },
  { name: "nothing here, against master", props: base(index(), "", { against: against() }) },
  {
    name: "against: no file differs, commits do",
    props: base(index(), "", { against: against({ compare: { target: "master", mergeBase: "base", ahead: 1, behind: 2, ours: [], theirs: [], files: [] } }) }),
  },
  { name: "against: no target to compare", props: base(index(), "", { against: against({ target: null, compare: null, locals: [], remotes: [] }) }) },
  { name: "against: the picked branch is gone", props: base(index(), "", { against: against({ target: "old-feature", compare: undefined, error: "unknown branch: old-feature" }) }) },
  { name: "against: conflicts", props: base(index(), "", { against: against({ conflicts: ["src/renderer/src/lib/rightPanel.ts", "docs/LAYOUT.md"] }) }) },
  { name: "error", props: base(unstaged, "", { error: "fatal: Unable to create '.git/index.lock': File exists." }) },
];
