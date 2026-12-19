# Adding a repo to a project

Mount `useWorkspaceLinks(input)` once in the One Docket layout, above the tabs and Pages. Pass the identity module’s `GroupInput`, including the wire IDs for local and web connections. Use `model.identity.tabs` for the tab row. If another consumer builds its own identity, pass `model.links` as its links.

- In the Pages directory, render `<CodeSection model={model} onAdded={onAdded} jobKey={job.key} />` beside the other sections. After confirmation, Remove clears each saved link for that repo in this project. If it stops partway, press Remove again to retry the remaining links. Other projects keep their links.
- For a code tab, use `<AddToJobItem model={model} onAdded={onAdded} codeKey={code.key} {...menuProps} />` in place of its `RowsMenu`. It accepts the same props, appends Add to a project… and handles that choice. The dialog stays mounted when the menu closes.
- In `onAdded(jobKey, codeKey)`, close Pages if open and select the code inside the job. Resolve both keys against the next identity snapshot. The old code tab may already have closed.

Both entry points use the same link. The hook reads each job home once on connection and accepts whole-list pushes. A job can add several checked repos with one press. The window selects the first one. Each successful Add offers Undo for that grant alone. The job’s home holds its links.

The layout keeps the last confirmed links for each home in memory and in local storage by wire ID. When the home is out of reach, those links keep repos in the project. Retry asks for the home again. Add and Remove wait for a fresh answer. An empty answer clears the saved links.

A project's Add code dialog also offers New code folder… when `model.pickFolder` is set and this window may call `workspace.create`. The layout sets it from the shell's folder chooser (`rail.onPickFolder`), the one New workspace uses, so Docket picks the computer. A folder Docket already knows is ticked. Any other goes through `NewWorkspaceDialog` first, then arrives ticked. Nothing is linked until he presses Add: the link is still `model.add`. If that link is refused, the folder stays a workspace of its own and the dialog says so. New workspace's Code folder kind lists the ready projects. With one chosen it opens that project's Add code dialog on the folder chooser (`choosing`). At /ui the folder browser (`RemoteFolderDialog`) opens inside Add code, so the ticks stay. The new row is a bone until Docket lists it. The Project select needs `workspace.create` too.

While `model.state(job)` differs from `"ready"`, use the identity built from saved links for display only. Never offer to start a thread in the repo or perform any other action on the strength of saved membership alone.

A reachable computer with Work off yields to the live home. Once the registry has loaded, the window forgets links for computers it no longer lists.

For an isolated preview, run the following from the checkout root.

```sh
bun run ui:preview src/renderer/src/oneDocket/features/combine/Combine.preview.tsx#CombinePreview --fresh --width 1440 --shot --shot-widths 1440,864,390
```
