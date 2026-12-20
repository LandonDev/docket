# Work: projects

The project screens of a linked Work workspace, the mirrors that hold a project's threads, a Work project's settings, and what the host does for a project (plan `plan-3OjTu0_U7Ed6`, milestones 1 and 6). The store is LifeOS's (its `docs/BRIEF.md`, and `.temp-code/plans/landed/P2.md` for every function); the screens are work-kit's (`work-kit/src/projects/README.md`, `landed/P4.md`). This file is TempCode's side.

## The existing project rows

| | Where it lives | What it holds |
|---|---|---|
| A LifeOS project | LifeOS (`projects`) | the name, the state (Backlog, Active, Paused, Done, Dropped), the description document, its tasks, documents, sheets, linked items, comments and history |
| Its mirror | this host (`projects.lifeos_project_id`) | the TempCode threads about it, the rules those threads open with, their account pins |
| A code project | this host | a checkout, a branch, build and review settings |

A task is a LifeOS task. In a project it has a parent, a place among its siblings and a key (`PUR-41`), set once. The UI says "task"; a chip that names one by key is a "card".

## Workspace projects on the job home

The job home groups existing rows without changing their names, IDs, folders
or threads. A workspace project may have one home repo or none. Projects can
share a repo and branch. A group never grants access to a repo.

The wire lives in `src/shared/contract-work-projects.ts`. The request and
reply types, edits and `projectOfRow` live in `src/shared/work/workspaceProjects.ts`.
The host files below live in `src/main/server/work/projects/`.

- Call `work.projects.list` with the Work workspace ID. A stand-in asks the
  home through `work.standIn.ensure`. The home counts root threads including
  archived ones. Use the returned host ID when matching its local rows.
  `projectOfRow` also matches other copies by code link ID or LifeOS ID.
- `work.projects.propose` reads the linked repo rows, their last root activity
  and the sector’s LifeOS list. The default window spans 60 days. Pass
  `days: 120` for the longer review. A sole live row takes its repo’s name.
  Only an unambiguous name joins an active LifeOS project to a row or repo.
  A matching archived release suggests Done. Earlier holds idle and archived
  code rows and finished mirrors. Apply keeps their membership for search.
- Preview any edits in order. Send the same input and the returned revision
  to `work.projects.apply`. The host checks the membership and the list of
  LifeOS projects to create again. A stale sheet needs a new review.
  Replaying an accepted revision returns the current list. When
  `lifeosUnavailable` is true, show the partial list and disable Apply.
  Show “Still being made” when `pending.length` is positive. To stop setup,
  send the archive edit with `archived: true` and the proposal’s `savedRevision`.
  Archiving cancels retries. It keeps any row the other side already created.
- `work.projects.edit` takes the saved list revision and one edit. Rename,
  merge, moveOut, setHome, archive and rules change the grouping here.
  A change that needs a new LifeOS project goes through preview and Apply.
  A merge keeps all member IDs. The target keeps its own settings.
  To undo it, send `moveOut` with one member that has `undo`. The host
  restores its whole source group, including settings and LifeOS identity.
  A split without history can still supply `name` and companions in `with`.
- `work.projects.create` takes a fresh request UUID for each press. Keep it
  for retries. Omit repo for a project without code. Local uses the checkout’s
  current branch. Worktree takes a branch and optional base ref.
- The desktop calls the two reads with approve. Apply, edit and create require
  admin. All five check `mustBePerson`. The host exposes no new model tool.

