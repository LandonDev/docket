# Work: the Office tools

Milestones 28 and 29 of the Work plan (architecture §9.2, §10; the sheet research
`reports/nJLC5WoplSWf.md` §4 and its `excel-as-the-truth-paths` file). One
tool set lets agents use the Office files and the Outlook the owner has open,
carried out on the host that has the apps. A workbook that lives in Excel
opens in the sheet canvas with Excel as its truth. [work.md](work.md) says
how the `office` pillar is mounted; [work-sheets.md](work-sheets.md) covers
the sheet canvas.

## Files

| File | What |
|---|---|
| `src/shared/contract-work-office.ts` | the wire: `work.office.status` (read), `read` (read), `write` (operate), `switch` (operate); the add-in's `addin.pair` (operate), `addin.list` (read), `addin.remove` (operate) |
| `office/carrier.ts` | `OfficeCarrier`, the one interface every carrier fills: workbooks and ranges, documents, decks, Outlook mail and calendar, `open` |
| `office/osa.ts` | one osascript run (`runOsa`), and osascript's errors in words (`osaError`: -1743 refused, -1744 needs his click, -600 not open, -1728 no such item) |
| `office/mac.ts` | the Mac carrier: one JXA script per verb (`SCRIPTS`), arguments as one JSON string, the answer JSON |
| `office/com/carrier.ts` | the Windows carrier: one request per verb to `tc-office.exe` over stdio, its refusals as `OfficeError`s, Excel's change events (`changes`) |
| `office/com/helper.ts` | the helper compiled on the host by Windows' own `csc.exe` into the temp dir, and started in a Job Object |
| `office/com/source.ts` | the helper's C# as a string, generated from `native/tc-office-win/TcOffice.cs` by `scripts/gen-tc-office-source.ts` |
| `native/tc-office-win/` | `TcOffice.cs` (the helper), `RecordedCom.cs` (the recorded COM surface, tests only), `build-in-rig.sh` |
| `office/fake.ts` | `FakeOffice`, an Office in memory that logs every call: the recorded carrier for the box's tests |
| `office/excel.ts` | `ExcelHelper`: Excel as the truth behind a grid |
| `office/grid.ts` | what the sheets pillar asks for an item whose source is `{at: 'microsoft', app: 'excel'}` |
| `office/tools.ts` | the tool set, and how a call reaches the host that has Office |
| `office/held.ts` | the held acts `office.mail.send`, `office.calendar.op` and `office.edit`, and `cleanMailHtml` |
| `office/shared.ts` | `fileShared`, the one test of whether others can open a file, and `fileKey` |
| `office/route.ts` | `OutlookRoute`: LifeOS's Outlook-account mail and calendar acts, carried by this host's Outlook |
| `office/index.ts` | the module: tables, wire, tools, acts, the Excel trigger source, the route's start, the render converters' place |
| `office/render.ts` | Office as a renderer: the five converters, `ready` by place, `RENDER_PROVEN`, the refusals' words ("Office as a renderer") |
| `addins/office/` | the add-in itself: `manifest.xml`, `taskpane.html`, `taskpane.js` (its screen), `core.js` (what it does), the icons as base64 |
| `office/addin/keys.ts` | `AddinKeys`: the pairing code and each add-in's key (only its hash is kept) |
| `office/addin/hub.ts` | `AddinHub`: main's end of the relay, the add-ins on it and the calls made to them |
| `office/addin/carrier.ts` | `withAddin(desktop, hub)`: the add-in as a carrier ahead of the desktop one |
| `office/addin/web.ts` | Office on the web in a window of our own, for the switch |
| `office/addin/index.ts` | the link's start, `work.office.addin.*`, and which tool calls run here |
| `office/addin/fakeOfficeJs.ts` | `FakeExcelHost`: a stub Office.js for the proofs |
| `office/files/` | Teams files: the libraries OneDrive syncs, their wire (`work.office.files*`) and the `teams_*` tools ([work-teams-files.md](work-teams-files.md)) |
| `service/routes/office.ts` | the relay, `wss …/w/office`, and the add-in's files at `GET …/w/addin/*` |

