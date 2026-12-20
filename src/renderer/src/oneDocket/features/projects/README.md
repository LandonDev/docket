# Workspace projects in the window

A workspace groups its threads into projects, with or without a repo. The job's home keeps the list
(docs/agents/work-projects.md "Workspace projects on the job home"). This folder is the window's side of it,
One Docket's alone. The account for a reader is docs/agents/one-docket.md "A workspace read by project".

| File | What it holds |
| --- | --- |
| `store.ts` | Each job's saved list as the home answered it, kept across launches; the two calls of his press, propose and apply. |
| `filing.ts` | Which project a thread is of (`filer`, over `projectOfRow`), where a project stands (`bandOf`), its home repo's group (`homeRepo`), where its new thread starts (`startOf`), whether a list is applied. |
| `begin.ts` | A new thread in a project: its row in the home repo, the repo's own draft, or its LifeOS mirror, made first when it has none. |
| `side.ts` | The order and folds of a tab's project sections, in this window's storage. |
| `Review.tsx` | The sheet as its doors open it: what is saved, and whether this window may apply. |
| `ReviewProjects.tsx`, `ReviewSheet.tsx`, `ReviewDialogs.tsx`, `reviewRules.ts` | The staged review: his edits, the preview after each, Apply; the sheet; one dialog an edit; the pure rules. |

The side column reads `filing.ts` through `scope` (features/sidebar/scope.ts), and starts a thread in an empty
project's section through `begin.ts`. Nothing here is imported by Classic. Only a control in his own window sends apply.
