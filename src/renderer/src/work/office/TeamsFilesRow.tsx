import { useEffect, useState } from "react";
import type { TeamsLibrary, TeamsPlace, TeamsRoot } from "@shared/contract-work-office";
import { Field, FieldRow } from "../../chrome/DialogField";
import { DialogFooter, ErrorLine } from "../../chrome/ConfirmDialog";
import { ModalBody, ModalPanel, useClosingDialog } from "../../chrome/Modal";
import { Region } from "../../components/bones";
import { PageEmpty, PageRow, PageSection } from "../../components/page";
import { SettingSwitch } from "../../components/setting-switch";
import { ChoiceSelect } from "../../components/choice-select";
import { Button } from "../../components/ui/button";
import { Dialog } from "../../components/ui/dialog";
import { Input } from "../../components/ui/input";
import { StatusMark } from "../../components/ui/status";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../components/ui/tooltip";
import type { Link } from "../../lib/connection/link";
import { useHostRead } from "../../lib/connection/hostRead";
import { useLinksMay } from "../../lib/linkMay";
import { NO_ANSWER } from "../../lib/connection/openRead";
import { pickFolder } from "../../lib/fs";
import { RemoteFolderDialog } from "../../chrome/RemoteFolderDialog";
import { nameInLine } from "../../lib/hostWords";
import { workErrorWords } from "../../lib/workErrorWords";
import { nativePlatform } from "../../lib/native";
import { isWebMode } from "../../lib/nativeWeb";
import { ListFilter, useListFilter } from "../../surfaces/settings/parts/ListFilter";
import { SaveMark } from "../../surfaces/settings/parts/SaveMark";
import { useSaved } from "../../surfaces/settings/parts/useSaved";
import { useKeptRetry } from "./keptRetry";
import { ReadFailure } from "../../surfaces/settings/parts/ReadFailure";
import { OpenCue } from "../../surfaces/settings/parts/SettingRow";
import { MoreHorizontal } from "../../chrome/icons";
import { RowsMenu, type MenuRow } from "../../chrome/menuRows";
import { folderRow, libraryTitle } from "./folderNames";

/**
 * Settings → Files, a section a computer (docs/agents/work-teams-files.md "Settings", docs/agents/settings.md "The
 * pages: Work"): the folders on it that Files lists as shared places, "Folders on <computer>", or the Windows VM's,
 * "Folders in the Windows VM" (`vm`: the libraries that lie in the guest). Add folder… stands at the heading's end.
 * Each library OneDrive syncs there is found and on by default; he turns one off, or adds any folder (a network
 * drive's too) and stops listing it. Each library row says where its Office files open, and opens a dialog for that
 * and its web address (a channel's Files → Copy link). This computer's own window edits its list, and so does a window
 * whose key manages that computer (`work.office.filesSetRoots` needs admin: F-default-allow.md row 11), browsing its
 * folders over the link; for any other key the rows are words, and `elsewhere` says where they are changed. A list
 * past eight rows gets a find field.
 */

type Libraries = { libraries: TeamsLibrary[]; roots: TeamsRoot[]; off: string[]; places?: TeamsPlace[] };

/** The row's line when it lists nothing: what OneDrive's folders on this computer (or in its Windows VM) say, where it says. */
export function noneLine(places: readonly TeamsPlace[] | undefined, vm = false): string {
  if (vm) {
    const place = places?.find((p) => p.kind === "vm");
    if (place?.state === "signed-out") return "OneDrive in the Windows VM is not signed in";
    if (place?.state === "reading") return "Reading the Windows VM's folders…";
    if (place?.state === "error") return place.detail ?? "The Windows VM's folders could not be read";
    return "None synced";
  }
  const folders = places?.find((p) => p.kind === "folders");
  if (folders?.state === "no-onedrive") return "OneDrive is not signed in here";
  if (folders?.state === "error") return folders.detail ?? "OneDrive's folders could not be read";
  return "None synced";
}

export { libraryTitle };