The window's side is One Docket's alone: the side column by project, the
footer's New thread in and the Review projects sheet
([one-docket.md](one-docket.md#a-workspace-read-by-project)). Classic
and the phone read none of it. The sheet calls propose and apply; nothing
in the window calls `work.projects.edit` or `work.projects.create` yet.

`catalog.ts` stores `workspace_projects` and `workspace_project_members`.
A code member uses its project link ID. A local row awaiting a link uses its
host and row ID. A Work member uses its LifeOS ID, even before its first thread.
The home repo uses the workspace link ID. A project's ship steps are `BatchStepSpec[]`,
written by his press alone through `work.projects.setSteps` and run by the batch engine
([master-threads.md](master-threads.md), "Ship steps on the project"). The wire limits rule input to 8,192 characters. `proposal.ts` drops repeated workspace lines and checks the
2,048-byte limit in UTF-8. `filing.ts` checks membership and the current link
before supplying rules for a new thread. A code start asks for remote
rules only when local links identify one remote job. It never lists job
homes to send a message. A stand-in mirror uses its own home and LifeOS ID.
The host waits at most 400 ms, then sends silently without remote project
rules. The first-message stamp keeps any rules it received in time.
Stand-ins keep no list offline. The list view reports an unavailable home. Folding a copy
leaves its groups in that computer’s database. The previous-settings view
does not offer these groups. Only the current home supplies the list.

`service.ts` saves the accepted review and pending writes before making
outside calls. `host.ts` uses the job’s LifeOS add-on and the journal key of
`add_project`. It tries LifeOS first and creates the code row even when
LifeOS cannot answer. The registry stores the LifeOS ID on that new row.
A retry can find the row by its reserved link ID. While Work runs, the host
checks pending writes at startup, when keys change and once a minute.
The host waits up to three seconds per list, add or checkout. An unfinished
checkout keeps its reserved link. Archive and merge remove the old write,
keeping the receipt so an old create press cannot bring the project back.
Tests cover this in `workspaceProjects.test.ts` and `../home/standIn.test.ts`.

## The Projects view

`src/renderer/src/work/projects/`, registered by `view.ts` (`WORK_VIEWS.projects`, between Tasks and Agenda, no trailing fact) as the lazy chunk `work-projects-view`. `ProjectsView.tsx` mounts `Projects` from `work-kit/projects` under three providers:

- **The client**: `createLifeosProjectsClient({ convex })` on the workspace's own LifeOS session (`lifeos.client`, a JWT narrowed to its sector), made once a session. Every read and write of a project, a task, a comment or a link is the screen's own, straight to LifeOS; the host is asked only for what is listed under "The host's side".
- **The kit** (`kit.tsx`, `projectsKitFor(env, workspaceId)`, one a workspace for the window's life): TempCode's face, hint, toast and key caps; `Document`, `openItem`, `Bar`, `verbs`, `threads`, `taskMark`, `menuLead`, `addItems`, `projectMenu` (Share…, Project settings…). The thread slots (work-kit's `src/projects/README.md` "The thread slots") are filled from what the window holds (docs/agents/work-tracker.md "The slots"): `taskMark` draws every open link's thread on a task, `log` the project's threads with their outcome, `files` what they made or changed (each thread's record), `threadFacts` each project's lead thread for the list's Threads column. What changes under the kit (the view's props, its dialogs) is read through `hostOf(workspaceId)` at a press, set by the view after each commit, so the kit never changes identity and nothing reads the view while the screens render.
- **The place** (`place.ts`): the kit has no router. `usePlace(workspaceId)` and `setPlace` keep where the screens stand (list or board, a project, its tab and layout, a task's peek or page, Display) one a workspace, in the window's storage (`work.projects.place.v1`), so the Projects row lands where he left. A stored value is read back part by part (`parsePlace`): one that is no place, and a half-typed New project, come back as the list, and a peek, a way back or a Display that is not what the screens read is left out, so a bad value cannot break the view on every visit.

**The screens** (work-kit's account is its `src/projects/README.md` "The screens"; the look is docs/DESIGN.md "Project screens"). The list is the tracker's rows for the job, drawn with work-kit's row parts (`ProjectFactsTable`, `ProjectFactsHeader`, `ProjectFactsRow`, `ProjectFactsFold`, `ProjectFactsBones`, which need no client, so the tracker across jobs, docs/agents/work-tracker.md, draws the same rows): Project, Next, Waiting on, Threads, Done ("2 of 7"), Target, by target date, paused and backlog under one quiet line, Done and Dropped under Show finished; the facts come from LifeOS's `projects:facts {sector}` on the workspace's session (a LifeOS without it draws the rows from the counts). A project's page is one reading column: name, facts line (job by its workspace's name, `jobName`; state; target), brief, Plan with the tree, Files, Log. New project is a dialog (Name, State, Target). The board is Board in the ⋯; New task from a card's menu opens the project in List with its field focused, and a press in that menu never reaches the card (work-kit v94). On a Plan grouped by State or Priority, a row's Add sub-task opens the add line under it in the plain tree, and the grouping comes back when it closes (v95). Tab in an add line nests only under a task the tab shows, else the line stays with its words; a focused board card opens its menu on the menu key and ⇧F10 (v96). A tab that would hide the task an open add line stands under draws it as quiet context, so the line keeps its place and words (v98); All opens the path above it whatever is folded, without changing his folds (v99). A project's target is LifeOS's `projects.targetDate`, also set in its settings sheet. While the view's chunk or its session is on its way, Projects draws bones in the shape it will land in (`projects/bones.tsx`, `WorkViewDef.bones`): the list's rows, or, where the workspace's kept place is a project or a task, that page's title, facts line and rows; never the generic rows the other views start as. They are Skullet's (docs/agents/loading-bones.md), measured from sample screens written out in the kit's type (`SAMPLE_PROJECT_ROWS`, `SAMPLE_PROJECT_PAGE`, `SAMPLE_TASK_PAGE`), since the kit's own pieces are in the chunk still on its way; the screens come in over them (`Arrive`). A description with no lead, and a document opened in place, are each a `Region` of their own read.

Target uses the bordered calendar field in New project and Project settings; the calendar opens over the dialog or sheet on the popover layer (work-kit v124, DESIGN.md "Layers"), its day focused, arrows move, Enter picks, Escape closes it alone and focus goes back to the field. A task's Due date… opens its calendar with Time under it (the host's `TimeField` through `ProjectsKit.TimeField`, work/projects/kit.tsx): a day picked answers and closes, a time changed while a day is set answers and stays open. On the project page, it has the same 24px press as State. New project has the form dialog’s hairline and secondary Cancel. At narrow widths the list’s facts form a comma sentence and name the done count.

On a narrow list, the rows label Next and Waiting on separately. Waiting on describes the project's longest wait.

**The header.** The kit hands its page bar to the host (`ProjectsKit.Bar`). `bar.tsx` draws it in the view's own 40px header through two slots the frame mounts: `Title` (a new seam of `WorkViewModule`, in place of the view's name: "Projects", or the way back from inside a project) and `Head` (the screen's controls: New project, New thread, New task, and the ⋯ with Board, Share…, Project settings… and Delete). Portals, so the controls keep the screens' providers. The verbs are quiet 28px buttons (`verbs: { primary: "ghost", size: "sm" }`), as every Work view's header holds. The way back is TempCode's own, one shape on every screen, drawn from what the kit says Back does (`Bar`'s `back` and `here`; the kit's own `crumb` is not drawn): a 24px ghost arrow, then the name of where it goes ("Projects", or the project a task or document was opened from). The list has none, and New project, a dialog over the list, none either. The app takes ⌘B for the sidebar before the screens hear a key, so the kit's tips name no chord the app owns (`hintKeys`): List and Board switch by the header's control.

Plan’s tabs, the project state press and document links have 24px targets. Task and document rows show keyboard focus. Sub-tasks gives the completed count out of the total in view. If the Projects list fails to load, it gives the host’s reason and Retry.

**The scale.** `projects.css`, loaded with the chunk, sets work-kit's `--pk-*` measures to TempCode's: 32px rows of 13px words, the 18/26 title, radii 8, 6, 12 and 16, a card that is `background` on a `card` lane with a hairline and no shadow. The peek is measured on the view's pane (`.tc-projects` is a container): 44% of it. The work makes room only on a pane of 1280px or more, and under that the peek lies over the work, takes the focus and the work under it is inert (a press there shuts the peek, Enter on the peek opens the task, and the page's own keys wait until it shuts; the bar's New task and Rename, which TempCode's `Bar` portals into the view's header outside the inert frame, shut it first so their field takes the focus): the kit's one rule, measured on the pane (`PEEK_ROOM_FROM`, `data-beside`), so the room and the focus never disagree. It asks nowhere which theme is on: the three hues are index.css's `--stage-doing`, `--stage-waiting`, `--stage-done` (`muted-foreground`, `waiting` and `success`, each with a value a theme), and the meter's dotted rest is `--chart-neutral-stale`. `--waiting` is a new status colour beside `--warning`. All are in `lib/tokenContrast.test.ts`. Work in hand takes no hue (`--stage-doing` is `muted-foreground`), as a working thread takes none: amber stays the sign that he is needed.

**Threads.** A project's threads live in its mirror. New thread on a project's bar and Start a thread in a task's menu call `work.project.open` (the mirror is made at this first ask) and then the view's `startThread(chip, { cwd, projectId })` with the project (`kind: 'project'`) or the task (`kind: 'task'`, the same chip the Tasks view sends, so the host links the thread and Done names it). A refusal (a finished project, LifeOS out of reach) is a toast and nothing opens. A task a thread works on shows that thread's mark in its row (the kit's `taskMark`: `workLinks:byEntity`, the newest open link, when this window holds the thread; M7 draws every open link's); a press opens the thread. Start thread is also on the row in hand. "Open a code thread…" leads a task's menu (`menuLead`), with the Tasks view's own dialog.

**Files.** The Files section of a project's page (once Documents) lists its LifeOS documents and sheets, its notes, links and files, and its linked items. TempCode adds four rows before the kit's Add link (`addRows`):

| Row | What it does |
|---|---|
| New document | `work.docs.create {sector, projectId, title}` (the host refuses a project that is not one of that sector), then the document opens in place |
| New sheet | LifeOS `sheets:create {projectId, title}` on the view's session; it shows in Files as the live read lands |
| Link a document or sheet… | `LinkPicker` over the workspace's catalog (`work.docs.find`): LifeOS's documents and sheets this project does not hold |
| Link a file or item… | the same picker over everything else the workspace lists (a file in its folder, a Google or Microsoft item); never an item only a thread can name |

A pick writes `work.projects.link`; a refusal stays in the picker as its one line. A press on a listed thing (`openItemIn`): a LifeOS document opens here in the shared editor, with the way back and the project's name in the header; a sheet, a legacy note and any other source start a thread in the project's mirror with the item as its chip; a link and a file open in the browser.

**The description** is a LifeOS document (`projects.docId`), mounted by `Description.tsx` in the shared editor through the document canvas's `useOpened` and `useDocument` (work/docs/DocumentCanvas.tsx), with no title of its own. While the Work service cannot be reached it is the stored lead, read-only, with the reason and Retry.

**Settings from the page.** A project's menu holds Project settings… (`kit.projectMenu`): the mirror is made at the ask if the project has none (`work.project.open {forSettings: true}`, which answers a finished project's mirror too, since the sheet is where he reopens it; a refusal is a toast) and the Work project's sheet opens on it (`ProjectSettingsDialog`, mounted by the frame beside the view's body, `Kept`, so a session that drops while it is open keeps the name he typed; the sheet says the session's line itself).

**Sharing.** A project is shown to one named person outside with a guest link ([work-guests.md](work-guests.md) "A project's link"): Share… in the project's ⋯ (a `projectMenu` row; the view opens the lazy `ShareSheet` on the LifeOS project) and the Sharing row of its settings sheet open the same sheet, which lists its links and makes one; an agent asks with `guest_link {projectId}`, held. The link is view only. While it lives, LifeOS reads the project and every document and sheet it shows as shared, so an agent's document write there is a suggestion, and a thread may neither link a document or sheet into the project (`link.ts`) nor make a document in it (LifeOS's `add_doc` reaches the Work service's `/internal/doc/create`, which refuses a shared project): either would put its text before the guest with nobody's press.

**From elsewhere.** A column card's menu has Open project, and a sent `project` chip and `card` chip open the view too: `openWorkView({ workspaceId, view: "projects", project | task })`. The view takes the target once, stands on it and clears it. A card chip names the task alone, so the view asks LifeOS which project holds it (`tasks:get`) and the task page's Back goes there.

**The column's cards** are every project still under way, oldest first: the order the screens keep inside a state (`projectOrder` from `work-kit/projects/order`), with no grouping by state, so a card does not move when its state does, set in `columnProjects` (work/shell/WorkColumn.tsx) inside the Work shell's chunk.

## Mirrors, settings, the gate

These landed first and are told in [work.md](work.md): "Mirrors follow LifeOS" (`work/projects/mirrors.ts`: a mirror is made from LifeOS's own row, renamed with it, archived when the project is over and none of its threads works, brought back on reopen), "A Work project's settings" (`work/shell/ProjectSettings.tsx`) and the server's refusal of code settings for a Work project (`workProjectGate.ts`).

## The phone

A project's LifeOS document or sheet opens in the hosted editor from LifeKitUI's project page (M5b:
`WorkLifeHost.offers(document:)`, `open(document:)` through `work.guests.ticket`); a note stays a plain row, and
the board stays on the computer.

## The host's side

`src/main/server/work/projects/` and `src/shared/contract-work-projects.ts`. `projects` is a pillar of the frame (`PILLAR_IDS`, milestone 51 in "not built" words).

- **`work.projects.link {workspaceId, lifeosProjectId, source, title}`** (operate) links a thing to a project: the host write for a file link (`link.ts`). A LifeOS document or sheet joins the project by its own `projectId` (`docs:setProject`, `sheets:setProject`); a file on a host, a Google or Microsoft item or a Frame.io file becomes a linked item (`projectItems:add`). The write is the owner's, so the host makes the checks a fenced key would get from LifeOS: the project is one of the workspace's sector (a finished one still takes a document), a document is one of that sector too (linking moves it into the project's), and a remote key names only a file it could have named itself (`ctx.reaches`, beside the listener's own fence of the `CanvasSource`). Another LifeOS row, a browser window and an item a thread made are refused in words. Answers `ProjectLinked`. A thread's own call is sent to its tool.
- **`project_link_item {project, item | source, title?}`**, the pillar's one tool: the same link for a thread, from one of its own pane's canvas items (a subagent's are its root's) or a named source, inside the thread's sector. A Work Chat links nothing. It records a Result (`projects.link`).
- **Everything else an agent does to a project goes through LifeOS's own tools** (`get_project`, `add_tasks`, `move_tasks`, `add_comment`, `list_changes`, `link_project_item` for a web address; `landed/P3.md`), which a Work thread reaches through its sector key. The pillar's preamble says so: read a project before working in it, name a task by its key, move it to Doing when you start, comment when you stop.
- **`@`**: a project is found by name through LifeOS's kinds (`lifeos/mentions.ts`); a project's card by its key, here (`mentions.ts`, `cardMention`): `@PUR-41` in any case, read with `tasks:byKeys`, kept only inside the reach's sectors. A task in no project is not a card: it is found by its words in the Tasks group, so no task is offered twice.

## Tests

- Host: `work/projects/projects.test.ts` (the link's every check, the method, the tool, the card mention), `mirrors.test.ts`, `work/core.test.ts` (`work.project.open`), `workProjectGate.test.ts`.
- Renderer: `work/projects/ProjectsView.dom.test.tsx` (the header's slots, the tracker's rows and their folds, the place, the New project dialog and its Cancel, Share… in the ⋯, Open project, threads and the mark, Files' rows and items, sent chips); `work/projects/kitSlots.dom.test.tsx` (the four thread slots) on work-kit's fake client; `projects.test.ts` (the place's storage and what it keeps of a stored value, what a picker offers); `work/shell/ProjectSettings.dom.test.tsx`; `work/shell/shell.test.ts` (the cards' order, the rows).
- Look: `bun run ui:preview src/renderer/src/work/projects/ProjectsView.preview.tsx#ProjectsPreview --width 1460` (the list with and without its Threads column, under 760px, its bones, the board, a project with and without its thread slots filled, its task board, the peek, a task's page, New project, on work-kit's fixtures; a static shot draws neither the bones, which wait 150ms, nor the dialog) and `work/shell/ProjectSettings.preview.tsx#WorkProjectSheetPreview`.
