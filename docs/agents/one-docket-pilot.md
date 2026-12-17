# Unify pilot on Mac and box

This describes the 1.0.524 pilot. The [current app](one-docket.md) always opens the classic layout.

Keep One Docket off by default. In a test profile, use Settings → General → Window → One Docket. The same switch restores the previous layout. See [the frame](one-docket.md) and [linked tasks](workspace-links.md#one-docket-task-handoffs).

## Regression checks

Run these checks from the 1.0.524 checkout with its dependencies installed. The current renderer test checks native activity with the pilot layout providers removed.

```sh
NODE_ENV=test bunx vitest run src/main/server/work/hosts.test.ts src/renderer/src/oneDocket/pilot.dom.test.tsx
```

The Unify case in `hosts.test.ts` uses two temporary databases and a new Git repo. It sets one link through the owner action. A Work master directs the start.

The test drops the start answer after acceptance. A second call with the same operation ID finds the running child. The Mac reports the result, loses the acknowledgement and retries from disk after both hosts restart. The test checks the source sequence, master, brief count, project owner, original grant and Outbox. The test driver supplies the reply. The test puts the returned text into an in-memory LifeOS draft. The fixture keeps that draft across the host restarts and records every write. Neither host needs a real account.

The renderer test loads both providers through the frame’s feature loader. The job and repo share a name. The child has only a project ID, so its workspace comes from the project on the Mac. The test checks the join, then turns Work off and resolves the repo again.

## Two-machine check on 2026-12-16

Both checkouts ran `eafc2b364`. A private SSH socket carried the test calls between the Linux box and macOS. Each ran its own session registry, SQLite store and cross-host handlers. The Mac ran the renderer components in headless Chrome with an isolated profile. The fixture supplied the model, LifeOS, transport and window callbacks. It opened no installed app and used no live account.

- General enabled the frame. Tasks opened the sheet for `form`. The fixture supplied one open link and a newer closed link. The task view queried `workLinks:byEntity`, chose the open link and opened box master `nhfk4o-PZbUS` in job `TqbBouYIqJJK`. No child started on open. The harness then called the master’s linked start for operation `unify-1`.
- The start returned pending after the lost answer. The next read found Mac child `9iuIYHoucaHV` in project `E52yAYFL7dWM`, workspace `6NwJ-cEciqIV`. The harness counted one master button in Overview. Space previewed the master. The board row opened the same child through the thread callback.
- Both hosts reopened their databases. Two deliveries of source sequence 6 produced one report to the master. The Mac had one child and one brief. Both copies still named grant `d521aa08-e43d-4ed6-a5e1-650be0b0ca7e`.
- The harness put the reply into LifeOS fixture draft `ob_1`. Outbox kept it held with no send grant or LifeOS write. Separately, the harness saved the result in the renderer’s project draft store and read “Fixed the Unify form.” after reload. These checks cover draft storage and the hold. The fixture supplied the step that turns a reply into a draft.
- A Work-only profile opened Agenda through Pages without a chat or repo. With Work off, Changes showed a real one-line edit to `form.txt` on `main` and passed that file to the diff action. Neither view created a session. At 1440, 864, 390 and 320 px the window and header had no horizontal overflow. Turning One Docket off persisted through reload and left both providers unloaded.

The two-machine check used a temporary harness. The committed tests run in process. They do not test production pairing, provider execution, delivery to an external mailbox or a packaged app restart.