/** A folder he added himself: a library the computer did not find. Off folders and found libraries are named by their team. */
const added = (library: TeamsLibrary | null): boolean => !!library && !library.found;

/** His list with one folder's row changed; a row that says nothing more is dropped. */
export function withRoot(roots: readonly TeamsRoot[], folder: string, change: Partial<TeamsRoot> | null): TeamsRoot[] {
  const rest = roots.filter((r) => r.folder !== folder);
  if (change === null) return rest;
  const next: TeamsRoot = { ...roots.find((r) => r.folder === folder), ...change, folder };
  if (!next.off) delete next.off;
  if (!next.web) delete next.web;
  return [...rest, next];
}

/** The switch's words, in its dialog and in search (lib/settings/map.ts `files.copyOut`). */
export const COPY_OUT_TITLE = "Threads may copy files out";
/** A row's line when he turned it off: on, the default, says nothing. */
export const COPY_OUT_OFF_LINE = "Threads may not copy files out";


/** A failure on a computer's folders in his words, naming it: `workErrorWords`, else the act's own line. */
function folderFailure(err: unknown, host: string | undefined, act: string, write = false): string {
  const name = host ? nameInLine(host) : undefined;
  return workErrorWords(err, { host: name, write }) || `${name ? name.charAt(0).toUpperCase() + name.slice(1) : "The computer"} ${act}.`;
}

/** A computer that keeps a Windows VM: its libraries in the guest are a section of their own. */
const keepsVm = (value: Libraries): boolean => value.libraries.some((l) => l.vm) || value.places?.some((p) => p.kind === "vm" && p.state !== "not-set-up") === true;
/** An off folder's section: on a computer that keeps a VM, a path with a drive letter is the guest's; else every off folder is its own. */
const offIn = (folder: string, value: Libraries, vm: boolean): boolean => (keepsVm(value) && /^[A-Za-z]:[\\/]/.test(folder)) === vm;

/** His Retry through the kept line, answered with the read's own promise so the press spins until it settles. */
function retryKept(kept: { press(retry: () => void): void }, retry: () => Promise<void>): Promise<void> {
  let asked: Promise<void> = Promise.resolve();
  kept.press(() => {
    asked = retry();
  });
  return asked;
}

/** What a row's switch does, said once over the list. */
const LISTED_LINE = "On means listed in Files.";
/** A folder he added leaves the list from its menu: one press, nothing on disk changes, Add folder… brings it back. */
const FOLDER_MENU: MenuRow[] = [{ kind: "item", id: "stop", label: "Stop listing" }];

/** The way most libraries' Office files open; none when two ways tie with no majority. */
export function mostOpens(modes: readonly OpensIn[]): OpensIn | undefined {
  const live = modes.filter((m) => m === "live").length;
  const here = modes.length - live;
  return live === here ? undefined : live > here ? "live" : "here";
}

/** The section's line: what a switch means (once a page) and how its Office files open, or none. */
function sectionLine(any: boolean, explain: boolean, common: OpensIn | undefined, pageSays?: OpensIn | null): string | undefined {
  if (!any) return undefined;
  const parts: string[] = [];
  if (explain) parts.push(LISTED_LINE);
  // The page says it once under its title where every section agrees.
  if (common && common !== pageSays) parts.push(`${OPENS_LINE[common]}.`);
  return parts.length ? parts.join(" ") : undefined;
}

/** The page's one line under its title: what a switch means, and where Office files open where every list agrees. */
export function filesPageLine(sections: readonly { any: boolean; common: OpensIn | null }[]): { line: string; opens: OpensIn | null } | null {
  const listing = sections.filter((s) => s.any);
  if (!listing.length) return null;
  const ways = new Set(listing.map((s) => s.common));
  const opens = ways.size === 1 ? [...ways][0]! : null;
  return { line: opens ? `${LISTED_LINE} ${OPENS_LINE[opens]}.` : LISTED_LINE, opens };
}

