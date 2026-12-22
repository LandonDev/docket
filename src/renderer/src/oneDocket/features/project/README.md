# Project view

A project has the job’s sector key. Its threads share a header, a theme and a list. The thread rows supply the current step, model and status. At 960 px and wider the header shows that step too. Below 960 px the header keeps the title and controls. The list still shows the step. The transcript still draws its own Work and code cards.

## Starting a thread

The Pages slot registers a workspace policy while One Docket runs. Classic windows leave the policy empty. The picker remembers which project opened the draft, including when two jobs share a repo. New thread resolves the same project from the active tab. A project draft in a repo uses the linked checkout at the job’s home. If the checkout is missing, Docket asks the home to fetch it before it uploads attachments. The composer shows “Getting the repo…” during the fetch. If the home needs a GitHub sign-in, the draft stays open. On first create the sender checks the link again and asks for Work with `fromJob`. A missing home or a stale link stops the create. Chats, job-only drafts and standalone repos keep their own create paths.

The server marks a project thread with `linkFrom.projectSector`. Its Outbox card explains that sends always wait for a press. It keeps the native decision buttons and omits automatic approval and grant offers. The server enforces the press.

## Settings

Pages reads the home claims when opened. Project settings replaces Pages. It names the project, shows a sector name only when it differs, and lists the home when its name is known. The Repos section shows linked repos and any available Add action. On the computer with the second copy, the owner can confirm Fold into the named home. The project keeps its threads and local folder. Previous settings lists this copy’s old add-ons for the local owner to remove. Other windows can only read the report. Release requires a missing or removed claim, permission on the box and a separate confirmation. A claim whose last workspace disappeared stays under Project homes.

Only an owner window on the stand-in’s own computer can ask to remove it. The dialog hides Remove for a folded copy, while a thread, draft, unsaved file or waiting act uses the copy or the Outbox is still loading. The local server checks again. When the home cannot answer, Pages keeps the project and gives Files and Code one Retry action.

## A flipped workspace

One kind of thread is on in every job unless he switched on its limit, "Keep work and code apart", and never in a
withheld job (`oneKind.ts`; the code calls such a job flipped). There New thread goes through `door.ts`: the project of the thread
on screen, or the workspace, with no kind asked. `ProjectSheet.tsx` shows a project's repo and ship steps; only his
press saves steps. `start.ts`'s policy names the project in a thread's head. See
[one-docket.md](../../../../../../docs/agents/one-docket.md), "A8 hand-off: the new shape in view".
