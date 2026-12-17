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

In the [One Docket preview](one-docket.md), open Chats for two lists.
Chats uses the home folder. Work Chats opens its own home when Work is
on. Neither has a project or workspace ID. Activity opens the lists in a
drawer on narrow windows.

The footer lists the current project first. Choose it to open a draft
without a repo, or choose a code project below it. A repo with no code
project offers a loose draft. The shell picks the copy and keeps any
unsent draft. Linked copies share one entry. Chats and Work Chats follow.
Each opens its own draft. A check marks the current destination. When
the pane has no toast anchor, the strip keeps notices above its controls.
While the phone drawer covers the pane, notices sit at the bottom of
the drawer. Closing it restores the previous position.

The bar shows titles from the open panes across the workspace. Hover or focus a
title for the full name, model and run details. Left and Right
cycle through open chats, including those that do not fit. Home and End go
to the first and last. Delete or Backspace closes a tab when another remains. The next
tab takes its place, or the previous one at the end. A failed switch keeps
the current tab.

Close hides a tab from this bar for the window session. Only the computer
and thread IDs go into session storage. Native panes, drafts, attachments
and thread history stay with their owners. Open a thread again to restore
its tab. All chats opens search, as does the title on a phone. With focus in
the bar, ⌘J (Ctrl+J on Windows and Linux) opens the same picker. Elsewhere
the terminal keeps its shortcut. Search starts in the current scope and
includes child threads. All searches the available history across scopes.