type FolderRowValue = { folder: string; title: string; library: TeamsLibrary | null; on: boolean };
const rowWords = (row: FolderRowValue): string => `${row.title} ${row.folder}`;

export function TeamsFilesRow({
  link,
  title,
  host,
  editable,
  vm = false,
  setting,
  elsewhere,
  explain = false,
  pageSays,
  onSays,
  platform,
}: {
  link: Link | null | undefined;
  title: string;
  host?: string;
  editable: boolean;
  /** The Windows VM's folders on this computer, not its own. */
  vm?: boolean;
  /** The section's place in the map (lib/settings/map.ts). */
  setting?: string;
  /** Where the list is changed, for a window that may not: "Changed from PURDUE-LT.". */
  elsewhere?: string;
  /** Say what a row's switch means: once a page, on its first folders section. */
  explain?: boolean;
  /** Where Office files open, as the page says it once under its title; the section then leaves it out. */
  pageSays?: OpensIn | null;
  /** The computer's platform, for the Add folder field's hint in its own spelling. */
  platform?: string | null;
  /** Tells the page whether this list shows rows, and where most of them open. */
  onSays?: (says: { any: boolean; common: OpensIn | null } | null) => void;
}) {
  const read = useHostRead(link, () => link!.request<Libraries>("work.office.filesLibraries", {}));
  // His copy-out switch is the one thing another computer's window may set here, with a key that may (`admin`).
  const may = useLinksMay();
  const mayCopy = !!link && (editable || may(link.environmentId, "work.office.filesCopyOut"));
  // Another computer's list is his to change from here when his key manages it; its folders are browsed over the link.
  const mayEdit = editable || (!!link && may(link.environmentId, "work.office.filesSetRoots"));
  // A switch flipped in another window, or by his phone: the list is read again.
  useEffect(() => link?.onPush?.((push) => void (push.push === "work.office.files" && read.retry())), [link, read.retry]);
  // A dialog's failed save says so in the dialog alone; a row's, under the row.
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<{ kind: "add" } | { kind: "library"; library: TeamsLibrary; title: string } | null>(null);
  const value = read.value;
  const kept = useKeptRetry(read.error, value === undefined && read.error === null);
  const shown: FolderRowValue[] = value
    ? [
        ...value.libraries.filter((l) => !!l.vm === vm).map((l) => ({ folder: l.path, title: libraryTitle(l), library: l, on: true })),
        ...value.off.filter((folder) => offIn(folder, value, vm)).map((folder) => ({ folder, title: folder.split(/[\\/]/).pop() ?? folder, library: null, on: false })),
      ]
    : [];
  const filter = useListFilter(shown, rowWords);
  // Where each listed library's Office files open, read together: the way most open is said once, in the heading's line.
  const libraryIds = value ? value.libraries.filter((l) => !!l.vm === vm).map((l) => l.id) : [];
  const modes = useHostRead(
    libraryIds.length ? link : null,
    () => Promise.all(libraryIds.map((libraryId) => link!.request<{ mode: OpensIn }>("work.office.live.libraryDefault", { libraryId }).then((a) => [libraryId, a.mode] as const))).then((pairs) => new Map(pairs)),
    libraryIds.join(","),
  );
  const common = modes.value ? mostOpens([...modes.value.values()]) : undefined;
  const any = shown.length > 0 && (!vm || !value || keepsVm(value));
  useEffect(() => {
    onSays?.(value ? { any, common: common ?? null } : null);
  }, [onSays, any, common, value]);
  useEffect(() => () => onSays?.(null), [onSays]);
  if (!value)
    // A read that failed is its computer's one line, with no heading and no bones; bones only while it is out.
    return kept.error ? (
      <ReadFailure computer={link?.environmentId ?? ""} error={kept.error === NO_ANSWER ? NO_ANSWER : folderFailure(new Error(kept.error), host, "could not list its folders")} retry={() => retryKept(kept, read.retry)} />
    ) : (
      // The same section and region the rows land in, so they come in over these bones.
      <PageSection title={title} data-setting={setting}>
        <Region loading label="Loading folders" bones={() => <FolderRowsSample editable={editable} />} />
      </PageSection>
    );
  // A computer with no Windows VM set up has no VM section at all.
  if (vm && !keepsVm(value)) return null;
  const add = mayEdit ? (
    // A ghost press over a column of ghost presses (Stop listing) and switches: its box ends on the column's edge as theirs do.
    <Button variant="ghost" size="sm" data-setting={vm ? undefined : "files.add"} onClick={() => setDialog({ kind: "add" })}>
      Add folder…
    </Button>
  ) : undefined;
  /** One write of his list; a refusal comes back in his words, naming the computer. */
  const put = async (roots: TeamsRoot[]): Promise<void> => {
    try {
      read.set(await link!.request<Libraries>("work.office.filesSetRoots", { roots }));
    } catch (err) {
      throw new Error(folderFailure(err, host, "did not save the folders", true));
    }
  };
  /** His copy-out switch on one listed folder. */
  const putCopy = async (folder: string, on: boolean): Promise<Libraries> => {
    try {
      const got = await link!.request<Libraries>("work.office.filesCopyOut", { folder, on });
      read.set(got);
      return got;
    } catch (err) {
      throw new Error(folderFailure(err, host, "did not save the switch", true));
    }
  };
  const saveDialog = async (write: () => Promise<unknown>): Promise<boolean> => {
    setDialogError(null);
    try {
      await write();
      return true;
    } catch (err) {
      setDialogError((err as Error).message);
      return false;
    }
  };
  /** Add a folder: listed, then its switch where he turned it off in the dialog (the folder as this computer names it). */
  const addFolder = async (text: string, copyOut: boolean): Promise<void> => {
    const before = new Set(value.libraries.map((l) => l.path));
    await put(withRoot(value.roots, text, {}));
    if (copyOut) return;
    const after = await link!.request<Libraries>("work.office.filesLibraries", {});
    const added = after.libraries.find((l) => !l.vm && !before.has(l.path));
    if (added) await putCopy(added.path, false);
  };
  const closed = (saved: boolean): void => {
    setDialog(null);
    setDialogError(null);
    // A save already holds the computer's answer; otherwise ask again, keeping what is shown meanwhile.
    if (!saved) read.retry();
    void modes.retry();
  };
  return (
    <PageSection title={title} action={add} data-setting={setting} description={sectionLine(shown.length > 0, explain, common, pageSays)}>
      <Region loading={false} bones={null}>
      <ListFilter filter={filter} label="Find a folder" />
      {shown.length ? null : <PageEmpty>{noneLine(value.places, vm)}</PageEmpty>}
      {filter.shown.map((row) => (
        <FolderRow
          key={row.folder}
          row={row}
          // A library says where its files open only where it differs from the heading's line.
          opens={row.library && row.on ? (modes.value?.get(row.library.id) ?? null) : null}
          common={common ?? null}
          editable={mayEdit}
          onSwitch={(on) => put(withRoot(value.roots, row.folder, { off: !on }))}
          onStop={() => put(withRoot(value.roots, row.folder, null))}
          onOpen={row.library && row.on && (mayEdit || (mayCopy && !row.library.vm)) ? () => setDialog({ kind: "library", library: row.library!, title: row.title }) : undefined}
        />
      ))}
      {!mayEdit && elsewhere ? <PageEmpty data-managed="">{elsewhere}</PageEmpty> : null}
      </Region>
      {dialog?.kind === "add" ? <FolderDialog vm={vm} browseOn={editable ? null : (link?.environmentId ?? null)} platform={platform} onClose={closed} onSave={(text, copyOut) => saveDialog(() => addFolder(text, copyOut))} error={dialogError} /> : null}
      {dialog?.kind === "library" ? (
        <LibraryDialog
          link={link!}
          library={dialog.library}
          title={dialog.title}
          onClose={closed}
          copyOnly={!mayEdit}
          onSaveWeb={(web) => saveDialog(() => put(withRoot(value.roots, dialog.library.path, { web: web || undefined })))}
          onSaveCopy={(on) => saveDialog(() => putCopy(dialog.library.path, on))}
          error={dialogError}
          setError={setDialogError}
        />
      ) : null}
    </PageSection>
  );
}

