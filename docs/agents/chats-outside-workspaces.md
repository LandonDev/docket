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
  host's home.
- On the phone, Chats and Work Chats are strip scopes of their own
  (`StripScope.Kind.chats(work:)`, keys `chats` and `work-chats`): their
  threads open in a shell with the strip, and New Thread there keeps one
  draft each. Its first send names `workspaceId: null` (`ThreadDraft.outside`),
  on the first computer that can take it, or the one he picks (`ChatSeat`).
  Chats stands on Home before its first chat.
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

New thread at the head of the side column opens a draft in the tab in
front: in Chats or Work Chats, in that home; in a job, with no repo, and
the draft's own row picks another place
([one-docket.md](one-docket.md#where-a-new-thread-files)).

**All chats** finds any chat by title: ⇧⌘J on Mac or Ctrl+Shift+J on
Windows and Linux, or Pages → All chats on a thread's route
(features/footer/AllChats.tsx). The unshifted shortcut stays with
Terminal. It starts in the current scope. **All** searches the available
history across scopes. The status line has no chat tabs: the side column
lists the threads.
