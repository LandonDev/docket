// `cloud read`: the file's holder said OneDrive has it, asked after the write of ours the line names and settled on that
// write's own record (files/uploads.ts), never an answer about older bytes or from before a send now on its way.
export type StateFact = "answer" | "held === writes" | "live session" | "stored token" | "queued" | "read" | "local" | "cloud read";

type Line = readonly [literal: string, fact: StateFact];
const R = "src/renderer/src/work";
const H = "src/main/server/work";
const S = "src/shared/work";

// Read by stateLinesGuard.test.ts. A repeated literal has one entry per use, in source order.
export const STATE_LINES: Readonly<Record<string, readonly Line[]>> = {
  [`${R}/msforms/moveRow.ts`]: [
    // said once the host answered the move: SharePoint read the workbook back by its id in the new folder
    ["`Moved ${view.title} to ${to.name}`", "answer"],
  ],
  [`${R}/agenda/added.ts`]: [
    ["`Sending invites: ${title}`", "queued"],
    ["`Invites sent: ${title}`", "answer"],
    ["`Added ${title}`", "answer"],
  ],
  [`${R}/canvas/KindBar.tsx`]: [
    ["Saved to Downloads", "answer"],
    ["`Saved ${name} to the workspace`", "answer"],
  ],
  [`${R}/clashes/model.ts`]: [
    ["`Moved ${title}`", "answer"],
  ],
  [`${R}/composer/access.ts`]: [
    ["Sending, posting and sharing always wait for your press.", "held === writes"],
  ],
  [`${R}/connections/ConnectionsPage.tsx`]: [["Copied", "local"]],
  [`${R}/connections/model.ts`]: [
    ["Ready", "answer"],
  ],
  // A document offline: his edits are in this window until the host is back (docs/host.ts keeps them, drafts journal them).
  [`${R}/docs/DocumentCanvas.tsx`]: [
    ["`Edits stay here until ${host} is back.`", "local"],
  ],
  [`${R}/files/Home.tsx`]: [
    ["Not saved", "answer"],
  ],
  // ⌘S on a Word file that saves by itself: the host refused or failed the save it asked for.
  [`${R}/files/FileTabView.tsx`]: [
    ["Not saved", "answer"],
  ],
  [`${R}/files/SaveAs.tsx`]: [
    ["Not saved", "answer"],
    ["`Saved a copy of ${got.saved.name} in ${folder.name}`", "answer"],
  ],
  [`${R}/files/acts.ts`]: [
    ["Not saved as Word", "answer"],
    ["Moved", "answer"],
    ["Copied", "answer"],
    // A move or copy between two computers: the workspace's host's answer once each end answered (`carryBetween`).
    ["Moved", "answer"],
    ["Copied", "answer"],
    ["`Saved as Word in ${to.name}`", "answer"],
    ["Deleted", "answer"],
    ["`Saved ${done.entries.length === 1 ? done.entries[0]!.name : `${done.entries.length} files`} to ${to.name}`", "answer"],
    ["`Added ${entry.name} to ${project.name}`", "answer"],
    ["Added 1 file from Drive", "answer"],
    ["`Added ${files.length} files from Drive`", "answer"],
    // The commit's own entry: the name the host saved the file under.
    ["`Uploaded as ${renamed[0]!.as}`", "answer"],
    ["`Uploaded ${renamed.length} under new names`", "answer"],
  ],
  [`${R}/files/Page.tsx`]: [
    // Trash's date column: when each row was deleted, its host's own record (files/trash.ts `deleted_at`).
    ["Deleted", "read"],
  ],
  [`${R}/files/fileSession.ts`]: [
    // A recovered draft's text put on his clipboard here.
    ["Copied", "local"],
  ],
  [`${R}/files/fileText.ts`]: [
    // A save the host refused, or his window's own ask for it failed: its answer, in its words.
    ["`Not saved. ${said[0]!.toUpperCase()}${said.slice(1)}.`", "answer"],
    ["Not saved.", "answer"],
    ["`Not saved to ${host}. ${why[0]!.toUpperCase()}${why.slice(1)}`", "answer"],
    ["`Not saved to ${host}`", "answer"],
    ["`Saved ${whenWords(line.at, now)}${place ? ` in ${place}` : \"\"}`", "answer"],
    ["`Saved in ${place}`", "answer"],
    ["Saved", "answer"],
    ["`Saved to ${host} ${whenWords(back.at, now)}`", "held === writes"],
    // A copy whose edits go nowhere: the host's record of it (files/copyStays.ts), nothing sent.
    ["`Edits stay in this tab, not on ${host}`", "local"],
    ["`Saved, uploading to ${service}…`", "answer"],
    ["`In ${service} ${whenWords(cloud.at, now)}`", "cloud read"],
    ["`Saved to ${computer}. OneDrive uploads it`", "answer"],
  ],
  [`${R}/files/wordSave.ts`]: [
    ["`Saved to ${computer} ${whenWords(word.at, now)}`", "answer"],
    ["`Saved to ${computer} as Word ${whenWords(word.at, now)}`", "answer"],
    ["`Saved beside it as ${got.copy.name}`", "answer"],
  ],
  [`${R}/formats/PreviewFrame.tsx`]: [
    ["`Saved ${made.name} to ${made.where}`", "answer"],
  ],
  [`${R}/msforms/NotAnswered.tsx`]: [["Copied", "local"]],
  // a meeting's Copy link: said once the clipboard took the link
  [`${R}/prep/meeting.tsx`]: [
    ["Copied", "local"],
    ["Copied", "local"],
  ],
  // The QR picture on the clipboard: this window's own clipboard answered.
  [`${R}/msforms/Share.tsx`]: [["Copied", "local"]],
  [`${R}/msforms/MsFormCanvas.tsx`]: [
    ["Copied", "local"],
    ["Copied", "local"],
    ["Copied", "local"],
  ],
  [`${R}/forms/FormCanvas.tsx`]: [
    ["Not saved", "answer"],
    ["Copied", "local"],
    ["Copied", "local"],
    ["Copied", "local"],
  ],
  [`${R}/google/UploadGoogleDialog.tsx`]: [
    ["`Saved to Google ${kind}`", "answer"],
  ],
  // Guest sign-in's dialog: a secret's field says Saved from the host's own read (`secretSet`); Copied is the clipboard's own.
  [`${R}/guests/GuestSignin.tsx`]: [
    ["Saved", "read"],
    ["Copied", "local"],
  ],
  [`${R}/guests/Share.tsx`]: [
    ["Copied", "local"],
    ["Done", "local"],
  ],
  // Meeting pickers: a draft is said saved once LifeOS answered the save; Copied is the clipboard's own.
  // A tell's title: LifeOS's own row (`meet:attention`) says the booking moved or was cancelled; the host adds the verb.
  [`${H}/meet/tells.ts`]: [["`Moved or cancelled: ${t}`", "read"]],
  [`${R}/meet/MakerSheet.tsx`]: [["`Saved ${title} as a draft`", "answer"]],
  [`${R}/meet/PollReport.tsx`]: [
    ["Copied the table", "local"],
    ["`Saved ${name} to Downloads`", "answer"],
  ],
  [`${R}/meet/ShareDialog.tsx`]: [
    ["Copied", "local"],
    ["Copied", "local"],
    ["Done", "local"],
    ["Copied", "local"],
    ["Done", "local"],
    ["Done", "local"],
    ["Copied", "local"],
  ],
  // A move is said done only once LifeOS's calendar change is done (agenda/added.ts tellAdded), as an add is.
  [`${R}/meet/PickDialog.tsx`]: [
    ["`Moved ${title}. Everyone invited and ${removedWords(dropped)} are told.`", "answer"],
    ["`Moved ${title}. Everyone invited is told.`", "answer"],
    ["`Moved ${title}. ${removedAre} told.`", "answer"],
    ["`Moved ${title}`", "answer"],
  ],
  [`${R}/meet/PageMaker.tsx`]: [["`Saved ${title} as a draft`", "answer"]],
  [`${R}/meet/MailsDialog.tsx`]: [["Done", "local"]],
  [`${R}/meet/BookingSheet.tsx`]: [["Done", "local"]],
  // People: where a contact came from is LifeOS's own record on the person (`source`), read with the page.
  [`${R}/people/PeopleView.tsx`]: [["Added from", "read"]],
  [`${R}/guests/ShareSheet.tsx`]: [
    ["Done", "local"],
    ["Done", "local"],
  ],
  // The people dialog: "Done, but…" once the host answered the press and the list did not read again; Done is its close.
  [`${R}/guests/PeopleDialog.tsx`]: [
    ["Done, but the list did not update.", "answer"],
    ["Done", "local"],
  ],
  [`${R}/history/HistoryCanvas.tsx`]: [
    ["Restored", "read"],
    ["Saved", "read"],
    ["`Restored the ${dayTime(from.at)} version`", "read"],
    ["Restored an older version", "read"],
    ["`Restored the ${dayTime(target.at)} version`", "answer"],
  ],
  // The job home returned the live grant and the receipt for this proposal.
  [`${R}/links/ProposalCard.tsx`]: [["Done", "answer"]],
  [`${R}/mail/MailCanvas.tsx`]: [
    ["Sending", "queued"],
  ],
  [`${R}/mail/chat/AddRow.tsx`]: [
    // A task once LifeOS took the write; an event once LifeOS's calendar change is done (agenda/added.ts useOpOutcome).
    ["Added", "answer"],
  ],
  [`${R}/mail/sentState.ts`]: [
    ["Sent", "read"],
    ["`Scheduled for ${scheduleLine(row.sendAt, zone, row.sendZone, now)}`", "queued"],
    ["Sending", "queued"],
  ],
  [`${R}/messages/Composer.tsx`]: [
    ["Copied", "local"],
    ["Sending from the Outbox", "queued"],
  ],
  [`${R}/messages/Conversation.tsx`]: [
    ["Copied", "local"],
  ],
  [`${R}/messages/Message.tsx`]: [
    ["Sending", "queued"],
  ],
  [`${R}/messages/live.ts`]: [
    ["Saved to Downloads", "answer"],
  ],
  [`${R}/money/MoneyView.tsx`]: [
    ["Restored as a suggestion: accept it in the ledger", "answer"],
  ],
  [`${R}/office/AddinRow.tsx`]: [
    ["Connected", "live session"],
    ["Done", "local"],
  ],
  [`${R}/office/live/liveSwitch.ts`]: [
    ["Sending your changes first…", "queued"],
  ],
  [`${R}/outbox/AwayList.tsx`]: [
    ["Done", "local"],
  ],
  [`${R}/outbox/DoneDetail.tsx`]: [
    ["Sent mail cannot be taken back", "read"],
  ],
  [`${R}/outbox/OutboxView.tsx`]: [
    ["Nothing held", "read"],
    ["Done", "local"],
    ["Done", "local"],
  ],
  [`${R}/outbox/SummaryList.tsx`]: [
    ["Done", "answer"],
  ],
  // The press's progress bar while its rows run: the host's own answers, row by row.
  [`${R}/outbox/RequestCard.tsx`]: [["Sending", "answer"]],
  [`${R}/outbox/Ticked.tsx`]: [["Sending", "answer"]],
  [`${R}/outbox/parts.tsx`]: [
    ["Sent", "local"],
  ],
  [`${R}/outbox/waiting.ts`]: [
    ["Scheduled", "read"],
    ["Sending", "queued"],
    ["Scheduled", "answer"],
    ["Sending", "queued"],
    ["Sent", "local"],
    ["Queued in LifeOS", "queued"],
    ["Sent", "answer"],
    ["Scheduled", "answer"],
  ],
  [`${R}/outbox/model.ts`]: [
    ["Queued in LifeOS", "queued"],
  ],
  // The selection bar's Copy, after the clipboard took the words.
  [`${R}/pdf/Column.tsx`]: [
    ["Copied", "local"],
    ["Copied", "local"],
  ],
  // A column's name over the tracker's rows as their bones draw it (Done, beside Next and Waiting on): no state.
  [`${R}/projects/bones.tsx`]: [
    ["Done", "local"],
  ],
  [`${R}/routines/model.ts`]: [
    ["Done", "read"],
  ],
  [`${R}/rules/HouseRules.tsx`]: [
    ["`Added to ${workspace.name}'s rules`", "answer"],
  ],
  [`${R}/rules/RuleDialog.tsx`]: [
    ["Deleted", "answer"],
  ],
  [`${R}/rules/RuleLine.tsx`]: [
    ["Added to", "read"],
  ],
  [`${R}/sheets/ExcelDetails.tsx`]: [
    ["Saved Excel objects are read-only. Macros and data connections stay off.", "read"],
    ["Saved Excel objects are read-only.", "read"],
  ],
  [`${R}/sheets/imported.ts`]: [
    ["Edits stay in this tab's Excel copy until you save back", "local"],
    ["`Saved ${name} to ${where}`", "answer"],
    ["`Saved ${name}`", "answer"],
    ["`Saved ${imported.name}`", "answer"],
  ],
  [`${R}/shell/ProjectSettings.tsx`]: [
    ["Done", "local"],
  ],
  [`${R}/tasks/NewTaskDialog.tsx`]: [
    ["`Added to ${jobNameNow(sector)}`", "answer"],
  ],
  // A closed task's foot: the done time LifeOS's read of the task kept (`tasks:get`), then the sheet's own Done press.
  [`${R}/tasks/TaskSheet.tsx`]: [
    ["`Done ${when}`", "read"],
    ["Done", "local"],
  ],
  // The third Done is the lead's press as its bones draw it, from a sample (docs/agents/loading-bones.md).
  [`${R}/tasks/TasksView.tsx`]: [
    ["Done", "local"],
    ["Done", "read"],
    ["Done", "local"],
  ],
  [`${R}/templates/SaveDialog.tsx`]: [
    ["Saved to Templates", "answer"],
  ],
  [`${R}/templates/TemplatesView.tsx`]: [
    ["Moved to Trash", "answer"],
  ],
  [`${R}/today/TodayView.tsx`]: [
    ["All clear", "read"],
  ],
  [`${H}/agenda/index.ts`]: [
    ["Added ", "answer"],
  ],
  [`${H}/browser/health.ts`]: [
    ["`Signed in as ${who}`", "stored token"],
    ["Signed in", "stored token"],
  ],
  [`${H}/digest/rule.ts`]: [
    ["Sent mail with no answer", "read"],
  ],
  [`${H}/files/jobDrafts.ts`]: [
    // The local draft still differs from the last version confirmed by the home.
    ["`Not saved to ${jobName(ctx.db, home)}`", "local"],
    ["`Not saved to ${jobName(ctx.db, row.home)}. Save again. ${err instanceof Error ? err.message : ''}`", "answer"],
  ],
  [`${H}/files/jobBytes.ts`]: [
    // The job's home answers after saveFile checks the version and replaces the bytes.
    ["Restored", "answer"],
    ["Saved", "answer"],
  ],
  [`${H}/files/tools.ts`]: [
    ["Moved", "answer"],
    ["Copied", "answer"],
    ["Deleted", "answer"],
    // A batch that ran with no card, counted from each act's own answer (`batchOf`).
    ["Moved", "answer"],
    ["Copied", "answer"],
    ["Deleted", "answer"],
    ["Moved", "answer"],
    ["Copied", "answer"],
    ["Moved back", "answer"],
    ["Moved back", "answer"],
    // A move between two computers: each end's own answer (files/carry.ts `carryPut`, `carryTake`).
    ["`Moved: ${moved.map((e) => e.name).join(', ')}.`", "answer"],
    ["`Copied, but the original stayed on ${from}: ${done.kept.map((k) => `${k.name} (${reason(k.text)})`).join('; ')}. Delete it there, or ask the thread again.`", "answer"],
    ["`Copied: ${done.entries.map((e) => e.name).join(', ')}.`", "answer"],
    // A copy out of another computer's place into his own folder, his window's press: the files made here (`copyFromFar`).
    ["`Copied: ${done.entries.map((e) => e.name).join(', ')}.`", "answer"],
    // A folder between two computers: every file's own answer from the destination's end (files/carry.ts `carryFolder`).
    ["Moved", "answer"],
    ["Copied", "answer"],
    ["` Copied, but the original stayed on ${from}: ${out.kept.map((k) => `${k.name} (${reason(k.text)})`).join('; ')}. Delete it there, or ask the thread again.`", "answer"],
    ["`Moved ${name}: ${n} into ${into}.`", "answer"],
    ["`Moved ${name}: ${n} into ${into}.${kept}`", "answer"],
    ["`Copied ${name}: ${n} into ${into}.`", "answer"],
  ],
  [`${H}/frameio/auth.ts`]: [
    ["Signed in to Frame.io. You can close this tab.", "answer"],
  ],
  [`${H}/frameio/health.ts`]: [
    ["`Signed in as ${who}`", "stored token"],
    ["Signed in", "stored token"],
  ],
  [`${H}/msforms/acts.ts`]: [
    // said once SharePoint read the moved workbook back by its id in the new folder (carrier/move.ts)
    ["`Moved ${view.title} to ${view.folder.label ?? view.folder.path}`", "answer"],
  ],
  [`${H}/msforms/health.ts`]: [
    ["`Signed in as ${who}`", "stored token"],
  ],
  [`${H}/frameio/post.ts`]: [
    ["`Added ${p.name} to ${p.ontoName} in Frame.io`", "answer"],
  ],
  [`${H}/frameio/tools.ts`]: [
    ["`Sent: ${summary}.`", "answer"],
    ["Added a comment", "answer"],
  ],
  [`${H}/google/uploads.ts`]: [
    ["`Saved ${title} to Google ${app}`", "answer"],
  ],
  [`${H}/lifeos/health.ts`]: [
    ["Signed in", "live session"],
    ["Syncing", "read"],
    ["Synced", "read"],
  ],
  [`${H}/media/tools.ts`]: [
    ["Added a note", "answer"],
    ["`Added: note ${notes[0].id} at v${v.n} ${momentOf(v, frame, table)}.`", "answer"],
    ["`Added ${notes.length} chapter${notes.length === 1 ? '' : 's'}`", "answer"],
    ["Added", "answer"],
    ["`Added v${v.n} ${v.name}.`", "answer"],
  ],
  [`${H}/messages/health.ts`]: [
    ["Synced", "read"],
  ],
  [`${H}/messages/held.ts`]: [
    ["`Sent to ${got.chat.name} in ${SOURCE_NAME[source]}`", "answer"],
  ],
  [`${H}/messages/tools.ts`]: [
    ["`Saved as a draft in the conversation. Nothing was sent: nothing here can send to ${SOURCE_NAME[source]}. Tell the owner the draft waits there for him to copy into ${SOURCE_NAME[source]}.`", "answer"],
  ],
  [`${H}/office/health.ts`]: [
    ["`Syncing ${count}${tenants.length ? ` for ${listOf(tenants)}` : ''}`", "read"],
    ["`Signed in as ${vm.onedrive.account}, ${libs}`", "read"],
    ["`Signed in as ${vm.onedrive.account}, its libraries are on their way`", "read"],
    ["`Signed in as ${vm.onedrive.account}, no Teams library synced`", "read"],
  ],
  [`${H}/office/held.ts`]: [
    ["Sent", "answer"],
  ],
  // Teams' meeting type on the gateway's wire (createOnlineMeeting), never shown to him
  [`${H}/office/owa/ews.ts`]: [["Scheduled", "answer"]],
  [`${H}/office/live/health.ts`]: [
    ["Signed in", "stored token"],
  ],
  [`${H}/outbox/lifeosHeld.ts`]: [
    ["Queued to send to", "queued"],
    ["`Queued in LifeOS: ${calendarWords(p).summary}`", "queued"],
  ],
  [`${H}/outbox/outbox.ts`]: [
    ["Queued to send", "queued"],
    ["Sent", "answer"],
  ],
  // A run record (.tcrun), written by Docket alone: each thread's state read from the host's own rows, and the
  // finish its forecast gives; no claim about a write of ours.
  [`${H}/resources/runFacts.ts`]: [
    ["Queued", "read"],
    ["Done, not landed", "read"],
    ["`Done ${etaWords(f.finish, f.writtenAt, zone)}`", "read"],
  ],
  [`${H}/routines/engine.ts`]: [
    ["Nothing held", "read"],
  ],
  [`${H}/search/sources/lifeos.ts`]: [
    ["Done", "read"],
  ],
  [`${H}/sheets/host/host.ts`]: [
    ["Deleted rows", "answer"],
    ["Deleted columns", "answer"],
    ["Moved cells", "answer"],
  ],
  [`${H}/sheets/packages.ts`]: [
    ["Restored an earlier version", "answer"],
    ["`Deleted ${op.count === 1 ? 'a row' : `${op.count} rows`}${many}`", "answer"],
    ["`Deleted ${op.count === 1 ? 'a column' : `${op.count} columns`}${many}`", "answer"],
    ["`Moved cells${many}`", "answer"],
    ["`Moved ${op.count === 1 ? 'a row' : `${op.count} rows`}${many}`", "answer"],
    ["`Moved ${op.count === 1 ? 'a column' : `${op.count} columns`}${many}`", "answer"],
    ["`Added ${op.name}${many}`", "answer"],
  ],
  [`${H}/slides/view.ts`]: [
    ["Added", "read"],
    ["Moved or resized", "read"],
  ],
  [`${H}/templates/tools.ts`]: [
    ["`Saved ${saved.name} to Templates${saved.fields.length ? `. It asks for ${fieldList(saved.fields)}` : ''}.`", "answer"],
  ],
  [`${H}/threads/record.ts`]: [
    ["Moved", "answer"],
    ["Copied", "answer"],
  ],
  [`${S}/files.ts`]: [
    ["`Deleted from ${drive ?? place.name} at once; ${names.length === 1 ? 'it' : 'they'} cannot be put back.`", "read"],
  ],
  // What a saved workbook says of itself, read from the file: no claim about a write of ours.
  [`${S}/excelView/analysisPivots.ts`]: [["Saved results only. Change filters or refresh in Excel.", "read"]],
  [`${S}/excelView/controls.ts`]: [
    ["`Saved value ${form.value}.`", "read"],
    ["Saved states conflict.", "read"],
  ],
  [`${S}/msforms.ts`]: [
    ["`Added a ${questionWords(q)}`", "read"],
    ["Moved questions", "read"],
  ],
  [`${S}/review.ts`]: [
    ["Sent ", "read"],
    ["Done", "local"],
    ["Moved to next week", "answer"],
  ],
  // A linked file's line: the link's record after the write's answer (files/saveAs.ts), said by both sides.
  [`${S}/saveAs.ts`]: [
    // A link's send not answered yet: nothing is claimed.
    ["`Not saved to ${l.place} yet`", "queued"],
    ["`Not saved to ${l.place}`", "answer"],
    // The write's answer, then OneDrive's word on those bytes (`DocLink.upload`, uploads.ts): Saved to the library only once it has them.
    ["`Saved, uploading to ${l.place}…`", "answer"],
    ["`Saved. OneDrive uploads it to ${l.place}`", "answer"],
    ["`Saved to ${l.place} ${time(l.at)}`", "answer"],
    ["`Saved to ${l.place}`", "answer"],
    ["`Moved or deleted in ${l.place}`", "answer"],
  ],
  [`${H}/winvm/files.ts`]: [
    ["`Copied ${name} from ${from} on the Windows VM into the workspace as ${relative(into.folder, dest) || free}.`", "answer"],
  ],
};