const STILL = async (): Promise<void> => undefined;
const SAMPLE_FOLDERS: FolderRowValue[] = [
  { folder: "sample:1", title: "Esports staff, General", library: null, on: true },
  { folder: "sample:2", title: "My OneDrive", library: null, on: true },
  { folder: "sample:3", title: "Events, Shared Documents", library: null, on: true },
];

/** The section's rows while its computer is asked: three folders, each `FolderRow` at rest. */
function FolderRowsSample({ editable }: { editable: boolean }) {
  return SAMPLE_FOLDERS.map((row) => <FolderRow key={row.folder} row={row} opens={null} common={null} editable={editable} onSwitch={STILL} onStop={STILL} />);
}

/** One folder: its name (a found library's path in a tip), where its Office files open, and its one control. */
function FolderRow({
  row,
  opens,
  common,
  editable,
  onSwitch,
  onStop,
  onOpen,
}: {
  row: FolderRowValue;
  opens: OpensIn | null;
  common: OpensIn | null;
  editable: boolean;
  onSwitch: (on: boolean) => Promise<void>;
  onStop: () => Promise<void>;
  onOpen?: () => void;
}) {
  const saved = useSaved();
  // Each fact a line of its own, never joined to the next: the path of a folder he added, a slow folder's reason, and
  // where its Office files open where that differs from the heading's line (the dialog changes it).
  const lines = [added(row.library) ? row.folder : null, row.library?.slow ?? null, opens && opens !== common ? OPENS_LINE[opens] : null, row.library && row.on && !row.library.vm && !row.library.copyOut ? COPY_OUT_OFF_LINE : null].filter((line): line is string => !!line);
  const busy = saved.state === "saving" || saved.state === "slow";
  return (
    <PageRow
      data-folder={row.folder}
      data-setting-row={row.library ? folderRow(row.library.id) : undefined}
      title={
        added(row.library) ? (
          row.title
        ) : (
          <Tooltip>
            <TooltipTrigger render={<span data-library-path={row.folder} tabIndex={0} className="focus-ring rounded-sm" />}>{row.title}</TooltipTrigger>
            <TooltipContent side="bottom" align="start" className="max-w-sm break-all">
              {row.folder}
            </TooltipContent>
          </Tooltip>
        )
      }
      description={
        lines.length
          ? lines.map((line) => (
              <span key={line} className="block">
                {line}
              </span>
            ))
          : undefined
      }
      error={saved.error}
      onOpen={onOpen}
      openLabel={`${row.title}: where its files open`}
    >
      {editable ? (
        <>
          <SaveMark state={saved.state} />
          {/* One control for listing on every row; a folder he added can also be taken off the list, in its menu. */}
          <SettingSwitch label={row.title} on={row.on} disabled={busy} onChange={(on) => saved.run(() => onSwitch(on))} />
          {/* A library opens its own dialog: the row says so at rest, as every row that opens does. */}
          {onOpen ? <OpenCue /> : null}
          {row.library && !row.library.found ? (
            <RowsMenu
              label={`${row.title} actions`}
              trigger={
                <Button variant="ghost" size="icon-sm" aria-label={`${row.title} actions`} disabled={busy} className="text-muted-foreground">
                  <MoreHorizontal />
                </Button>
              }
              rows={FOLDER_MENU}
              onPick={() => void saved.run(onStop)}
              align="end"
            />
          ) : null}
        </>
      ) : (
        <>
          <StatusMark state="idle" glyph={false} word={row.on ? "On" : "Off"} className="text-xs" />
          {/* Another computer's folder opens to its copy-out switch alone, where his key there may set it. */}
          {onOpen ? <OpenCue /> : null}
        </>
      )}
    </PageRow>
  );
}

