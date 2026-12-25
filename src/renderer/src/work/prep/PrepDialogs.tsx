import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { PREP_NOTES_MAX, prepFold, type PrepAddedPerson, type PrepPage } from "@shared/contract-work-prep";
import { DialogFooter, ErrorLine } from "../../chrome/ConfirmDialog";
import { Search } from "../../chrome/icons";
import { Modal, ModalBody, useModalClose } from "../../chrome/Modal";
import { BusyLabel, Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import { GroupInput, InputGroup } from "../../components/ui/input";
import { Progress } from "../../components/ui/progress";
import { Bone, Bones } from "../../components/bones";
import { Spinner } from "../../components/ui/spinner";
import { Textarea } from "../../components/ui/textarea";
import { TruncateTip, useTruncated } from "../../components/tip";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../components/ui/tooltip";
import { modOrCtrl } from "../../lib/keys";
import { workErrorWords } from "../../lib/workErrorWords";
import { hostInLine, useTranscriberSetUp } from "../meetings/setUp";
import { useSessionMetaValue, useWanted } from "../../lib/tcserver/store";
import { choose, workViewNow } from "../../lib/workSwitch";
import { Face } from "../mail/face";
import { findPeople, pictureOf, type DirectoryPerson } from "../people/model";
import { useLifeosQuery, type LifeosQuery, type LifeosSession } from "../shell/lifeos";
import { downOf } from "../shell/lifeosDown";
import { DownLine } from "../shell/DownLine";
import { dropNotes, followUpFromFile, followUpPrep, heldNotes, holdNotes, keepPrepNotes, loadPrep, notesDocPrep, NotesChanged, openNotesDoc, setPrepPeople } from "./data";
import { addedKey, fileNotes, namesInvitee, NOTES_FILE_ACCEPT, pickable, returnPicks, samePeople, threadStopped, uploadPercent } from "./model";

/**
 * The page's dialogs (docs/agents/work-prep.md "Dialogs"), a chunk of their
 * own so the page's first paint carries neither.
 */

/**
 * Add people: the sector's people from LifeOS, searched and ticked, kept with
 * the page for the series. A calendar that lists no attendees (Teams, an ICS
 * feed) leaves a page with no one on it; this is how he says who is coming.
 */
export function AddPeopleDialog({ env, lifeos, page, faces, onClose }: { env: string; lifeos: LifeosSession; page: PrepPage; faces: ReadonlyMap<string, string>; onClose: () => void }) {
  const [pending, setPending] = useState(false);
  const directory = useLifeosQuery<DirectoryPerson[]>(lifeos, "people:directory", { sector: page.sector });
  // The session dropped while the dialog was open: its line, with the rule's press, in the directory's failure's place.
  const down = downOf(lifeos) ? <DownLine session={lifeos} /> : undefined;
  return (
    <Modal onClose={onClose} title="Add people" size="sm" busy={pending} data-prep-dialog="people">
      <PeopleForm env={env} directory={directory} page={page} faces={faces} onClose={onClose} pending={pending} setPending={setPending} down={down} />
    </Modal>
  );
}

/** The dialog's inside, over a directory read handed to it: the preview draws it as the app does. `search`: what the field starts with. */
export function PeopleForm({
  env,
  directory,
  page,
  faces,
  onClose,
  pending,
  setPending,
  search = "",
  down,
}: {
  env: string;
  directory: LifeosQuery<DirectoryPerson[]>;
  page: PrepPage;
  faces: ReadonlyMap<string, string>;
  onClose: () => void;
  pending: boolean;
  setPending: (p: boolean) => void;
  search?: string;
  /** The session's line while it is down (`DownLine`), said in place of the directory's failure. */
  down?: ReactNode;
}) {
  const close = useModalClose();
  const [query, setQuery] = useState(search);
  const [picked, setPicked] = useState<PrepAddedPerson[]>(page.doc.people);
  const [error, setError] = useState<string | null>(null);
  const rows = directory.status === "ready" ? directory.value : null;
  // Everyone who can be ticked: those already added (a name he typed among them), then the sector's people not on the event itself.
  // A name he typed and added stays in the list, ticked, though he may untick it again: so the list remembers every pick of this sitting.
  const [named, setNamed] = useState<PrepAddedPerson[]>([]);
  const all = useMemo(() => pickable(page, rows ?? [], named), [page, rows, named]);
  const shown = useMemo(() => {
    const kept = new Set(findPeople(all.map((p) => ({ _id: addedKey(p), name: p.name, emails: p.address ? [p.address] : [] })), query).map((p) => p._id));
    return all.filter((p) => kept.has(addedKey(p)));
  }, [all, query]);
  const ticked = new Set(picked.map(addedKey));
  // While Save is on its way the list holds still: a tick made after the request left would show and never be kept.
  const toggle = (person: PrepAddedPerson) => {
    if (!pending) setPicked((now) => (now.some((p) => addedKey(p) === addedKey(person)) ? now.filter((p) => addedKey(p) !== addedKey(person)) : [...now, person]));
  };
  const typed = query.trim();
  // A name he may add: not one the list already holds, and not someone the calendar lists, typed by their name or their address.
  // The list's own person, typed by their whole name or address, is theirs to tick: a second row by name would be the same person twice.
  const typedKey = prepFold(typed);
  const canName = typed.length > 0 && !all.some((p) => prepFold(p.name) === typedKey || (p.address ? prepFold(p.address) === typedKey : false)) && !namesInvitee(typed, page);
  const addNamed = () => {
    if (pending) return;
    const person = { name: typed };
    setNamed((now) => [...now, person]);
    setPicked((now) => [...now, person]);
    setQuery("");
  };

  const submit = () => {
    setError(null);
    setPending(true);
    setPrepPeople(env, page.workspaceId, page.event.id, picked).then(
      () => {
        setPending(false);
        close ? close(onClose) : onClose();
      },
      (err: unknown) => {
        setPending(false);
        setError(workErrorWords(err) || "The host did not answer");
      },
    );
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <ModalBody className="gap-3">
        <InputGroup role="search" leading={<Search />}>
          <GroupInput
            aria-label="Search people"
            placeholder="Search"
            value={query}
            // Read only, not disabled, while Save is on its way: the caret keeps its place if the host refuses.
            readOnly={pending}
            onChange={(e) => setQuery(e.currentTarget.value)}
            // Return in the search never saves. It adds the typed name when the list has no one for it, and ticks the one person it shows.
            onKeyDown={(e) => {
              if (e.key !== "Enter") return;
              e.preventDefault();
              const does = returnPicks(typed, shown.length, canName);
              if (does === "name") addNamed();
              else if (does === "tick") toggle(shown[0]!);
            }}
            autoComplete="off"
            spellCheck={false}
          />
        </InputGroup>
        {/* A fixed height, so the dialog holds still while the list narrows. */}
        <div role="group" aria-label="People" className="-mx-2 h-64 overflow-x-hidden overflow-y-auto">
          {shown.map((person) => {
            const key = addedKey(person);
            return <PickRow key={key} person={person} rowKey={key} ticked={ticked.has(key)} pending={pending} picture={person.address ? pictureOf([person.address], faces) : undefined} onToggle={() => toggle(person)} />;
          })}
          {/* The directory is still on its way: its bones stand under whoever is already added, so a list half read never looks whole. */}
          {directory.status === "loading" ? <ListBones /> : null}
          {rows && !shown.length && !canName ? <p className="px-2 py-1.5 text-[13px] text-muted-foreground">{typed ? "No matches" : "No people in this job yet"}</p> : null}
          {canName ? (
            <div className="flex h-8 items-center px-0.5">
              <Button variant="ghost" size="xs" disabled={pending} onClick={addNamed}>
                Add “{typed}” by name
              </Button>
            </div>
          ) : null}
        </div>
        {down}
        <ErrorLine error={error ?? (directory.status === "failed" && !down ? `People did not load: ${directory.error}` : null)} />
      </ModalBody>
      {/* Save is for a change: with the same people ticked as the page keeps, there is nothing to save. */}
      <DialogFooter onCancel={onClose} confirmLabel="Save" pending={pending} disabled={samePeople(picked, page.doc.people)} />
    </form>
  );
}

/** The directory's people while it is read: names and addresses of the lengths real ones run to. */
const SAMPLE_PICKS = [
  { name: "Dana Lee", address: "dana@starboard.games" },
  { name: "Omar Haddad", address: "omar.haddad@starboard.games" },
  { name: "Priya Raman", address: "priya@starboard.games" },
  { name: "Lucas Brandt", address: "lucas.b@starboard.games" },
];

/** The directory's bones: `PickRow`'s box written out from a sample, since the row itself measures its words and takes a tooltip. */
function ListBones() {
  return (
    <Bones label="Loading people">
      {SAMPLE_PICKS.map((person) => (
        <div key={person.name} className="flex min-h-8 items-center gap-2 px-2 py-1 text-[13px]">
          <Bone className="size-4 rounded-[4px]" />
          <Bone className="size-6 rounded-full" />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate leading-5 text-foreground">{person.name}</span>
            <span className="truncate text-xs leading-4 text-muted-foreground">{person.address}</span>
          </span>
        </div>
      ))}
    </Bones>
  );
}

/**
 * Notes: what he typed or pasted of the meeting, or a recording or transcript
 * of it. Follow up keeps them and starts the thread that turns them into
 * tasks and a mail draft. Closing the dialog any other way keeps what he
 * typed too, so nothing typed is lost and the header's verb becomes Follow up.
 */
export function NotesDialog({ env, page, onClose }: { env: string; page: PrepPage; onClose: () => void }) {
  const { workspaceId } = page;
  const eventId = page.event.id;
  // A sitting whose save did not go through opens again on what he typed, with why.
  const unsaved = heldNotes(workspaceId, eventId);
  const before = page.doc.notes?.text ?? "";
  const [text, setText] = useState(unsaved?.text ?? before);
  const [pending, setPending] = useState<"follow" | "document" | "close" | null>(null);
  const [upload, setUpload] = useState<{ name: string; progress: { sent: number; total: number } | null } | null>(null);
  const [error, setError] = useState<string | null>(unsaved?.error ?? null);
  // What the host holds: a change from it is what a close has to keep.
  const kept = useRef(before);
  const changed = () => text.trim() !== kept.current.trim();
  // A follow-up thread this window holds and knows has stopped is not waited on, as from the header's verb.
  useWanted([page.followSessionId]);
  const restart = threadStopped(page.followSessionId, useSessionMetaValue(page.followSessionId, (meta) => meta.status));
  // The host keeps 60,000 characters of notes; a pasted transcript can run past that, and belongs in the file route.
  const tooLong = () => text.trim().length > PREP_NOTES_MAX;
  const keep = async () => {
    if (!changed()) return;
    if (tooLong()) throw new Error(TOO_LONG);
    try {
      await keepPrepNotes(env, workspaceId, eventId, text, { base: kept.current });
    } catch (err) {
      // Another window kept other words: his stay in the field, and a second save is his choice to put them in place.
      if (err instanceof NotesChanged) kept.current = err.now;
      throw err;
    }
    kept.current = text;
    dropNotes(workspaceId, eventId);
  };
  // Its reasons name the meeting's computer ("the box"), as the page's do.
  const host = hostInLine(env);
  const named = host ? { host } : {};
  // The host's own refusal behind the line: a recording it cannot transcribe offers the way to set that up.
  const [cause, setCause] = useState<unknown>(null);
  const setUp = useTranscriberSetUp(env, error ? cause : null);
  const failed = (err: unknown) => {
    const why = workErrorWords(err, named) || "The host did not answer";
    setPending(null);
    setUpload(null);
    setCause(err);
    setError(why);
    return why;
  };
  /** Keeps what he typed, then runs the follow-up (or makes the document); a failure is the dialog's own line. */
  const run = (work: () => Promise<unknown>, done: () => void, kind: "follow" | "document" = "follow") => {
    setError(null);
    setPending(kind);
    keep()
      .then(work)
      .then(() => {
        setPending(null);
        void loadPrep(env, workspaceId, eventId);
        done();
      }, failed);
  };
  /**
   * Cancel and the footer's close: what he typed is kept first, and the dialog leaves only once the host has it. A
   * save the host refuses keeps the dialog open on his words, with why.
   */
  const saveThenClose = (done: () => void) => {
    if (!changed()) return done();
    setError(null);
    setPending("close");
    keep().then(() => {
      setPending(null);
      done();
    }, failed);
  };
  /**
   * Escape, the backdrop and the corner's close leave at once (the shell plays their exit first). What he typed is
   * sent then; if the host does not take it, it is held for this meeting and the dialog opens again on it.
   */
  const sendLate = (typed: string) =>
    // Notes too long to keep are not sent to be refused in the host's words: they are held, and the dialog says why in its own.
    void (typed.trim().length > PREP_NOTES_MAX ? Promise.reject(new Error(TOO_LONG)) : keepPrepNotes(env, workspaceId, eventId, typed, { base: kept.current })).then(
      () => dropNotes(workspaceId, eventId),
      (err: unknown) => {
        holdNotes(workspaceId, eventId, typed, err instanceof Error && err.message === TOO_LONG ? TOO_LONG : err instanceof NotesChanged ? err.message : `The notes were not kept: ${workErrorWords(err, named) || "the host did not answer"}`);
        reopenNotes.current?.(workspaceId, eventId);
      },
    );
  const left = useRef(false);
  const closed = () => {
    if (changed()) sendLate(text);
    left.current = true;
    onClose();
  };
  // The page can go from under the dialog (he opens another view, or another meeting) with no close of its own: what
  // he typed is sent then as a close sends it, and held for this meeting's page if the host does not take it.
  const latest = useRef(text);
  useEffect(() => void (latest.current = text));
  useEffect(
    () => () => {
      if (!left.current && latest.current.trim() !== kept.current.trim()) sendLate(latest.current);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the dialog is one meeting's for its whole life (it is keyed by the event)
    [],
  );
  return (
    <Modal onClose={closed} title="Notes" size="md" busy={pending !== null} data-prep-dialog="notes">
      <NotesForm
        text={text}
        setText={setText}
        pending={pending}
        upload={upload}
        error={error}
        {...(setUp ? { onSetUp: setUp } : {})}
        onCancel={saveThenClose}
        onClose={onClose}
        // His notes document or a recording the page holds are notes too: Follow up needs no typed words beside them.
        files={fileNotes(page)}
        onFollowUp={(done) => run(() => followUpPrep(env, workspaceId, eventId, restart), done)}
        onFile={(file, done) => {
          setUpload({ name: file.name, progress: null });
          run(() => followUpFromFile(env, workspaceId, eventId, file, { onProgress: (progress) => setUpload({ name: file.name, progress }), restart, typed: text }), done);
        }}
        // The document is his to write in: it opens in a Files tab of this meeting's own workspace, dated by the meeting's day, and the page keeps it as the notes.
        onDocument={(done) => {
          // The press's own number: if he goes somewhere while the host makes it, it waits on the page's Notes row.
          const chosen = { mine: choose(), before: workViewNow() };
          run(async () => openNotesDoc(env, workspaceId, await notesDocPrep(env, workspaceId, eventId, page.event.startsAt), chosen), done, "document");
        }}
      />
    </Modal>
  );
}

const TOO_LONG = `These notes are too long to keep (${PREP_NOTES_MAX.toLocaleString("en-US")} characters at most). Shorten them, or clear the field and use the transcript file.`;

/** How the page opens the Notes dialog again, for a close whose save failed after the dialog had gone: it is told whose notes they were, and opens only on that meeting's own page. */
export const reopenNotes: { current: ((workspaceId: string, eventId: string) => void) | null } = { current: null };

/** The Notes dialog's inside, holding no call of its own: the preview draws it as the app does. */
export function NotesForm({
  text,
  setText,
  pending,
  upload,
  error,
  onCancel,
  onClose,
  onFollowUp,
  onFile,
  onDocument,
  onSetUp,
  files = false,
}: {
  text: string;
  setText: (text: string) => void;
  /** the work in flight: a follow-up starting (its button spins), the notes document being made (its verb spins), or a close that is keeping his words (Cancel spins) */
  pending: "follow" | "document" | "close" | null;
  upload: { name: string; progress: { sent: number; total: number } | null } | null;
  error: string | null;
  /** Cancel: keep what he typed, then `done` */
  onCancel: (done: () => void) => void;
  /** the page's own close, run once the dialog's exit has played */
  onClose: () => void;
  onFollowUp: (done: () => void) => void;
  onFile: (file: File, done: () => void) => void;
  onDocument: (done: () => void) => void;
  /** the page already holds a file of the notes, so Follow up needs no words in the field */
  files?: boolean;
  /** Open Settings under the error line, for a recording its computer cannot transcribe, where this window may set it up */
  onSetUp?: () => void;
}) {
  const close = useModalClose();
  const input = useRef<HTMLInputElement>(null);
  const empty = !text.trim() && !files;
  const busy = pending !== null;
  // The work is done by the time this runs: the shell plays its exit, then the page forgets the dialog, so it can open again.
  const done = () => (close ? close(onClose) : onClose());
  const submit = () => {
    if (!empty && !busy) onFollowUp(done);
  };
  const percent = upload ? uploadPercent(upload.progress) : null;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      // ⌘↩ follows up from inside the field, where ↩ is a new line.
      onKeyDown={(e) => {
        if (e.key === "Enter" && modOrCtrl(e)) {
          e.preventDefault();
          submit();
        }
      }}
    >
      <ModalBody className="gap-2">
        <Textarea
          aria-label="Notes"
          placeholder="What was said, what was decided, what is still open"
          value={text}
          disabled={busy}
          onChange={(e) => setText(e.currentTarget.value)}
          // A fixed height that scrolls: the dialog holds still as he types or pastes a page of notes.
          className="field-sizing-fixed h-72 resize-none overflow-x-hidden overflow-y-auto text-sm leading-[22px]"
        />
        {/* The other ways in: a recording or the transcript Teams or Zoom wrote, read on the workspace's own host; or a document of the job's Meeting notes template. */}
        <div className="flex min-h-6 items-center text-xs text-muted-foreground">
          {upload ? (
            // The file's name gives way; how far it is never does. A bar once the size is known, a spinner until then.
            <Progress value={percent} aria-label={`Uploading ${upload.name}`} className="w-full items-center gap-x-2 gap-y-1">
              <span className="flex min-w-0 flex-1 items-center gap-1.5">
                {percent === null ? <Spinner aria-hidden className="size-3 shrink-0" /> : null}
                <TruncateTip text={`Uploading ${upload.name}`}>
                  <span className="min-w-0 truncate">Uploading {upload.name}</span>
                </TruncateTip>
              </span>
              {percent !== null ? <span className="shrink-0 tabular-nums">{percent}%</span> : null}
            </Progress>
          ) : (
            <span className="-ms-2 flex flex-wrap items-center gap-x-1">
              <Button variant="ghost" size="xs" className="font-normal text-muted-foreground" disabled={busy} onClick={() => input.current?.click()}>
                Use a recording or transcript
              </Button>
              <Button variant="ghost" size="xs" className="font-normal text-muted-foreground" disabled={busy} onClick={() => onDocument(done)}>
                Write in a document
              </Button>
              {/* Beside the verb he pressed, not inside it: the resting verb keeps no room for a spinner, so it starts where the one before it ends. */}
              {pending === "document" ? <Spinner role="status" aria-label="Making the notes document" className="size-3 shrink-0" /> : null}
            </span>
          )}
          <input
            ref={input}
            type="file"
            hidden
            aria-label="A recording or transcript"
            accept={NOTES_FILE_ACCEPT}
            onChange={(e) => {
              const file = e.currentTarget.files?.[0];
              e.currentTarget.value = "";
              if (file) onFile(file, done);
            }}
          />
        </div>
        <ErrorLine error={error} />
        {error && onSetUp ? (
          <div>
            <Button type="button" variant="ghost" size="xs" className="-ms-2 -mt-1" onClick={onSetUp}>
              Open Settings
            </Button>
          </div>
        ) : null}
      </ModalBody>
      {/* The footer's own shape, with its Cancel a verb of this dialog's: it keeps his words before it closes, and spins while it does. */}
      <DialogFooter confirmLabel="Follow up" pending={pending === "follow" && !upload} busy={busy} disabled={empty}>
        <Button data-dialog-cancel variant="secondary" disabled={busy} onClick={() => onCancel(done)}>
          <BusyLabel busy={pending === "close"} label="Cancel" />
        </Button>
      </DialogFooter>
    </form>
  );
}

/**
 * One person in Add people: the whole row takes the pointer, the box inside it the keyboard. A name or address the
 * row cuts (at 400px every address) is said whole in the row's one tip, on its hover and the box's focus, only while
 * one is cut (People's rule), so two people of one name can be told apart.
 */
function PickRow({ person, rowKey, ticked, pending, picture, onToggle }: { person: PrepAddedPerson; rowKey: string; ticked: boolean; pending: boolean; picture: string | undefined; onToggle(): void }) {
  const address = person.address;
  const { ref: cutRef, cut } = useTruncated(`${person.name}\n${address ?? ""}`);
  return (
    <Tooltip disabled={!cut}>
      <TooltipTrigger
        render={<div data-pick-row={rowKey} className="flex min-h-8 cursor-default items-center gap-2 rounded-md px-2 py-1 text-[13px] transition-colors duration-(--dur-hover) hover:bg-foreground/5" onClick={onToggle} />}
      >
        <Checkbox aria-label={person.name} checked={ticked} disabled={pending} onCheckedChange={onToggle} onClick={(e) => e.stopPropagation()} />
        <Face name={person.name} picture={picture} size="row" />
        {/* The address under the name on its edge (DESIGN "Grounded text"), never 4px after it in a smaller face. */}
        <span ref={cutRef} data-person-words="" className="flex min-w-0 flex-1 flex-col">
          <span className="truncate leading-5 text-foreground">{person.name}</span>
          {address ? <span className="truncate text-xs leading-4 text-muted-foreground">{address}</span> : null}
        </span>
      </TooltipTrigger>
      <TooltipContent side="top" align="start">
        {person.name}
        {address ? <span className="block">{address}</span> : null}
      </TooltipContent>
    </Tooltip>
  );
}
