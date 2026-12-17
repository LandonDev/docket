# Chats outside every workspace stay there

- A thread with neither a project nor a workspace is the home's, whatever
  its cwd, on the Mac or the box: the renderer places it by its ids
  (`workspacePathOfSession` answers "~"; only a path-only row from before ids
  whose cwd is a workspace's folder still sits in that workspace).
- `session.create { workspaceId: null }` creates a thread outside every
  workspace and the host never fills it from the cwd; an omitted
  `workspaceId` (an older or path-only caller) still takes the workspace
  whose folder is the cwd. A workspace made later claims no existing thread.
  The renderer's `ensureCreated` always sends the draft's own workspace,
  null for a home draft (lib/tcserver/commands.ts).
- A home draft runs at "~": `sessionFromDraft` puts a home record saved with
  a folder back at the home, and `newBootSeed` seeds the home when the
  window's last folder is no workspace the catalog knows. Showing a home
  thread moves the window to the home (`project.followSession`, from tab
  activation and opening a thread), so New chat never drafts in the
  window's last folder. The draft host picker moves a home draft to another
  host's home. The phone always names a workspace when it creates a thread.
- The outward MCP's `start_session` with no `repo` makes one the same way
  (`workspaceId: null`, the home's thread defaults); a key below Full access
  runs it in `~/.temp-code/chats`, not at "~" (docs/remote-mcp.md).

## One Docket chat bar

In [One Docket](one-docket.md#workspace-routes), **Chats** opens the
activity column. Global Chats comes first. Work Chats follows when Work
is on. At 760 px and below, **Activity** opens the same lists over the
pane. The classic sidebar stays out of the window. Opening the drawer
leaves the saved desktop fold alone.

`identity/index.ts` uses `threadWorkspace` for both lists and badges.
A loose thread with neither ID goes to `chats` or `workChats` by scope.
A thread with a project ID waits for its workspace row. A workspace chat
without a code project stays with its workspace.

**New thread in** lists the current workspace first. For a job, that
opens a draft without choosing a repo. The job’s code projects follow.
Linked copies share one entry. A repo without a code project offers a
loose draft there. Chats and Work Chats each open a draft in their own
home. `features/footer/ScopeMenu.tsx` sets `~` or `WORK_CHATS` before it
calls the start handler. A check marks the current choice.

The footer shows open chat titles. Left and Right cycle through them,
including titles out of view. Home and End reach the first and last.
Delete or Backspace hides a tab when another remains. If you close the
active tab, the next takes its place, or the previous one at the end.
A failed switch keeps the tab.

`features/footer/chats.ts` keeps closed host and thread IDs in session
storage. Reopening a thread restores its tab. Drafts, attachments and
history stay with the underlying pane and thread. **All chats** opens
search. Use ⇧⌘J on Mac or Ctrl+Shift+J on Windows and Linux. The
unshifted shortcut stays with Terminal. Search starts in the current
scope. **All** searches the available history across scopes.