const OPENS_IN = [
  { value: "here", label: "Edit here" },
  { value: "live", label: "Office for the web" },
] as const;
export type OpensIn = (typeof OPENS_IN)[number]["value"];
export const OPENS_LINE: Record<OpensIn, string> = { here: "Office files open here", live: "Office files open in Office for the web" };

/**
 * Where a shared Office file of this library opens until he picks for the file itself (docs/agents/work-office-live.md
 * "The control"): Edit here (TempCode's own editor), or Office for the web (Word, Excel or PowerPoint for the web).
 */
function useOpensIn(link: Link | null, libraryId: string | null): OpensIn | null {
  const read = useHostRead(libraryId ? link : null, () => link!.request<{ mode: OpensIn }>("work.office.live.libraryDefault", { libraryId }), libraryId ?? "");
  return read.value?.mode ?? null;
}

/** A library's own settings: where its Office files open, and its web address. Save writes what changed. */
function LibraryDialog({
  link,
  library,
  title,
  copyOnly,
  onSaveWeb,
  onSaveCopy,
  onClose,
  error,
  setError,
}: {
  link: Link;
  library: TeamsLibrary;
  title: string;
  /** another computer's folder: only the copy-out switch, which his key there may set */
  copyOnly: boolean;
  onSaveWeb: (web: string) => Promise<boolean>;
  onSaveCopy: (on: boolean) => Promise<boolean>;
  onClose: (saved: boolean) => void;
  error: string | null;
  setError: (error: string | null) => void;
}) {
  const opens = useOpensIn(copyOnly ? null : link, library.id);
  const [mode, setMode] = useState<OpensIn | null>(null);
  const [web, setWeb] = useState(library.web ?? "");
  const [copyOut, setCopyOut] = useState(!!library.copyOut);
  const [pending, setPending] = useState(false);
  const cancel = (): void => onClose(false);
  const { root, closeThen } = useClosingDialog(cancel, pending);
  const chosen = mode ?? opens;
  const modeChanged = mode !== null && mode !== opens;
  const webChanged = web.trim() !== (library.web ?? "");
  const copyChanged = !library.vm && copyOut !== !!library.copyOut;
  const changed = modeChanged || webChanged || copyChanged;
  const confirm = async (): Promise<void> => {
    setPending(true);
    setError(null);
    let ok = true;
    if (modeChanged)
      ok = await link.request("work.office.live.setLibraryDefault", { libraryId: library.id, mode }).then(
        () => true,
        (err: unknown) => {
          setError(workErrorWords(err, { write: true }) || "Where its files open did not save.");
          return false;
        },
      );
    if (ok && webChanged) ok = await onSaveWeb(web.trim());
    if (ok && copyChanged) ok = await onSaveCopy(copyOut);
    setPending(false);
    if (ok) closeThen(() => onClose(true));
  };
  return (
    <Dialog {...root}>
      <ModalPanel onClose={() => closeThen(cancel)} title={title} size="sm">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (changed) void confirm();
          }}
        >
          <ModalBody>
            {copyOnly ? null : (
              <>
                <Field label="Office files open in">
                  <OpensInChoice value={chosen} disabled={pending} onChange={setMode} />
                </Field>
                <Field label="Web link" hint="The library folder's address, from the browser's address bar in SharePoint.">
                  <Input value={web} placeholder="https://…sharepoint.com/…" spellCheck={false} disabled={pending} onChange={(event) => setWeb(event.target.value)} />
                </Field>
              </>
            )}
            {library.vm ? null : <CopyOutField on={copyOut} disabled={pending} onChange={setCopyOut} />}
            <ErrorLine error={error} />
          </ModalBody>
          <DialogFooter onCancel={() => closeThen(cancel)} confirmLabel="Save" pending={pending} disabled={!changed} />
        </form>
      </ModalPanel>
    </Dialog>
  );
}

