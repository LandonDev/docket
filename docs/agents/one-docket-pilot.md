# One Docket pilot in 1.0.524

This is a record of the old pilot. For the current layout, see
[One Docket](one-docket.md). Use the [proof guide](../../scripts/one-docket-proof/README.md)
for a new run.

## What changed after 1.0.524

| Pilot assumption | Current behavior |
| --- | --- |
| The saved opt-in selects the frame. | The new launch choice ignores the old preference. Packaged builds use the classic app. An eligible preview applies the switch on restart. |
| The frame runs inside the old app. | Each root supplies its own layout to `AppShell`. One Docket never mounts the old sidebar. |
| Visiting a workspace means choosing a computer and a copy. | Tabs use workspace keys. A job and its linked repos share a tab. A thread still has a host and session ID. |
| The pilot’s shared layout describes the current workspaces. | The window builds its list from native rows, sectors and grants. The current layout record syncs order, hidden tabs and page stars. |

The old desktop sees its pilot layout as unsupported on the current box.
It keeps the native workspace and project lists. The compatibility check
in `src/main/server/desktop524.pair.test.ts` needs the release commit.

## Regression checks

Only run the old renderer test in a 1.0.524 checkout with its dependencies
installed.

```sh
NODE_ENV=test bunx vitest run src/main/server/work/hosts.test.ts src/renderer/src/oneDocket/pilot.dom.test.tsx
```

The server test used two temporary databases and a new repo. A Work
master started a child under a link. Dropping the first answer and
repeating the operation found the same child. Replaying the result after
restart delivered one report. The renderer test checked membership
when a child had only a project ID.

## Two-machine check on 2026-12-16

Both checkouts ran `eafc2b364`. A temporary harness connected the Linux
box and a Mac through a private SSH socket. Each ran its own registry,
SQLite store and cross-host handlers. The Mac ran the renderer in headless
Chromium.

The task view chose the open link over a newer closed link. Overview
showed one master. Space opened its preview. The child and brief survived
a restart. The harness replayed the same source sequence twice and the
master received one report. Outbox held the draft without a send grant.
A separate check recovered a saved draft. A Work-only profile opened
Agenda without a repo.

These checks covered the pilot’s fixtures. They left production pairing,
provider execution, external delivery and a packaged restart untested.