Tables: `work_office_undo` (the helper's undo log), `work_office_addin_keys`
(paired add-ins: name, app, the key's sha256, when made and last seen), `work_office_journal`
(the route's sends not yet acked), `work_office_sources` (the LifeOS source
id per Outlook address). Suggestions over a workbook use the sheets pillar's
`work_sheets_suggestions` under `excel:<key>`.

## Carriers

A carrier is what drives the apps: the Mac's osascript, COM on Windows
(M44), our Office add-in, and Outlook on the web on the box (M38).
`index.ts` picks `withAddin(macCarrier())` on darwin, `withAddin(comCarrier())`
on win32, `withAddin(owaCarrier())` on Linux where a Chromium is, and
`withAddin(null)` elsewhere (`setCarrier` in tests): a file open with our
add-in goes through the add-in, anything else to the desktop carrier. A host
with only the add-in reports `carrier: 'addin'`; Windows reports `com`, the
box `owa`.

A carrier may also offer `changes(fn)`: the app itself tells of a change to
a sheet (Windows' Excel does). The module hands those to
`ExcelHelper.heard`, as it does the add-in's, and `stop()`, called when the
module stops. Two `OfficeError` codes came with Windows: `busy` (the app
turned a step away for now, a dialog open or a cell in edit: that step was
not done, and the agent may try again) and `refused` (the app would not make
what was asked, a mail or an invitation, before anything was sent). The
route takes both as plain refusals, so a LifeOS row fails in words. A
calendar op that ends unclear once Outlook was asked to send stays
journaled and is acked as done, as a mail is.

**The Mac.** Each verb is one JXA script run by `/usr/bin/osascript -l
JavaScript -`. A range is one Apple Event each way, never one per cell. The
names come from the apps' own dictionaries (`sdef`). Excel, Word and
PowerPoint 16.115 have run them live on the owner's Mac, on dummy files
(M28.md, "Found live"). A verb on an app that is not running answers "not
open". It never starts the app unseen. The one exception is `open`, the
switch (`open -a "Microsoft Excel" <path>`, or `ms-excel:ofe|u|<url>`).

What the apps answer, as found live:

- **Number formats.** Excel answers a block's `number format` with one
  value, not a grid: the format when every cell shares it, "" when they
  differ. `readRange` spreads a shared one over the block, and reads a
  mixed one by row and then by cell, as the Windows helper does.
- **Document keys.** Word names a document by its HFS path ("Macintosh
  HD:private:tmp:a.docx"); Excel and PowerPoint use POSIX paths, and
  PowerPoint drops `/private`. The scripts hand out POSIX keys for every app
  (`posix`, another disk under `/Volumes`), and a key finds its file in
  either form, `/tmp` and `/private/tmp` alike (`same`, and `fileKey` in
  tools.ts).
- **Word inserts.** Word has no `insertAfter` or `insertText` (-1708).
  Text goes in through a range Word makes (`createRange`) at 0, or at the
  end before the last paragraph mark, with that range's `content` set.
- **PowerPoint.** A deck's slides and shapes answer one at a time by index.
  Read as a list, or with their text read in one call, they fail (-1728)
  or come back null. Slides are read and replaced shape by shape, passing
  over a shape with no text frame or one that cannot be read
  (`eachText`).
- **Errors.** JXA wraps a script's own throw: stderr reads "Error: Error:
  Microsoft Word is not open. (-600) (-2700)". `osaError` takes the code
  the script gave, not the wrapper's -2700, and names the app.
- **Opening files.** The first file Word or PowerPoint opens after a cold
  start can close itself within seconds, and the start gallery comes back.
  The carrier opens nothing but the switch's file. A proof opens its file
  through the app's own `open` once the app is up, and checks that it stayed
  open.

- **OneDrive's files.** The first time each app opens a file under
  `~/Library/CloudStorage`, macOS asks "“Microsoft Excel.app” wants to
  access files managed by “OneDrive - purdue.edu”" (Don't Allow, Allow), once
  for each app. Until he answers, the app's main thread sits in that call
  and answers no script: found live on his Mac on 2026-11-22, where a read
  through Excel from a box thread got the host link's bare "the Mac did not
  answer thread.start within 120 s", twice. Nothing can answer it for him,
  and the TCC database that records it is closed to TempCode, so it cannot
  be known in advance. So: a script gets 100 seconds (`OSA_TIMEOUT_MS`,
  under the link's 120); one that gets no answer has the prompt looked for
  (`ACCESS_PROMPT_SCRIPT`: a window of UserNotificationCenter whose text
  names the app, through System Events, about 0.1 s) and answers
  `needs-consent` with "Microsoft Excel is waiting for the owner on this
  Mac…" (`waitingWords`), else `busy`, "a dialog may be open in it"; `open`
  of a file there looks for the prompt for three seconds and says the same
  at once; `apps()` carries `waiting` while the prompt is up, and
  Connections' row for the app reads "On the Mac, press Allow where macOS
  asks whether Excel may access files managed by OneDrive."

macOS charges osascript's Apple Events to Docket, so the Automation prompt
reads "Docket wants to control Microsoft Excel" ("TempCode" on a build
before the rename), once per app. The
packaged app carries `NSAppleEventsUsageDescription` (electron-builder.yml;
one string for Office, Preview's Print… and Terminal)
and the `com.apple.security.automation.apple-events` entitlement
(build/entitlements.mac.plist): without them, under the hardened runtime,
macOS refuses its Apple Events (-1743) without asking, and every Office call
answers "TempCode may not control …".

`apps()` reports each app as installed, running and allowed. macOS will not
say whether an app is allowed without asking, so `allowed` is what the last
call found: `yes` once the app answered anything (a list, an empty list, or
"no such item"), `unknown` before any call. An app's collection with nothing
in it comes back from JXA as null, not [] (Excel open with no workbook):
every list script reads null as empty (`all(...)` in the scripts' prelude).

**New Outlook does not answer scripts.** Outlook for Mac in New Outlook mode
(`IsRunningNewOutlook = 1` in `com.microsoft.Outlook`'s defaults) ships the
legacy dictionary, and TempCode may control it, but accounts, folders and
messages come back empty. Microsoft's answers on its Q&A site, through
spring 2026, say AppleScript is "still not supported in the New Outlook for
Mac", with the roadmap date moved more than once; Legacy Outlook still runs
it. Found live on the owner's Mac on 2026-11-19. The Mac carrier reads that
setting without starting Outlook (`outlookProblem`). While it is on, the
route reports no account and its status says why (`NEW_OUTLOOK`, in
`route.error` of `work.office.status`, and in `office_files`' answer as
`outlook`). TempCode never changes the setting.

**Windows** (`com/`, milestone 44). Every verb is one request to
`tc-office.exe`, a small helper that drives Excel, Word, PowerPoint and
classic Outlook by COM in his own session: one JSON object per line each
way (`{id, verb, args}` in; `{id, ok, value}` or `{id, ok: false, error:
{code, message, hresult}}` out; `{event: 'ready'}` once, and from Excel
`{event: 'changed', book, sheet, address}` and `{event: 'remote', book}`). No PowerShell runs. The
helper is C# 5 (`native/tc-office-win/TcOffice.cs`), carried in the server as
a string and compiled on first use by the `csc.exe` every Windows has (.NET
Framework 4), into `%TEMP%\tempcode-office-<hash>.exe`, as the job helper is
(procTree.ts). It is spawned hidden with `adoptTree`, so it ends with the
app; it also exits when its stdin closes. One helper serves the app's life;
one that stops is started again on the next call, and one that does not
answer within two minutes (Office on a modal dialog) is stopped and
replaced. A send waits up to thirty minutes, since Outlook may be showing
him a prompt; past that it says to look in Sent before sending again (the
Outbox lets him press a failed act again). The carrier sends one request at
a time, as the helper runs them, so a call's time starts when it is taken
up. Its calls and Excel's events run on one STA thread with a message loop;
stdin is read beside it. After each request it lets go of every app but an
Excel whose events are wanted, so an app he closes ends; an app kept alive
hidden by something else (`Visible` false, or Outlook with no window) is
not his, and answers "not open".

- **It drives only what he started.** It attaches with `GetActiveObject` and
  checks the process first, as LifeOS's `outlook.ps1` does, so a verb on an
  app that is not open answers "not open" (an app run as administrator while
  TempCode is not answers the same, in other words). A proxy left by an app
  that quit is dropped and the next call attaches afresh. The one exception
  is `open`, the switch: an open file's window is activated and brought
  forward (Windows refuses a background process the foreground, so the
  helper joins the input of the window in front for that moment,
  `RealCom.Foreground`; proven for the slideshow in the box's VM, SLD679,
  not yet for `open`); a file not open starts
  the app from App Paths with it, and a URL goes to `ms-<app>:ofe|u|<url>`.
- **Busy.** An OLE message filter retries an app's "retry later" for ten
  seconds; past that COM's RPC_E_CALL_REJECTED (0x80010001) or
  RPC_E_SERVERCALL_RETRYLATER (0x8001010A) answers `busy`. Outlook's object
  model guard (E_ABORT, 0x80004004) answers `not-allowed`.
- **Excel.** A range is one call each way: `Value` (a date comes as ISO
  text in UTC, as the Mac gives it, and goes back as a date; an error cell as
  its text, `#DIV/0!`), `Formula2` (or `Formula` on an Excel without it), and
  `NumberFormat`, read by row and then by cell where the cells differ (COM
  answers null for those). A date in a block with formulas goes in as its
  serial, so a date-formatted cell stays a date. Excel's `SheetChange` reaches `changes` with its
  range for his own typing; the helper drops the events its own writes
  raise. A co-author's edits raise no `SheetChange` (Microsoft: "the default
  behavior of not firing change events"); Excel says it merged them by the
  workbook's `AfterRemoteChange`, which names no range, so it reaches
  `changes` with sheet '' and the module reads every watched block again
  (`ExcelHelper.pass`). The helper hooks it on each workbook it reaches
  while listening. It reads each event's interface and dispid from the
  object's own class info (`IProvideClassInfo`), with `SheetChange`'s from
  Excel's type library (AppEvents, 0x61c) should that fail. The safety pass
  still runs for formatting.
- **Word and PowerPoint.** Word's text is `Content.Text`; a find and replace
  walks `Find.Execute` and sets each hit's text (Word's own replace takes at
  most 255 characters), with Track Changes as the tool asks and put back
  after. PowerPoint replaces with `TextRange.Replace`, which keeps each run's
  formatting. His last Find dialog's settings are cleared first, a `^` is
  found as itself, and the window shows the final text with no markup while
  it runs, so no tracked deletion is found again.
- **Outlook**, as `outlook.ps1` does it: addresses by `PR_SMTP_ADDRESS` and
  `PR_SENDER_SMTP_ADDRESS`, then the Exchange user, then the address itself;
  lists sorted and stopped (no date filter for mail); a reply or forward
  puts our HTML just inside the body, above Outlook's quoted original; the
  account by `SendUsingAccount`. Every recipient must resolve before a send,
  or it is refused with their names. Whatever fails before `Send` answers
  `refused` (nothing went); `Send` itself turned away answers `busy` or
  `not-allowed`, and anything else from it is `failed` with "it may have
  gone". An invitation is sent before it is saved (Send saves it), so one
  Outlook turns away leaves no meeting behind. Events are sorted,
  recurrences expanded, then restricted to the window. `eventByUid` matches
  `GlobalAppointmentID` in hex with the occurrence date taken out, or the
  `vCal-Uid` an invitation made elsewhere carries in it. An occurrence of a
  series is answered as the series (its EntryID is the master's). A send
  answers no id.
- New Outlook (`olk.exe`) has no COM: only classic Outlook is reached.

**The Windows VM** (`vm/office.ts`). On the box, Excel, Word and PowerPoint
are the ones in the Windows VM it keeps: the Windows carrier again, its
helper not a child of the server but the one behind the guest's second door
(`tc-office.exe serve --listen`, [work-winvm.md](work-winvm.md) "The
helper"), so one socket is the helper's stdin and stdout
(`comCarrier({start})`). It has its own `ExcelHelper` and shares the
suggestions store. The carrier never wakes the machine by itself (its start
fails "asleep"), so a watched workbook's safety pass leaves a sleeping VM
asleep; a tool call wakes it first. A call the helper never answers ends
the helper in the guest, since every later Office call would wait behind
it. Microsoft 365 Apps for enterprise (Excel, Word, PowerPoint, classic
Outlook; 64-bit, Current Channel) was installed there on 2026-11-22 with
Microsoft's Office Deployment Tool; it is licensed by his own sign-in.
Until then it runs in Microsoft's viewer mode (the machine policy
`ViewerMode`, `OFFICE_POLICY` in winvm/setup.ts): on this image Office's
first-run licensing dialog never draws its content and cannot be closed
(found 2026-11-22; tcuser's lock-down is not the cause), and the policy
skips it, leaving "Sign in" in each app's title bar. Found live before his
sign-in: the helper opens a workbook and a document, lists them, and reads a
Word document's paragraphs; Excel refuses a save ("This command is
unavailable because the license to use this application has expired"). He
signed in on 2026-11-22 and the apps lost "(Viewer)" with the policy still
set. The VM's carrier says "not signed in yet, so it opens files to view
only" (`NO_LICENCE`) for a bare 0x800A03EC or a licence refusal only while
the last read of the VM says Office holds no licence (`licensed` false, not
unknown): 0x800A03EC is Excel's answer to anything it will not do, and a
licensed Office's failure keeps its own words. From Version 2205 on,
Microsoft says a user who signs in with a licence has the whole product
while the policy stays; if the apps still say "(Viewer)" after his sign-in
and a restart, the policy's value is removed (F-vm-files.md).

- **Signed in, and licensed.** On this build (16.0.20625) OneAuth keeps no
  identity under `Common\Identity\Identities`, and there is no
  `LicenseIdToEmailMapping`. The helper's `guest.status` now reads what
  Office keeps after a licensed sign-in: the account from OneAuth's own
  record (`%LOCALAPPDATA%\Microsoft\OneAuth\accounts\<id>`, JSON with no
  token in it: `email`, and `association_status` naming
  `com.microsoft.Office` as associated; the one whose id holds a licence
  first), and the licence from `LicensingNext\CIDToLicenseIdsMapping` (his
  account id to a licence id) and the licence file under
  `%LOCALAPPDATA%\Microsoft\Office\Licenses\5` (UTF-16 JSON whose
  `License` is base64 JSON): licensed while a file with that `LicenseId`
  says `Status: Provisioned` and no `ExpiresOn` in the past. A device's
  licence (`%ProgramData%\Microsoft\Office\Licenses`) counts without the
  mapping; the old two keys still count where a build writes them. With
  Office installed, `licensed` is now true or false, never unknown. An
  unlicensed profile (viewer mode before his sign-in) holds only the grace
  Office starts with (`InstalledGraceKey`, `LicensingExperience\GraceExperience`,
  both present after the sign-in too, so neither is a sign) and no mapping
  or licence file.
- **An Excel without dynamic arrays.** The VM's Excel answers `SEQUENCE`
  with #NAME? and refuses every dynamic-array member (`Formula2`,
  `HasSpill`, `SavedAsArray`) with 0x800A03EC, read or write, while
  `Value` and `Formula` work. Every range read asks `Formula2`, so every
  read and every checked write failed in about 15 ms ("Microsoft Excel
  answered: … 0x800A03EC"), which the carrier then called a missing licence.
  The helper now takes 0x800A03EC from `Formula2` as it took "unknown name"
  from an older Excel, and uses `Formula` (`NoFormula2`), the same formula
  on an Excel without dynamic arrays. Proved through the helper's door on
  2026-11-23: a read of A1:C3 and B2, a write of values and of formulas to
  E1:E2 and back, the Excel helper's conflict check and undo, a Word
  document's paragraphs and a presentation's slides.
- **An app started a moment ago.** Excel and Word enter the running object
  table only once their window has lost the focus for the first time, so
  on a PC nobody clicks on `GetActiveObject` answers "not there" for an
  app `open` just started. The helper then takes the app's object model
  from its own window (`AccessibleObjectFromWindow` with OBJID_NATIVEOM on
  Excel's `EXCEL7` or Word's `_WwG`), on every Windows host.

**Where a tool runs** (`placesOf`, addin/index.ts). A host with the apps
themselves (the Mac, a Windows PC) runs every tool itself, and so does a
file open in our add-in. A host whose carrier has no Excel, Word or
PowerPoint (the box, whose carrier is Outlook on the web) keeps mail and
calendar and sends a file's tool by the file's key: a `C:\…` path to
Office in the VM, a POSIX path to the workspace's desktop host, a URL or a
bare name to the VM first and then the desktop (a file not open in the one
is asked of the other). `office_files` asks every place and answers
`computers: [{on, …}]` when more than one has something. The VM is a place
only for a thread whose workspace has "Windows VM" on (its page's Computers its threads may use),
and only once Office is installed there (`vmAllowed`, `vmHasOffice`).
Before 2026-11-22 the box answered every file tool "Excel is not on the
box" and never asked the Mac: its own carrier took the call.

**A file in the VM that is not open** (H6, 2026-12-06). A thread from a file
tab once gave up with "Word isn't running on the Windows VM". Now a file tool
on a `C:\…` path in the VM that fails, where its app does not list the file,
opens it there by its path (`openByPath`, office/live/agents.ts:
`Office.Open`, which starts the app with the file from App Paths), waits up to
90 s for the app to list it, its row saying "Opening Plan.docx in Word in the
Windows VM", and runs the call again by the key the app gives it. Only a path
inside a library of this host's VM the thread may reach, and admitted by the
guest itself (`vmAdmits`: the helper's `Admit` through `files.stat`, a file
OneDrive syncs with no link on the way down), is opened (`mayOpenPath`); any
other keeps the tool's own refusal. `office_files` says a VM file need not be open.
Tests: office/addin/places.test.ts.

**A file named by its address** (office/live/agents.ts, plan g6gWATXhCtN4
M7). A thread asked from a live Files tab holds an item on the tab's own
`microsoft` URL source (`holdFile`), so its tools name the file by the
tab's address (`…/Plan.docx?web=1`). The Office that has it open keys it
by its own form of that address: the add-in by `Office.context.document.url`
(often a `/:w:/r/` link), Word by `FullName`. `sameCloudFile` (live/address.ts,
`cloudKey`, case ignored) makes them meet: `AddinHub.sessionFor` finds the
add-in by any form, and before a file tool runs here, in the VM, or for
another host over `work.office.read`/`write`, `keyedArgs` names the file by
the key that Office has it open under, so a held `office.edit` keeps the
key its press finds again. Where no add-in has the file and the VM is a
place, Word in the VM opens it by its address (`openByAddress`:
`Office.Open`'s URL route, `ms-word:ofe|u|<address>` with the query
dropped, then up to 90 s for Word to list it), so Word co-authors the live
file and the read is live. Where no Office could read it (no add-in, no VM,
no desktop that has it open), `office_doc_read` and `office_slides_read`
read OneDrive's synced copy on a host the thread may reach (`readSynced`:
the library whose web folder holds the address, or its twin, through
`filesLibraries` and `filesRead`; the VM's copy only where the thread may
use the VM), and the answer starts by saying it may be behind (`BEHIND`).
A change is never made of a copy. The hold is unchanged: an agent's own
idea is the held `office.edit`, pressed in the add-in or the VM's Word.
`scripts/probe-vm-live.ts` proves the VM's part on the standing machine's
helper (not yet run: the machine was asleep).

**Outlook on the web** (`owa/`, milestone 38). Mail and calendar only:
Excel, Word and PowerPoint answer "not on the box". The carrier keeps its
own tab of Outlook on the web in the box's browser
([work-browser.md](work-browser.md) "The box's browser"), hidden from the
agents' browser tools (`RESERVED_TARGETS`). It opens
`https://outlook.cloud.microsoft/mail/` (`OWA_URL`; Microsoft serves Outlook
there now and sends `outlook.office.com` on to it) and accepts whichever of
Outlook's own origins the page lands on (`OUTLOOK_ORIGINS`: exactly
`outlook.cloud.microsoft`, `outlook.office.com`, `outlook.office365.com`,
https). It calls that landed origin's own
`/owa/service.svc?action=<Action>` from inside the page (`page.ts`), signed
with the headers the page itself last sent there (its bearer token and
canary, read off its own requests), so his session never leaves the
browser; a 401 or 440 reopens the page once, then asks for a sign-in. The
bodies are Exchange's operations as JSON (`ews.ts`): `CreateItem` with a
`Message` (HTML body, `SendAndSaveCopy` to Sent, `SaveOnly` for a draft),
`ReplyToItem` and `ForwardItem`, a `CalendarItem` with
`SendMeetingInvitations`, `AcceptItem`, `DeclineItem` and
`TentativelyAcceptItem`; `FindItem` over a folder or a `CalendarPageView`
(with `calendar:UID`, so `eventByUid` matches exactly); `GetItem` for a
mail's text or HTML; `GetOwaUserConfiguration` for who is signed in. A
refusal Exchange answers is a plain refusal (`not-allowed`, or `not-found`),
so the route fails its row; anything unclear stays journaled. Who is signed
in is kept in `<userData>/work-browser/box/owa.json`, so the route's minute
beat never starts the browser; while none is known and the profile's
cookies hold a Microsoft sign-in, `apps()` asks the page at most once an
hour. Logins come as the browser's do ([work-browser.md](work-browser.md)
"Logins"). `TEMP_CODE_OWA_URL` points the page at a stand-in.

The page also does a GET (`OwaPage.get`): a path on the landed origin,
signed with the same kept headers, through the same open, reload and
sign-in handling, answering status, content type, `Expires` and bytes;
a picture larger than `fit` is drawn smaller in the page (a canvas, as
a JPEG), so no image tool is needed on the host. `OwaCarrier.photo`
reads a person's directory photo with it
(`/owa/service.svc/s/GetPersonaPhoto?email=…&UA=0&size=HR96x96`; the
size is ignored, so the page shrinks Outlook's 648 px to 96): one at a
time from a queue, while the browser is already running and someone is
known signed in (`photosNow`); with `start`, his opening Mail
(work-mail.md "Faces"), it may start the browser as a mail read does. 200 with a
drawable picture is the photo; Outlook's 42-byte 1×1 GIF is none until
its `Expires`; anything else is null, ask again later; a 401 after the
one reload forgets the sign-in as a call does. The address is in no
log and no error. Mail's faces use it ([work-mail.md](work-mail.md)
"Faces").

## Office as a renderer

Milestone SLD2 of the editors plan (`.temp-code/plans/editors/slides.md`; the landing note is
`.temp-code/plans/landed/SLD2.md`). Real Word, Excel and PowerPoint draw a file for the conversion runner
([work-formats.md](work-formats.md) "Jobs", [work-editors.md](work-editors.md)). The office module registers
five converters (`render.ts`, `officeConverters`), named as the structural pairs are:

| Pair | Drawn by | Options |
|---|---|---|
| `docx → pdf+word` | Word's `ExportAsFixedFormat` | none |
| `xlsx → pdf+excel` | Excel's `ExportAsFixedFormat`, with the workbook's own print areas and page setup (`IgnorePrintAreas` false) | none |
| `pptx → pdf+powerpoint` | PowerPoint's `SaveAs` as PDF | none |
| `pptx → png+powerpoint` | `Slide.Export` as PNG | `slide` (from 1, default 1), `width` (16 to 8192 pixels, default 1920; the height follows the slide's shape) |
| `pptx → mp4+powerpoint` | `CreateVideo` | `secondsPerSlide` (1 to 600, default 5), `height` (480, 720, 1080 or 2160, default 720) |

A pillar calls `ctx.convert({ input, from: 'docx', to: 'pdf+word' })`; the output is a `.pdf` in the job's
own folder. Each converter has no `needs` and gives `ready(job)`. It copies the input into the job's own
scratch folder and hands the carrier that copy, never the file he has open. One file comes back.

**Where, and who offers what.** `renderDeps` in `index.ts` picks the place: his Mac on darwin (`macCarrier`), a
Windows PC on win32 (`comCarrier`), the box's Windows VM on Linux when the keeper has one (`vmHereOf`). **A
carrier offers a pair only once that pair's own live proof passed on that carrier**: `RENDER_PROVEN` in
`render.ts`, one list per place. Until then the pair answers `none` there, and the runner asks a linked host.
Today:

- **The Windows VM**: all five, proven 2026-11-23 on the standing VM (Microsoft 365 Apps 16.0) with this
  helper's render verbs run as a second door beside the live one: a three-page .docx came back as a 3-page PDF
  (Word counted 3), a two-sheet .xlsx whose first sheet prints A1:C20 of 200 rows as a 2-page PDF (Excel counted
  2: rows 1 to 20, then the second sheet), a 12-slide deck as a 12-page PDF, slide 1 as a 1920×1080 PNG, and a
  two-slide deck at 5 s a slide as a 10.03 s H.264 video at 1280×720. Each took 0.8 to 5.4 s.
- **His Mac**: none. The JXA path is written and tested over a recorded osascript, but a recording proves
  nothing about the Mac's apps; each pair joins `RENDER_PROVEN.mac` only after a Mac child's live proof.
- **A Windows PC**: none. A proof in the VM is not a PC's (his PC has his own Word open in front of him).

**`ready`**, never waking or starting anything:

| Place | `ready` | `asleep` | `not open` | `none` |
|---|---|---|---|---|
| Mac, PC | the app runs | never | the app is installed and shut | unproven, or the app is not installed |
| VM | the VM is awake, Office installed and not unlicensed | the VM sleeps, or is waking or going to sleep | never | unproven, no VM, setting up, Office not read, not installed, or with no licence |

**A password-locked file never reaches an app.** Such a .docx, .xlsx or .pptx is an OLE compound file (its first 8
bytes `D0 CF 11 E0 A1 B1 1A E1`) where the format is a zip, and its app would ask for the password in a dialog inside
Open, holding every Office call in the VM behind it. `isPasswordLocked` (carrier.ts) refuses it in the converter,
before the VM wakes or the copy is sent, and again in the Windows carrier, the Mac's render and the helper's
`render.run`: `OfficeError` code `refused`, "This file is locked with a password; open it in PowerPoint to check it."

**A render is use of the VM** for as long as it runs: the converter calls the keeper's `touch()` at its start and every
minute until it ends (`TOUCH_MS`), so the VM's idle sleep (15 minutes at the shortest) cannot cut a long video short.

**The VM is never woken for a render nobody pressed for.** The runner runs an `asleep` pair only for a job
carrying his press (`pressOf`, formats/jobs.ts); the converter checks again at run time, and only then calls
`vmAwake`. A thread can make no press, a forwarded job carries none, and a JSON `pressed` is not one. The VM may
start Word, Excel or PowerPoint there hidden (`start: true`): it is nobody's desktop. Excel and Word there are always
instances of the helper's own (each runs one process per instance), so a workbook never opens in a window someone looks
at and no Word with its alerts on opens the copy; PowerPoint is one app per session, so a running one is used, with its
alerts off for the job and put back after. On a Mac or a PC the app
must already be open: the pillar never starts an app unseen.

**The helper's render verbs** (`TcOffice.cs`, `#region Render`). The host never names a path on that PC:
`render.begin {app, ext}` makes a job folder under `%LOCALAPPDATA%\TempCode\render\<id>` and answers its id;
`render.put` takes the copy in base64 chunks of 2 MiB (4 MiB at most, 512 MB in all); `render.run` opens the
copy read only with no window (Word `Visible` false and out of recent files; Excel read only, its window hidden
in his own Excel; PowerPoint `WithWindow` false), draws it, closes it unsaved and quits an app it started;
`render.get` reads the result back (into `<output>.part`, renamed whole); `render.end` removes the folder (folders a
stopped helper left go after a day; after a stall the host sends no `render.end`, which would only wait behind it).
**An app the helper starts never outlives its job**: its process id (by the ids before and after `Create`) is kept in
`%LOCALAPPDATA%\TempCode\render\started.txt` with its start time; at the job's end it is quit and, if it has not
ended ten seconds later or Quit was refused (a dialog, a video still exporting), its process is ended. At each
`render.begin`, an app in that file that is still the same process (a helper stopped mid-job) is ended. An app the
helper did not start is never ended: with `start`, one left hidden with no file open is only asked to quit. Every app it
starts has its alerts off (`DisplayAlerts`: Word's none, Excel's false, PowerPoint's `ppAlertsNone`) and macros off. A password the copy cannot have is passed, so an encrypted Word or Excel file fails at once instead of
asking in a dialog; Excel refuses a write password for a workbook that has none, so it gets only the open
password. With `start`, an app left hidden with no file open is quit after each job, whoever started it, so no
hidden app outlives the renders (PowerPoint's process takes a few seconds to end after its Quit). An app of the helper's own runs with macros off (`AutomationSecurity` 3). `render.run` may
take 20 minutes (`RENDER_TIMEOUT_MS`): a video is polled through `CreateVideoStatus` up to 15, and one longer than 30
minutes (shown slides × `secondsPerSlide`; a hidden slide is left out of the video and of its length) is refused before
it starts. A deck still exporting is not closed (Close would ask in a dialog); its app is ended with the job. The page counts
are the apps' own: Word's `ComputeStatistics(wdStatisticPages)`, the sum of each visible sheet's
`PageSetup.Pages.Count`, PowerPoint's slide count.

**The Mac** (`mac.ts`, `renderWord`, `renderExcel`, `renderPowerPoint`): the copy goes into the app's own
container (`~/Library/Containers/com.microsoft.Word/Data/Library/Caches/TempCode/<id>/`), so the sandboxed app
opens and saves it with no Grant File Access prompt; Word saves as `format PDF`, Excel as `PDF file format`,
PowerPoint as `save as PDF`, `save as PNG` (a folder of slides: the one asked is kept and sized by `sips`) or
`save as MP4` (its own length per slide: `secondsPerSlide` and `height` do not reach it). The copy is closed
unsaved and the folder removed. Live, only Excel's does what this says: "Not proven" has what PowerPoint's did.

**The refusals, in words** (`RENDER_WORDS`). A refusal from the run is the runner's kinds, so a pillar maps them
to `NotInReach` as DOC1.1 says:

| What | Error | Words |
|---|---|---|
| the app is shut on his Mac or PC (the VM never says it: an app there it cannot reach is busy) | `NotReadyError('not open')` | "PowerPoint is not open on this Mac." / "Word is not open on this PC." |
| the VM sleeps and nobody pressed | `NotReadyError('asleep')` | "Windows is asleep, and only his own press wakes it." |
| a dialog is open in the app, or it stopped answering | `OfficeError` code `busy` | "Word is busy with a dialog: try again once it is closed." |
| the VM's app stopped answering (its helper is ended and starts again) | `OfficeError` code `busy` | "Word in the Windows VM stopped answering: try again in a minute." |
| a password-locked file, on any carrier | `OfficeError` code `refused` | "This file is locked with a password; open it in Word to check it." |
| no such app here, or the pair unproven | `NoConverterError` | "No Word is in reach." |

The runner's own refusals before a run (DOC1.1) keep its words: "the machine that converts docx to pdf+word is
asleep, and only his own press wakes it", "… is not open on <host>". A job for a shared library's file runs
only where the file is, and a result over 64 MiB that would cross hosts fails in words, both by the runner's
rules. Check in Word on a Teams Word file goes to Word only when this host's renderer is the computer that holds
the file, signed in to its tenant (work-docs.md "Check in Word", formats/wordHolder.ts).

## Presenting in PowerPoint

Milestone SLD9 of the editors plan (the landing note is `.temp-code/plans/landed/SLD9-switch-clicker.md`). The deck
canvas's Present menu ends with "In PowerPoint" ([work-slides.md](work-slides.md) "The show"): his press opens the
deck in desktop PowerPoint on the computer its file is on and runs PowerPoint's own slideshow of every slide from the
first, so every effect plays as authored.

- **The method**: `work.office.present {source, check?}` (operate, `present.ts`). `source` is the deck's own: a plain
  file (`{at: 'file'}`, a `.pptx`, `.pptm`, `.ppt`, `.ppsx`, `.pps`, `.potx` or `.odp`) or a Microsoft file of
  PowerPoint's (`{at: 'microsoft', app: 'powerpoint'}`, by path or address); its host must be this one ("That deck
  presents on the computer it is on."), and a path is fenced as the switch's is (`ctx.reaches`). With `check` it
  opens nothing and answers `{can}`: the place is proven, its carrier has the verb, and PowerPoint is installed
  there (the VM: Office as last read, never woken to ask). Without it, his press: `{presented: true}`, or "PowerPoint
  is not in reach on the computer this deck is on." A thread is refused: "A thread never presents."
- **The verb**: `OfficeCarrier.present(ref)`. **His Mac** (`mac.ts`): the switch's own `open -a "Microsoft
  PowerPoint"` (which starts PowerPoint if it was shut: this is his press), then the JXA script `presentPowerPoint`,
  which waits up to 15 s for the deck to be open, sets its `slide show settings` (`range type` all, from slide 1 to
  the last) and runs `run slide show`, then brings PowerPoint forward. **Windows** (`com/carrier.ts`): the helper's
  `present.run {ref}` → `{slides}` (`TcOffice.cs` `#region Present`): the deck his PowerPoint has open by its full
  name, else his file opened in a window of its own (`Presentations.Open(path, ReadOnly false, Untitled false,
  WithWindow true)`, PowerPoint started and shown when it was shut); `SlideShowSettings` `RangeType` ppShowAll,
  `StartingSlide` 1, `EndingSlide` the count, `Run()`, its window brought forward. Those three writes mark the deck
  changed where a show alone does not, so a deck he had saved is marked saved again before `Run()`: presenting never
  asks him to save. A `SlideShowWindow` has no `HWND` by IDispatch (`DISP_E_MEMBERNOTFOUND`): the show's window is
  PowerPoint's visible `screenClass` window whose title holds the deck's name (`ICom.Window`), and it hears his keys
  only once in front. No slides: "The deck has no slides
  to show."; no file: "There is no such deck on this PC."; no PowerPoint: "PowerPoint is not installed on this PC."
  **The box's Windows VM**: the same helper, for a deck in its OneDrive (a guest path), woken by his press first.
  The add-in carries no slideshow: the host takes the desktop carrier itself, as a render does.
- **Who offers it**: `PRESENT_PROVEN` in `present.ts`, one set of places (`mac`, `windows`, `vm`), **his Mac
  alone**: a place offers it once its own live proof passes and the show would run where he is ("Not proven" below
  says where the others stand). Turning a place on is that one line.
- **Recorded**: `RecordedCom.cs` `#region Present (SLD9)`: a deck's `SlideShowSettings` as set and each `Run` with
  the deck's saved mark then, read back as `shows` by `_state`, and the window found and brought forward in `started`
  (`com/rig.test.ts`, opt-in). Tests: `present.test.ts` (offered on his Mac alone;
  a plain file and a web address; a thread, not a deck, another host and the fence refused; the VM woken only by the
  press; the module's `check`; the helper's region), `mac.test.ts` (the open then the script; the script over a
  stand-in PowerPoint), `com/carrier.test.ts` (`present.run` and its refusals).

## The add-in

Our own Office.js task pane add-in for Excel, Word and PowerPoint, on the
Mac, on Windows and on the web (the research's Part B, path B). It is plain
script with no build: the Work service serves `addins/office/` at
`/w/addin/<file>` (`office/addin/assets.ts` builds the files in), and the
manifest names `https://tempcode.landonhale.com/w/addin/taskpane.html`.
Office's web views may not reach this machine's loopback (Chromium's Local
Network Access), so the add-in connects out to the public address, through
the tunnel, to `wss://tempcode.landonhale.com/w/office`. The manifest stays
on the old name, which answers for good: the pane keeps its key in local
storage, which is per origin, so a manifest on `docket.landonhale.com` would
mean pairing every Office again and uploading the manifest again. **Whichever host the
tunnel points at holds the add-ins**, which is the box today: the Mac's own
Excel with the add-in is reached through the box.

**The relay** (`service/routes/office.ts`) judges nothing. Main connects to
`/w/office/host` with the service's secret, from this machine only (a
request carrying `CF-Connecting-IP` came through the tunnel and is refused).
An add-in's first message, within 5 s and under 4 KiB, is `hello` with its
key or `pair` with a code; the relay hands it to main (`open`), and passes
nothing more until main answers `admit` or `refuse`. A caller holds four
sockets that have not been let in, 32 in all, and 64 add-ins may be in. The
relay's own sockets take 8 MiB from an add-in and 64 MiB from main; a call
whose arguments pass 4 MiB is refused with "write it in parts". When a new
link from main replaces the old one, the old one's add-ins are closed and
say hello again. With main away it
answers 503 at the upgrade; when main's link goes, every add-in closes 4503.
The add-in's files are served without `X-Frame-Options` and with a
`frame-ancestors` list of Office on the web's hosts, so Office can frame the
pane.

**Pairing** (`addin/keys.ts`). Settings → Connections has an Office
add-in row per computer (`AddinRow`). Pair… shows an 8-letter code (no 0, O, 1, I or L) for
five minutes; one code at a time and one pairing per code. A caller (by its
address, the tunnel's `CF-Connecting-IP`) gets five wrong tries a code, so a
stranger cannot spend his; after a thousand wrong tries in all the code
dies. The pane takes the code once and gets a key of its own (`tca_` and 32
random bytes), which it keeps in the pane's `localStorage`, never in the
workbook. The host keeps only the key's sha256. Each paired add-in is a row
under it ("Excel on the web", connected or when it last was) with Remove,
which closes it at once (4403) and puts its pane back to asking for a code.
Only the owner pairs: an agent's call is refused.

**What it carries** (`addin/core.js`, `addin/carrier.ts`). On the open file:
`excel.workbook` (its sheets and used ranges), `excel.read` (values,
formulas and number formats of a range), `excel.write` (a grid: a string
starting `=` is a formula, null empties the cell), `word.read` and
`word.edit` (with Track Changes on when the tool asks), `slides.read` and
`slides.replace`. Mail and calendar are never the add-in's. The file's key
is `Office.context.document.url`, which is a path or a URL as the Mac's
scripts name it. A call goes to the newest add-in with that file open; with
none, to the desktop carrier; with neither, it says to open the file with
the add-in.

**Changes by range.** The add-in listens to `worksheets.onChanged` and sends
each change's sheet and address, dropping its own writes (`triggerSource:
'ThisLocalAddin'`). The hub hands it to `ExcelHelper.heard(book, sheet,
range)`, which reads again at once the watched blocks the range touches; the
15 s safety pass still runs for formatting and row moves. Suggestions stay
under `excelStore(book)`, one set whichever carrier wrote.

**Where a tool runs** (`addinTools`, `carriedHere`). On a host with a
desktop carrier every call runs here, as before. On a host with only the
add-in, a call runs here when it names a file an add-in has open, and
`office_files` while any add-in is connected (it then lists only those
files); every other call goes to the workspace's desktop host as if this
host had no Office. So with the add-in closed, the tools fall back to the
Mac's scripts.

**Office on the web for the switch** (`addin/web.ts`). Where no desktop app
is installed, the switch opens a file by URL (OneDrive, SharePoint, Teams)
in a window of our own: one `WebContentsView` filling a `BrowserWindow`, a
session apart (`persist:microsoft`), sandboxed with no Node, permissions
refused but clipboard writes, and `Electron/` dropped from the user agent so
Microsoft's sign-in offers passkeys. It opens only a file on Microsoft's own
https sites. Once open the page may go anywhere over https, since a school's
or company's sign-in passes through its own site, and with no address bar
the window's title always ends with the site it is on. A new window that is
not Microsoft's opens in his browser. A headless host says it has no
screen.

**Sideloading.** Excel for the web (personal account): office.com → Excel →
open a workbook → Home → Add-ins → More Settings → Upload My Add-in → the
manifest (`addins/office/manifest.xml`, or download it from
`https://tempcode.landonhale.com/w/addin/manifest.xml`). The browser keeps
it in local storage: clearing the cache or changing browser means uploading
again. Excel on the Mac: copy the manifest to
`~/Library/Containers/com.microsoft.Excel/Data/Documents/wef/` (make `wef`
if it is missing), restart Excel, then Home → Add-ins → Docket. A tenant
that hides Upload My Add-in, or a Mac with `OfficeWebAddinDisableAllCatalogs`
set, simply does not get this carrier. The pane opens per workbook; it is
not loaded on open. A copy sideloaded before the add-in took Docket's name
keeps showing TempCode until the manifest is uploaded again; its version
went to 1.0.1.0 and its icon URLs carry `?v=2` so Office fetches the new art.

## The tools

One set for Claude, Codex and Muse (architecture §10):

| Tool | Does | Held |
|---|---|---|
| `office_files` | apps, open workbooks (sheets, used sizes), documents, decks, each with its `key` (a path, or a URL for a file in OneDrive, SharePoint or Teams) | no |
| `office_range_read` | values, formulas and the block's `hash` | no |
| `office_range_write` | a block, with `base` the hash read; stale answers `conflict` and writes nothing; answers a `writeId` | no; the rule below |
| `office_range_undo` | puts back one of its writes, only while the cells hold what it wrote | no |
| `office_doc_read`, `office_doc_edit` | paragraphs; insert at start or end, or find and replace | on a shared document, an agent's own idea: **yes**, `office.edit` |
| `office_slides_read`, `office_slides_replace` | each slide's text; replace text | on a shared deck, an agent's own idea: **yes**, `office.edit` |
| `office_mail_list`, `office_mail_read` | Outlook's inbox, sent or drafts | no |
| `office_mail_draft` | a draft left in Outlook's Drafts; nothing is sent | no |
| `office_mail_send` | send, reply (`replyTo`: to that mail's sender, read when the act is made, so the card and a grant judge the address Outlook uses), forward (`forward`); a reply or forward goes from the account its mail sits in, which the act is bound to, and another `account` asked for is refused; a new mail is bound when held to the `account` named, or Outlook's only account, and several accounts with none named is refused, HTML body, cleaned when held; `outlookAdds` names the mail Outlook puts under a reply or forward, and an edit keeps the account, the mail answered, a reply's recipients and the subject (`keepOfficeMail`) | **yes**: `office.mail.send` |
| `office_calendar_list` | events by start | no |
| `office_calendar_create` | with nobody invited, a hold on his own calendar, made at once; with attendees, bound when held to the account it goes from, as a new mail is | with `attendees`, **yes**: `office.calendar.op` |
| `office_calendar_answer` | accept, decline, tentative; the invitation's subject, start, end, place and organizer are read from the event when the act is made, and the press refuses an event changed in any of them, or a hold made before its end and place were kept | **yes**: `office.calendar.op` |

**The rule for a file others can open.** One function decides it,
`fileShared` (office/shared.ts): the spelling rules first (`sharedKey`, kept
in files/policy.ts beside `sharedOf`, which asks them too, so the document,
sheet and deck tools judge the same paths: a file named by a URL, a network
share, a mounted volume (`/Volumes/…`, `/mnt/…`, `/media/…`, `/net/…`) or a
Windows drive other than C: (a mapped share), one in a folder synced from
OneDrive or SharePoint (`~/Library/CloudStorage/`, a `OneDrive` folder, with
either slash, so a Windows path in the VM counts)), then Files' `sharedOf`,
and a Teams folder he added. The name a write gives is first found among the
open files as the carrier keys them (by key, else the one open file of that
name, since a carrier takes a bare name too), and the write goes to that
key; a name no open file answers to, or two do, counts as shared (`fileKey`,
shared.ts). On a shared file, a change he asked for in so many words is
written: the tool carries `because: "asked"` and a `quote`, and the host
finds the quote in his own messages (`ctx.threads.ownerSaid`). Otherwise the
change waits for him on this host, seen by nobody else (`judgeWrite`,
`shared/work/because.ts`; the owner's ruling of 2026-11-23, work-outbox.md
"An agent's suggestion stays his"). On a workbook it waits as suggestions in
the grid. In Word and PowerPoint it is a held `office.edit`: the app is not
touched, so no tracked change reaches the file's co-authors or its sync
folder, and his press in the Outbox makes it as a plain edit (Track Changes
off), on the host that holds it, in the file while it is open there. The
press reads the file first: words that stand where they did are written
(the result says when the file moved under it), words gone or standing in
another number of places leave the act stale with nothing written, and a
count the app reports short of what he was shown is said. A change held
through Office in the Windows VM says so (`vm: true`), and its press wakes
the VM and goes there, never to this host's desktop Office. The add-in turns
Track Changes off for an untracked write where Word has WordApi 1.4, and
puts it back after. Taking a write back (`office_range_undo`) on a shared
workbook is a new change its co-authors see: it is refused unless he asked
for it in so many words. On his own files every write is direct.

**Where a tool runs.** On the host that has a carrier, the tool runs there.
Elsewhere (the box), it goes to the first host in the workspace's
`mayUseDesktop` ("May use this Mac") through
`ctx.peer(host).call('office', 'read' | 'write', {tool, args, asked?, by?})`.
That host runs the same tool through `work.office.read` (only a tool that
changes nothing) or `work.office.write`, under its bridge policy for the
caller (peer.ts: `read` lets only reads through). The calling host checks
the owner's words and sends the result as `asked`; the far host takes it
from there. A remote caller reaches a file by path only where
`ctx.reaches` lets it (the listener's fence). A file named by a URL always
passes.

## What is held

For an Outlook reply or forward, the Outbox names the original mail's
date in `hisZone(ctx)`.

`office.mail.send`, `office.calendar.op` and `office.edit` are host-store act kinds
(`held.ts`, registered through `WorkModule.acts`). `office.edit` takes no
grant and no edit in the Outbox: each one waits for his press. A tool only ever calls
`ctx.held.create`; Outlook is called in the kind's `execute`, which the
Outbox runs once, after his press or a grant he made from one of these. A
send that comes over the peer link is held on the host that has Outlook,
with no thread (`sessionId: null`), and is pressed there. Each act carries
its `host` and refuses to run anywhere else. A mail grant fits when the
account matches and every recipient is named, or sits in a named domain. It
never fits a mail with no recipients.
Calendar acts take no grant. The payload's HTML goes through
`cleanMailHtml` (no script, style, frame, object, form, base, meta or link
element, no `on…` handler, no `javascript:` link) before it reaches Outlook.

## LifeOS mail through Outlook

`route.ts` makes this host one of the machines LifeOS's local route sends
through (M22 section 4, M24 section 8). It starts only while LifeOS is
connected and Outlook is installed (checked every 5 minutes):

- **beat**, every minute: each Outlook address once through
  `sources:register` (channel `outlook-local:<host id>`), then
  `sources:heartbeat`. A carrier that knows its Outlook cannot carry
  anything (`outlookProblem`: New Outlook on the Mac) reports no account, so
  LifeOS sees no fresh presence and offers "Open in Outlook", and
  `route.error` says why.
- **pump**, every 20 seconds, and at once when LifeOS's live query of what
  is due changes (`watch` on `outbox:localDue {host}` and
  `calendarOps:localDue {}`, with no clock of its own, since LifeOS reads
  `sendAt` against its own; a wake during a pass runs one more pass right
  after): so a mail he sends, and a Purdue page's confirm code, whose
  visitor waits 20 seconds on the row's status, go in a moment and are
  marked `localSent` as soon as Outlook takes them. Then
  `outbox:localDue {host}`, and for each row
  `localClaim`, a journal row, `sendMail` from the row's account (HTML
  through `cleanMailHtml`; plain text as HTML when there is none), then
  `localSent` with Outlook's id, or `localFailed` with the reason. Then
  `calendarOps:localDue {}`, the watch's own arguments, so the Convex client
  answers from the watch and an idle tick sends nothing for it
  (`route.wire.test.ts` counts it). Only when that names an act on this
  host's accounts does the pass ask over the wire,
  `calendarOps:localDue {accounts}`, and again before each later act, so one
  edited or taken back while the link was down never goes in its old form.
  Mail is asked for afresh each tick: it falls due as time passes, and no
  watch wakes for that. Of the acts, `create` makes the event and sends the
  invitation; `accept`, `decline` and `tentative` find the event by its
  calendar UID (`eventByUid`) and answer it; `update` moves or changes an
  event and `cancel` calls one off (below); `propose` fails with "do it in
  Outlook".
- **the journal.** A row is journaled before Outlook is called and cleared
  after LifeOS's ack. Each pass first acks what is still in it: a lost ack
  becomes a late ack, never a second send. A row still journaled is never
  handed to Outlook again, even if LifeOS offers it. Only a plain refusal
  (not installed, not allowed, not open, no such account) fails a row; a
  timeout or an unclear end stays journaled and is acked as sent. The Purdue
  PC's sender works the same way.
- **two machines on one account.** The box (Outlook on the web) and the Mac
  may both report one address. `localClaim` is atomic, and since milestone
  38 LifeOS records the claimer (`outbox.claimedBy`): a row a named host
  claimed is settled, and seen in flight, by that host alone.

### Moves, cancels and meet's checked writes

Meeting pickers (docs/agents/work-meet.md "Outlook") write his Outlook
calendar through this route. What the route carries for them:

- **finding the item.** A create's `localDone` reports Outlook's item id as
  `providerEventId`; LifeOS keeps it on the act and copies it onto the
  move (`queueMove`) and the cancel (`queueCancel`) it queues later. So
  `update` and `cancel` find the item by that id, else by the event's
  calendar UID through `eventByUid`. Nothing new is stored to find it.
- **update** (`updateEvent`, Outlook on the web only): `GetItem` first (its
  change key, kind, organiser, his part, its people), then one `UpdateItem`
  with a `SetItemField` for each field the act names (subject, start, end,
  location, body) and the people lists set whole: the uninvited taken off,
  the invited added once, `DeleteItemField` when a list empties. People
  are told (`SendToAllAndSaveCopy`) when the event has or had any; else
  `SendToNone`. A gone item, an occurrence of a series and someone else's
  meeting are refused, nothing changed. `allDay` and `series` are not
  carried.
- **cancel** (`cancelEvent`): `GetItem` first. He organises it and it has
  people: `CreateItem` with `CancelCalendarItem`, `SendAndSaveCopy`, so they
  get Outlook's cancellation. Otherwise (no people, a quiet act, or someone
  else's meeting) `DeleteItem` into Deleted Items with
  `SendMeetingCancellations: SendToNone`; someone else's meeting leaves his
  calendar and its organiser is not told (LifeOS's `decline` tells them).
  Gone already, at the read or at the cancel, is done.
- **his busy time, reported.** LifeOS reads no Outlook calendar of its own,
  so a booking page on Outlook would offer times only his Outlook knows are
  taken (the first real booking, Dec 7: an invitation he had not answered,
  11:00 to 12:00, shown Tentative, took noon's five minutes of room). So every
  `BUSY_MS` (15 minutes) the route reads the calendar from a day back to 62
  days on (`busyIn`), in whole UTC days so that a day's reports of an
  unchanged calendar are equal and LifeOS need not write each one, and sends
  it as `calendarOps:localBusy {host, account,
  from, to, blocks}`: each item's start and end as instants, how it shows
  (working elsewhere and not said as busy), all day or not
  (`calendar:IsAllDayEvent`), and Outlook's id; never a title, person or
  place (`reportBusy`, `busyBlocks`). Only a carrier with `busyIn` reports
  (the box's), on its own timer after the first beat; a read that fails is
  logged and tried at the next turn. A browser the report started stops 90 s
  after it (`brief`, `BRIEF_STOP_MS`), long enough for the faces that wait on
  a 60 s timer; any other use puts the five minutes back. LifeOS keeps one row
  an account (`outlookBusy`) and counts it in every page's and poll's open times under
  that page's rules (tentative, all day, sectors), passing by a booking's
  own meeting by its Outlook id.
- **the live check.** A create, or an update that moves, whose
  `payload.meet.check` is set first reads the calendar (`busyIn`:
  `FindItem` with a `CalendarPageView` under `Paging`, asking
  `calendar:LegacyFreeBusyStatus`, which comes back as `FreeBusyType`)
  over `payload.meet.span`, else the act's own start and end. An item that
  overlaps (touching does not) and shows as busy, tentative, out of office,
  working elsewhere, or does not say, takes the time; one shown as free
  does not. The act's own meeting is passed by (`meet.ignore`, the item
  being moved, its UID). Taken: nothing is written and the route says
  `calendarOps:localConflicted`, which frees what LifeOS held for it with
  no alert. Free: the write goes and `localDone` says `checked: 'live'`. A
  read that fails fails the act as a failed create does (LifeOS keeps the
  booking, its calendar pending or failed, with Retry).
- **quiet.** `payload.meet.quiet` (a proof's act, its people at example.com)
  sends nothing: `SendToNone` on the create and the move, `DeleteItem` with
  `SendToNone` for the cancel. The Mac and Windows carriers cannot make a
  meeting without sending its invitations and refuse a quiet one with people
  (`QUIET_REFUSED`), having made nothing.
- **a Teams link.** A create with `meet.video: 'teams'` goes to the
  carrier's `createTeamsEvent` (the box's Outlook on the web alone; "A Teams
  meeting" below), and `localDone` says the join link as `joinUrl`, which
  LifeOS keeps as the booking's `join`. When the Teams part fails and the
  meeting can still be made, it is made without the link, the route logs why,
  and `localDone` says `video: 'refused'` ("the link will follow"): a booking
  is never lost over a link. A move and a cancel need nothing more: Exchange
  keeps the join block in the body, which neither touches.
- **the Mac and Windows.** Their carriers have no `updateEvent`,
  `cancelEvent` or `busyIn`. A move, a cancel or a checked create is left
  queued `LEAVE_MS` (two minutes) for a host whose Outlook can (the box),
  then taken and failed in words LifeOS shows him: "Outlook on this
  computer cannot move a meeting yet: move it in Outlook.", "… cannot
  cancel a meeting yet …", "… cannot check the calendar before it books
  yet.", "… cannot make a Teams meeting yet." A host that is signed out reports no account and takes nothing:
  the act waits, and LifeOS shows it as pending.
- **`wait` on a failure.** `localFailed` says why an act may go later:
  `wait: 'unsupported'` for what Outlook here does not carry yet (`propose`
  anywhere; a move, a cancel or a checked create on the Mac or Windows; a
  quiet meeting with people there, `NotYet`), `wait: 'signin'` when
  Outlook's sign-in has ended (`needs-consent`: Outlook on the web wants a
  sign-in; on the Mac, his Automation prompt). With `wait`, LifeOS keeps a
  meet booking's calendar pending with the reason and Retry, and raises no
  "didn't go" alert. Any other refusal is a plain `localFailed`.
- **the journal.** Every calendar act is journaled before Outlook is asked,
  with what its ack will say (`facts`: `checked`, `video`). A create or an
  answer that ends unclear stays journaled and is acked done, as before: a
  second meeting is worse than a late ack. A move or a cancel is harmless
  twice (the same fields on the same item; a meeting already gone is done),
  so its journal row is marked `unsure` until Outlook answers, and one that
  ends unclear, or is found `unsure` on the next pass, is failed with
  "Outlook on … did not say whether it moved the meeting. Sending it again
  is safe." His Retry sends it again. One Outlook answered whose ack was
  lost is acked done from the journal, never sent twice.

## A Teams meeting

The box's Outlook on the web makes a Teams meeting with the event, as its own
compose form does when its Teams switch goes on. Found in his real account on
2026-12-07 with three dummies, each deleted and then removed from Deleted Items
(`.temp-code/plans/meet/teams-trial.md`, the request shapes with every token cut).
The Mac's and Windows' carriers have no `createTeamsEvent`: the route leaves
such a create for the box (`LEAVE_MS`), then fails it with `wait: 'unsupported'`.

`OwaCarrier.createTeamsEvent` (owa/carrier.ts), from the live account:

1. `GetFolder` of the distinguished `calendar`: its folder id (`ews.calendarFolder`).
2. `POST <landed origin>/outlookgatewayb2/graphql`, the page's own GraphQL
   gateway (`OwaPage.graph`), one operation `createOnlineMeeting {mailboxId,
   calendarId, providerType: 'TeamsForBusiness', providerAdditionalProperties:
   [{meetingType: 'Scheduled'}]}` (`ews.onlineMeeting`). It answers the join
   link and three `providerProperties`: `links.shortJoinUrl`
   (`teams.microsoft.com/meet/<id>?p=<passcode>`), `links.update` (Teams'
   scheduler) and `links.options` (`ews.meetingOf`). The meeting has no time
   and no people. The gateway took the carrier's own kept `service.svc`
   headers; the page itself signs it with a token of another audience, which
   is not needed.
3. `service.svc?action=CreateCalendarEvent` at `V2018_01_08`
   (`ews.createTeamsEvent`): the `CalendarItem` with `IsOnlineMeeting`,
   `OnlineMeetingProvider: 'TeamsForBusiness'`, `OnlineMeeting` (the join link,
   `links.update`, `links.options`) and the two extended properties the page
   sets (`SchedulingServiceUpdateUrl`, `SchedulingServiceMeetingOptionsUrl`,
   property set `00020329-…`), the body his notes as HTML, invitations sent as
   `createEvent`'s are. Exchange writes the join block (the links, dial-in,
   Meeting options) into the body itself.

The link reported is the short one, else the long one. A failed gateway call,
or Exchange's named refusal of the event with the meeting, makes the meeting
without it (`createEvent`) and answers `refused` with the words; a sign-in that
ended stops both; an unclear end of `CreateCalendarEvent` is thrown, never made
twice. A move (`UpdateItem` of start and end) kept the join block and
`IsOnlineMeeting` on the trial's dummy; a delete took the event off. Deleting
the event leaves the Teams meeting at Microsoft, with no one invited to it.

`withAddin` (addin/carrier.ts) passes the route the desktop carrier's own
`updateEvent`, `cancelEvent`, `busyIn` and `createTeamsEvent`. Before this it
passed none of them, so on the box every move, cancel and checked booking
would have waited two minutes and failed as unsupported.

## Excel behind the grid

`ExcelHelper` (excel.ts) holds each watched block's cells and hash
(work-kit's `hashCells`: formula, else value):

- **A write** reads the cells again first (the safety re-read). With a
  `base` that no longer matches, it answers `conflict` and writes nothing.
  Otherwise it logs what the cells held to `work_office_undo` (the newest
  100 per workbook), writes the block in one call, and reads it back: Excel
  types what it is given, so its copy is the truth. Writes, undos and the
  safety pass's re-reads run one at a time per workbook, so the pass never
  takes the helper's own write for someone else's.
- **His typing** from the grid is typed first (work-sheets.md "Typed
  words"); a cell that is text goes behind Excel's apostrophe, which Excel
  keeps as no character, so `007` and `3/4` are not made a number or a date.
- **Single cells** (`writeCells`, used by the grid, accepted suggestions and
  `SheetSource.write`) are written alone, or as one block only when they
  fill it, so the cells between are never written back as a read gave them.
  A date read from Excel comes back as ISO text and is written back as a
  date. Across sheets or cells it is not all-or-nothing: a cell that
  changed between the check and its own write stops there with
  `conflict`.
- **Undo** puts the old contents back only while the cells still hash to
  what the write left. Excel's own undo does not cover scripted writes.
- **The safety pass** (every 15 s while anything is watched) reads each
  watched block again. AppleScript reports no changes, so on the Mac this
  pass is the main loop. Someone else's change arrives as a re-read block
  (`by: 'excel'`). A changed cell turns its pending suggestion `conflict`.
  A block whose rows moved by one to ten (a row inserted in Teams;
  `shiftOf`) orphans every suggestion on the workbook. The helper's own
  writes reach watchers as `by: 'tempcode'`.
- `source(book)` is the workbook as work-kit's `SheetSource`, with
  `formulas: 'store'`. Sheets are named by their tab names.

**In the sheet canvas.** `heldOf` (sheets/held.ts) maps a source `{at:
'microsoft', app: 'excel'}` to `{at: 'excel'}`, and the sheets pillar asks
`grid.ts`:

- `load` gets a Univer snapshot read from Excel. Each sheet's id is its tab
  name, and a big sheet loads only as far as one read reaches (50,000
  cells).
- Someone else's change heard on the safety pass, and every write this host
  makes to the workbook wherever it lands, moves the workbook's `rev`. Each
  canvas item is told once (one listener per item) through `announce`, and
  `since` answers `reload`: Excel gives cells, not mutations. An edit that
  meets a change the pass has not seen yet moves the rev too, so the grid
  reloads rather than retrying.
- `edit` writes the grid's cell contents through the helper and refuses
  formatting and rows or columns, as for an opened package. The view says
  `store: 'package'`, so the canvas treats it the same way, with `reach`
  offering the switch to Excel.
- Accepting a suggestion writes it only while its cell holds what the agent
  saw.
- History, compare and restore say Excel keeps them.
- The switch brings Excel forward (`work.sheets.switch`).
- Only the host that has Excel serves the item.

**The trigger source.** For a routine's `file` trigger on an Excel source,
the pillar fires when the safety pass hears someone else's change.

## Testing

On the box, everything runs against `FakeOffice`. The add-in's proof
(`addin/addin.test.ts`) runs the relay route on a real listener, main's link
to it, and `addins/office/core.js` itself in a node sandbox against
`FakeExcelHost`, a stub Office.js in the shapes Microsoft documents, over
real sockets: pairing, every refusal, a range read and write, a stale
write's conflict, a change heard within a second, the fall back to the
desktop carrier, and a removed key. `AddinRow.dom.test.tsx` covers the
Settings row. That covers the tools,
the held acts (`tools.test.ts`: every verb that sends answers a held act,
and Outlook sends nothing), the helper (`excel.test.ts`), the canvas path
(`grid.test.ts`), the route with a LifeOS in memory (`route.test.ts`) and
the wire (`index.test.ts`). `mac.test.ts` runs each JXA script in a node
sandbox against stand-ins for Excel's and Outlook's objects, and the carrier
against a recorded osascript. `owa/owa.test.ts` runs the Outlook on the web carrier
through the box's real Chromium against a stand-in in Outlook's shapes
(`owa/fixture.ts`: its page signs its first call with a bearer token and the
canary, its `service.svc` checks every `__type` and answers as Exchange
does): who is signed in, a formatted send read back from Sent, the route end
to end, booking, an invitation by UID and its answer, a session that ends,
a quiet meeting read as busy time, moved and called off, and a meet booking
through the route and the page (a taken time writes nothing, a free one is
made and checked live). `owa/ews.test.ts` holds the request bodies of the
meeting acts (`UpdateItem`, `CancelCalendarItem`, `DeleteItem`, `GetItem`,
the view's free/busy field, a quiet create) in EWS's documented shapes, and
the carrier's choices between them against a recorded page (who is told,
gone is done, a recurring or someone else's meeting refused).
`route.test.ts` runs meet's acts on the route: the check free and taken, a
move that passes by its own time, a cancel, quiet, a Teams meeting made
with its link or without it, the journal's replay of each, a carrier that is down, and the Mac's and
Windows' words, `wait` on each failure that may go later, and the wake
(a change LifeOS pushes sends the mail at once; a wake during a pass runs
one more). `FakeOffice` is the proof seam: `down()` (a sign-in ended, or
`'not-running'`) and `up()`, `addBusy`, `teamsRefuses`, and `updates` and
`cancels` beside `calendar` and `log`. `owa/teams.test.ts` holds the Teams
requests in the shapes the trial recorded and the carrier's way through each
failure, and `withAddin` passing the meeting acts on; `owa.test.ts` makes a
Teams meeting through a real page against the stand-in's gateway.

Office as a renderer: `render.test.ts` runs the five converters over a drawing `FakeOffice` through the real
job runner (the copy, the options, each refusal, the press, two runners whose link passes
`work.formats.convert`'s own request schema, a shared file, the 64 MiB cap), the Windows carrier's render
verbs over a stand-in helper, and the Mac's over a recorded osascript with its scripts in a sandbox.
`com/rig.test.ts` runs the render verbs on the recorded COM surface (each app's open, export and close as
Microsoft documents them, a created app quit after, busy, not open, not installed).

Windows: `com/carrier.test.ts` runs the carrier's wire against a stand-in
helper (each verb's request, refusals and busy codes, the allowed state, a
helper that cannot start, stops, hangs or never says ready, Excel's events
area by area and the watch after a restart); `com/helper.test.ts` holds the
string to the C# file and the compile to Windows' csc. `com/rig.test.ts` is
the tool set's contract on Windows, opt in: the real `tc-office.exe` built
in the rig with the recorded COM surface (`RecordedCom.cs`: Excel, Word,
PowerPoint and Outlook in Microsoft's documented shapes, with their quirks:
1-based blocks, a single cell as a scalar, null formats over mixed cells,
error cells as Int32, an unknown member, a closed app, a busy app, the
guard, SheetChange, AfterRemoteChange), driven over the rig's SSH by the real carrier, tools,
held acts and Excel helper: reads and writes, a stale write's conflict,
suggestions on a shared workbook, an older Excel, a typed change heard at
once and never our own, a co-author's merge heard by its workbook, busy, not open and not installed, the switch,
tracked changes in Word, slide text, mail listed and read, every send verb
held with nothing sent, a formatted send and a reply through execute, a
draft, an invitation, an answer by UID with a comment, the guard; and the
shipped `tc-office.exe` on a Windows with no Office. Run it with
`native/tc-office-win/build-in-rig.sh m44`, then `TC_OFFICE_RIG=m44
NODE_ENV=test bunx vitest run src/main/server/work/office/com/rig.test.ts`.
Through sshd it needs Git Bash's pipes between (`cat | helper | cat`): sshd
hands a program one synchronous handle for stdin and stdout, and a read
waiting on it holds every write back. Node gives the helper two pipes.

## Not proven

**The Windows helper and a held change**: `TcOffice.cs` receives a press's `WriteBound` (the count and each holding
paragraph or box) and does not check it; the host's own fresh read just before the call is the last check there.

**A held change pressed on a Mac** (office/mac.ts): Word's find and replace now sets every flag of his last Find
(case on; whole word, wildcards, sounds like, all word forms and format off), clears its formatting, doubles each
`^` in what it finds and what it writes so `^c`, `^&` and `^p` are words, not codes, and reads back the text to
answer how many places took the change (-1 when the new words hold the old and a different result cannot be
counted: the press then says Word changed it otherwise than shown). PowerPoint's replaces through its own `replace`
on each box's text range, as the Windows helper's `TextRange.Replace` does, so a box's runs keep their formatting.
Both are written as the Windows helper does them and tested only as script text against stand-ins
(`mac.test.ts`): **neither has run in a real Word or PowerPoint**, and the dictionary names they use
(`clearFormatting`, the find flags, `replace` with `findWhat`, `replaceWhat`, `after`, a hit's `offset` and
`length`) are from the dictionaries, not from a live run.

**Presenting in PowerPoint**: offered on his Mac alone. **His Mac** (PowerPoint 16.115.1, the Mac App Store
build; `.temp-code/plans/landed/slides-mac-powerpoint-report.md`): from shut, `present` starts PowerPoint and shows
slide 1 full screen in front in 8 to 10 s, a key moves it on, a second press reuses the open deck, a missing file is
said plainly, the deck stays saved, and the same PowerPoint was still running three minutes on. The first run's
"PowerPoint quit by itself 13 to 67 s into the show" was TempCode's own process guard (processGuard.ts): an app
that `open` starts from an agent's shell inherits that thread's marks, has no parent, and is ended as the thread's
orphan at the call's end or 60 s later. The installed app's own `open` carries no thread's mark, so his PowerPoint
is nobody's orphan; **a TempCode started from an agent's shell (a dev or preview instance in a proof) still has its
Office apps swept this way**. Not shown: a show left untouched for three minutes (his own key ended the proof's
show 70 s in), and a deck in his OneDrive rather than a local folder. **The box's Windows VM**
(`.temp-code/plans/landed/SLD679-powerpoint-proof.md`, part D): eight steps pass after two fixes found there (the
show is brought forward by joining the input of the window in front, since `SlideShowWindow.HWND` does not exist
through IDispatch; a saved deck is marked saved again after the settings' writes); not offered there because the
show runs on the VM's screen, which he is not at. A Windows PC: unrun.

**Office as a renderer**: on his Mac (run 2026-11-23, Office 16.115, the report above): Excel's PDF passes (a
5-row sheet came back as a 1-page PDF in 1.6 s, no prompt, the container's copy gone after); **PowerPoint's three
fail**: JXA hands the standard `save` its `as` format as text, PowerPoint ignores it and writes a .pptx at the
output's path (the carrier then answers as if it had worked), PNG makes no folder, and the dictionary has no `save
as MP4` (it is `save as movie`; a video's size is the deck's `save as movie settings`, its length each slide's
`advance time`). The same save written as AppleScript made a true 3-page PDF by hand; that fix
(`landed/SLD9-mac/mac3/out/fix.diff`) has not run through the carrier. Word's PDF: unrun (Word was another job's).
A render opens the copy in a window of his app for its length, and may leave `input.xlsx` in the app's recent
files; on a Windows PC, none; in the VM, `ctx.convert` through the box's own service (the proof drove this branch's
converters and carrier through a job runner of its own, since the box runs its deployed build), a dialog's
and `busy` against a real dialog. One long render holds the VM's helper link and its one Office thread for its length,
so an `office_*` call there waits behind it with no word, and a cancel is seen only between chunks. Before the Mac's
proof: PowerPoint for Mac's `save as MP4` may export in the background, so the script may close the deck before the
file is done (poll the file as Windows polls `CreateVideoStatus`); osascript's 100 s limit ends a long save, and the
folder is then removed under a copy still open in his app; `open` shows the copy in a window in front of him; and the
PNG is sized up by `sips` from PowerPoint's own export size, so a 1920 picture may be soft.

**Windows**: nothing has run against real Office on Windows (the rig has
none, by the owner's choice). The recorded surface follows Microsoft's
documentation, not a recording of real Office. Unproven: the COM member
names and argument shapes against real Excel, Word, PowerPoint and Outlook
(the checklist in landed/M44.md runs them); `ComEventsHelper` sinking
Excel's events late-bound, the event ids read from class info, and
`AfterRemoteChange` firing for a co-author's merge; `Respond` with no dialog returning a reply to send; the guard's
answer on a PC with no antivirus (it may prompt, and the call then waits
out its two minutes); bringing a window forward from a background process;
a locked-down PC that refuses an unsigned exe in %TEMP% (AppLocker), where
the helper would have to ship signed beside the app; the helper compiled
by TempCode itself on Windows (the rig compiled it with the same command
over SSH).

**Outlook on the web**: proven live on 2026-11-20 (the master thread, with
his own sign-in, lphale@purdue.edu, on the box): reads. `GetOwaUserConfiguration`
names him, `FindItem` on Sent and the Inbox and a `CalendarPageView` (20
events) parse. The real page signs its calls with `authorization`,
`x-anchormailbox`, `x-req-source`, `x-owa-hosted-ux`, `x-owa-sessionid` and
`prefer`, and has no `X-OWA-CANARY` cookie. The first live run failed
because the page now lands on `outlook.cloud.microsoft`, an origin the
carrier did not yet accept; the landed-origin rule above fixes that, and
the stand-in's redirect test (`owa.test.ts`) holds it. Not proven live: a
send (`CreateItem` with `SendAndSaveCopy`), a reply or forward, booking an
event, an answer to an invitation, and whether `FindItem` returns
`calendar:UID` for `eventByUid`.

**Meet's acts on Outlook on the web** (moves, cancels, the live check,
quiet): run live on 2026-12-07 on dummies with no people
(.temp-code/plans/landed/F-meet-teams.md): `UpdateItem` of start and end
(`SetItemField`'s `Path` as sent, `SendToNone`), `DeleteItem` into Deleted
Items, `GetItem` with the kind, organiser and people, a checked create and a
checked move through the route, and the view's id of an item equal to the id
its create gave. That run found three JSON names that differ from EWS's XML,
now read: the view goes under `Paging` (under `CalendarView` the window was
ignored and 24 items of any dates came back, so the live check read the wrong
items), free/busy comes back as `FreeBusyType` and his part as `ResponseType`
(`LegacyFreeBusyStatus` and `MyResponseType` are still read where given). Not
proven live: `CancelCalendarItem` (a meeting with people), an update that
tells people, the update's send mode under its two names, and a recurring
meeting. A name Exchange refuses fails
the act in words with nothing written. Sources: Microsoft's
[UpdateItem](https://learn.microsoft.com/en-us/exchange/client-developer/web-service-reference/updateitem),
[Update appointments and meetings by using EWS](https://learn.microsoft.com/en-us/exchange/client-developer/exchange-web-services/how-to-update-appointments-and-meetings-by-using-ews-in-exchange),
[Delete appointments and cancel meetings by using EWS](https://learn.microsoft.com/en-us/exchange/client-developer/exchange-web-services/how-to-delete-appointments-and-cancel-meetings-by-using-ews-in-exchange),
[CancelCalendarItem](https://learn.microsoft.com/en-us/exchange/client-developer/web-service-reference/cancelcalendaritem),
[LegacyFreeBusyStatus](https://learn.microsoft.com/en-us/exchange/client-developer/web-service-reference/legacyfreebusystatus).
**A Teams meeting**: the trial made, moved and deleted dummies with no people
(`.temp-code/plans/meet/teams-trial.md`). Not proven: an invitation to real
people (by rule none was sent), so whether they get the join block is
Exchange's word, not seen; whether Exchange tells Teams' scheduler of a move;
a tenant or user with Teams meetings turned off (the carrier makes the meeting
without its link then, from the gateway's error).

None of this has run against real Excel or Outlook. The add-in has not run
in any real Office host: its live test, with the sideload steps, is in the
plan's landed/M29.md. Also unproven for the add-in: Office.js's real
answers (the stub follows the docs), the pane's CSP and framing on Office on
the web, the public address (the tunnel's rule is the owner's step), Word
and PowerPoint, and Office on the web inside our window. The test is written out
in M28.md, "The live test". It needs his one click per app. Also unproven:

- Outlook mail and calendar on the Mac at all: the owner's Mac runs New
  Outlook, which answers no scripts (above);
- Word and PowerPoint, which were not installed;
- a reply through the route, which does not thread under the original: the
  route sends it as a new mail with its subject;
- someone else's change outside the block watched when the workbook was
  first followed (rows added below it by a co-author): the watch is not
  widened until Work is turned off and on. The host's own writes move the
  rev wherever they land.