/** Where a library's Office files open, as its dialog's field: until its host says, the same select at rest as its bones. */
function OpensInChoice({ value, disabled, onChange, ...field }: { value: OpensIn | null; disabled: boolean; onChange: (next: OpensIn) => void; id?: string; "aria-describedby"?: string }) {
  return (
    <Region loading={!value} label="" bones={<ChoiceSelect label="Office files open in" value="live" options={[...OPENS_IN]} disabled onChange={() => undefined} />}>
      {value ? <ChoiceSelect {...field} label="Office files open in" value={value} options={[...OPENS_IN]} disabled={disabled} onChange={onChange} /> : null}
    </Region>
  );
}

/** The Add folder field's hint, in this machine's own spelling: a mapped drive on Windows, a home folder elsewhere. */
export const folderHint = (platform: string = nativePlatform()): string => (platform === "win32" ? "J:\\Shared" : "~/Documents/…");

/**
 * Whether threads may make a lasting copy of a file here in a place only he holds, the job's own folder (docs/agents/
 * work-files.md "Copying out"): on for every place unless he turns it off. Reading a file needs no switch.
 */
function CopyOutField({ on, disabled, onChange }: { on: boolean; disabled: boolean; onChange: (on: boolean) => void }) {
  return (
    <FieldRow label={COPY_OUT_TITLE} description="Into a job's own folder. A copy only, never a move.">
      <SettingSwitch label={COPY_OUT_TITLE} on={on} disabled={disabled} onChange={onChange} />
    </FieldRow>
  );
}

function FolderDialog({
  vm,
  browseOn,
  platform,
  onSave,
  onClose,
  error,
}: {
  vm: boolean;
  /** Another computer's folders, browsed over its link; null: this machine's own picker */
  browseOn: string | null;
  platform?: string | null;
  onSave: (text: string, copyOut: boolean) => Promise<boolean>;
  onClose: (saved: boolean) => void;
  error: string | null;
}) {
  const [text, setText] = useState("");
  const [browsing, setBrowsing] = useState(false);
  const [copyOut, setCopyOut] = useState(true);
  const [pending, setPending] = useState(false);
  const cancel = (): void => onClose(false);
  const { root, closeThen } = useClosingDialog(cancel, pending);
  const confirm = async (): Promise<void> => {
    setPending(true);
    const ok = await onSave(text.trim(), copyOut);
    setPending(false);
    if (ok) closeThen(() => onClose(true));
  };
  return (
    <Dialog {...root}>
      <ModalPanel onClose={() => closeThen(cancel)} title="Add a folder" size="sm">
        <ModalBody>
          <div className="flex items-end gap-2">
            <Field label="Folder" className="flex-1">
              <Input
                autoFocus
                value={text}
                placeholder={folderHint(platform ?? undefined)}
                spellCheck={false}
                onChange={(event) => setText(event.target.value)}
                onKeyDown={(event) => event.key === "Enter" && text.trim() && void confirm()}
              />
            </Field>
            {vm ? null : browseOn ? (
              // the Windows VM's folders are the guest's: typed, never this machine's or the host's own disk
              <Button type="button" variant="secondary" onClick={() => setBrowsing(true)}>
                Browse…
              </Button>
            ) : !isWebMode() ? (
              <Button type="button" variant="secondary" onClick={() => void pickFolder("Add a folder").then((picked) => picked && setText(picked))}>
                Browse…
              </Button>
            ) : null}
          </div>
          {vm ? null : <CopyOutField on={copyOut} disabled={pending} onChange={setCopyOut} />}
          <ErrorLine error={error} />
        </ModalBody>
        <DialogFooter onCancel={() => closeThen(cancel)} confirmLabel="Add" pending={pending} disabled={!text.trim()} onConfirm={() => void confirm()} />
      </ModalPanel>
      {browseOn && browsing ? (
        <RemoteFolderDialog
          environmentId={browseOn}
          title="Choose folder"
          onClose={() => setBrowsing(false)}
          onPick={(path) => {
            setBrowsing(false);
            setText(path);
          }}
        />
      ) : null}
    </Dialog>
  );
}
