import { useEffect, useRef, useState, type ComponentType, type ReactNode } from "react";
import type { ActKind } from "@shared/work";
import { BusyLabel, Button } from "../../components/ui/button";
import { Bone, Region } from "../../components/bones";
import { Globe, Outbox, Plug, SquareMousePointer } from "../../chrome/icons";
import { cn } from "../../lib/cn";
import { Alert, AlertDescription } from "../../components/ui/alert";
import { deletesLine, type Deletes } from "@shared/work/deletes";
import { registerToastAnchor } from "../../lib/toastAnchor";
import { kindHeading } from "../acts/kindRows";
import { Calendar, Chat, File, Link, Mail, Share, Task, Video } from "../icons";
import { EDITABLE, pastOf, payloadView } from "./model";
import { fetchDetail, loadHost, type HostItem } from "./store";

/**
 * The Outbox's small shared parts (docs/DESIGN.md "The Outbox"): the words a
 * row says, the kind's glyph, the verb bar, a host's Retry and a
 * computer act's kept picture. Today's held rows and Away's list draw a held
 * item with these too.
 */

/** "Send to Dana Lee: Re: budget" → the act and what it is about. */
export function splitSummary(summary: string): { act: string; about: string | null } {
  const at = summary.indexOf(": ");
  return at > 0 ? { act: summary.slice(0, at), about: summary.slice(at + 2) } : { act: summary, about: null };
}

/** An agent's change to a shared file: it sends nothing, so its words are the change's own. */
export const changeKind = (kind: string): boolean => kind === "office.edit" || kind === "google.edit";

/**
 * A list row's act and what it is about. Most acts split their summary at its colon; a Google share's summary
 * ("Share Budget Q3 final.xlsx with dana@… (can edit)") has none, so a long file name would cut the person off: its
 * act is who and how ("Share with dana@purdue.edu (can edit)") and the file its line. The detail keeps its own heading.
 */
export function rowWords(item: Pick<HostItem, "kind" | "summary" | "verb" | "payload"> & { state?: HostItem["state"] }): { act: string; about: string | null } {
  // An agent's change to a shared file: the file leads ("Change Brief.docx"), so a long verb never cuts its name off,
  // and the line is the change, read after the file's own name (which may hold ": " itself), its count first.
  const changed = changeKind(item.kind) ? kindHeading(item.kind, item.payload, item.state === "sent") : null;
  if (changed) {
    const p = (item.payload ?? {}) as { name?: unknown; edits?: unknown };
    const lead = typeof p.name === "string" ? item.summary.indexOf(` in ${p.name}: `) : -1;
    const about = lead >= 0 ? item.summary.slice(lead + ` in ${p.name}: `.length) : splitSummary(item.summary).about;
    const n = Array.isArray(p.edits) ? p.edits.length : 1;
    // Several changes: their count leads, and the first one's own reach ("3 boxes, ") is left to the detail.
    return { act: changed, about: about && n > 1 ? `${n} changes: ${about.replace(/ and \d+ more$/, "").replace(/^\d+ (boxes|places), /, "")}` : about };
  }
  if (item.kind === "share.google") {
    const p = (item.payload ?? {}) as { email?: unknown; name?: unknown };
    const role = /\(([^)]*)\)\s*$/.exec(item.summary)?.[1];
    if (typeof p.email === "string" && typeof p.name === "string") return { act: `${item.verb} with ${p.email}${role ? ` (${role})` : ""}`, about: p.name };
  }
  return splitSummary(item.summary);
}

/** A deleting row names every thing while there are this many or fewer; a longer list shows its first `NAMES_FIRST`, then "Show all N". */
export const NAMES_WHOLE = 12;
export const NAMES_FIRST = 10;

/**
 * A row that deletes several files (docs/DESIGN.md "A thread's request"): the act as a count and a place ("Delete 20
 * files from Esports Staff, General"), and every thing by name for the list under it, so a press that deletes names
 * each thing it takes. Null for a row whose own sentence already names all it deletes (one or two things, an event).
 */
export function deletedNames(item: Pick<HostItem, "kind" | "payload" | "deletes" | "verb">): { act: string; names: { name: string; folder: boolean }[] } | null {
  if (item.kind !== "file.act" || !item.deletes) return null;
  const p = (item.payload ?? {}) as { things?: { name?: unknown; folder?: unknown }[]; from?: { name?: unknown; trail?: unknown }; into?: { name?: unknown; trail?: unknown } };
  const names = (Array.isArray(p.things) ? p.things : []).flatMap((t) => (typeof t?.name === "string" ? [{ name: t.name, folder: t.folder === true }] : []));
  if (names.length < 3) return null;
  const where = (w: { name?: unknown; trail?: unknown } | undefined): string => [w?.name, ...(Array.isArray(w?.trail) ? w.trail : [])].filter((part): part is string => typeof part === "string" && !!part).join(", ");
  const noun = `${item.deletes.noun}s`;
  const from = where(p.from);
  const to = where(p.into);
  // A delete says where from; a move that deletes the originals says where to (the callout says what is lost).
  const act = item.deletes.how === "move" ? `${item.verb} ${names.length} ${noun}${to ? ` to ${to}` : ""}` : `${item.verb} ${names.length} ${noun}${from ? ` from ${from}` : ""}`;
  return { act, names };
}

/** The title an item's detail reads: its kind's own heading, else the act, in the past once it went. */
export function itemTitle(item: Pick<HostItem, "kind" | "summary" | "verb" | "payload" | "state">, went: boolean): string {
  const { act } = splitSummary(item.summary);
  return kindHeading(item.kind, item.payload, went) ?? (went && act.startsWith(item.verb) ? `${pastOf(item.verb, item.kind)}${act.slice(item.verb.length)}` : act);
}

const KIND_GLYPH: Record<ActKind, ComponentType<{ className?: string }>> = {
  "mail.send": Mail,
  "office.mail.send": Mail,
  "calendar.op": Calendar,
  "office.calendar.op": Calendar,
  "office.edit": File,
  "google.edit": File,
  "file.act": File,
  "addon.call": Plug,
  "computer.act": SquareMousePointer,
  "portal.submit": Globe,
  "chat.reply": Chat,
  "teams.post": Chat,
  "share.guestLink": Link,
  "share.google": Share,
  "form.publish": Task,
  "msform.make": Task,
  "msform.publish": Task,
  "msform.move": Task,
  "meet.publish": Calendar,
  "frameio.post": Video,
};
/** A held act's glyph by its kind, muted (Today's held rows lead with it too). */
export function KindGlyph({ kind, className }: { kind: ActKind; className?: string }) {
  const Glyph = KIND_GLYPH[kind] ?? Outbox;
  return <Glyph className={cn("size-3.5 text-muted-foreground", className)} />;
}

/** States a press may take an item from. */
export const pressable = (item: Pick<HostItem, "state">): boolean => item.state === "held" || item.state === "live" || item.state === "failed";

/**
 * Whether Edit has anything to offer: a field a person may change, or a body not drawn from html alone. An act read
 * from a live screen is carried out as it was read, so the host refuses any change to it.
 */
export function canEdit(item: Pick<HostItem, "payload" | "state" | "kind">): boolean {
  if (item.state === "live" || !EDITABLE.includes(item.kind)) return false;
  const view = payloadView(item.payload);
  return view.fields.some((f) => f.edit !== null) || (view.body !== null && !view.body.readOnly);
}

/** A list press's past verb: the acts' own when they share one ("Posted 2"), else "Sent"; never the first item's alone. */
export function batchVerb(items: readonly (Pick<HostItem, "verb"> & { kind?: string })[]): string {
  const verbs = new Set(items.map((i) => i.verb.split(" ")[0]!));
  const kinds = new Set(items.map((i) => i.kind));
  return verbs.size === 1 ? pastOf([...verbs][0]!, kinds.size === 1 ? [...kinds][0] : undefined) : "Sent";
}

/** Where he looks to see whether a send that may have gone went. */
export const checkWords = (item: Pick<HostItem, "kind">): string =>
  item.kind === "mail.send" || item.kind === "office.mail.send" ? "Check Sent first" : item.kind === "file.act" ? "Look at the file first" : "Check whether it went first";

/**
 * The detail's foot: the hairline across the pane, its verbs in the detail's own column so they line up with the
 * text. The toast stack sits above it (`registerToastAnchor`): a notice that stays never covers Send.
 */
export function VerbBar({ children }: { children: ReactNode }) {
  return (
    // Not inside a sheet (Today's held item): a sheet lies over the toasts, and a stack seated there would show cut by its edge.
    <div ref={(el) => (el && !el.closest("[role=dialog]") ? registerToastAnchor(el) : undefined)} data-outbox-verbs className="shrink-0 border-t border-border">
      {/* A ghost button that opens the bar hangs its label on the text edge above it, not its own padding in. */}
      <div className="mx-auto flex min-h-14 w-full max-w-[688px] items-center gap-2 px-8 py-3 @max-[40rem]/outbox:px-4 [&>button[data-variant=ghost]:first-child]:-ms-2.5">{children}</div>
    </div>
  );
}

/** The detail's scrolling column: 688px at most, 24px over the head, 32px at the sides and foot (16px narrow). */
export function DetailColumn({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-none">
      <div className={cn("mx-auto flex w-full max-w-[688px] flex-col px-8 pt-6 pb-8 @max-[40rem]/outbox:px-4 @max-[40rem]/outbox:pt-3", className)}>{children}</div>
    </div>
  );
}

/** A host's error row's Retry: that host alone asked again, busy and off while it reads; the row goes once it answers. */
export function HostRetry({ environmentId }: { environmentId: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <Button
      size="xs"
      variant="ghost"
      disabled={busy}
      onClick={() => {
        setBusy(true);
        void loadHost(environmentId).finally(() => setBusy(false));
      }}
    >
      <BusyLabel busy={busy} label="Retry" />
    </Button>
  );
}

/**
 * A computer act's kept picture: the window as it was read, in the held detail (what his press approves) and in its
 * Done record. The list leaves the picture's bytes out, so the whole act is read for it; an act that kept none draws
 * nothing, and a read that failed says so with Retry.
 */
export type Picture = { kept: { width?: number; height?: number } | null | undefined; src: string | null | undefined | "failed"; loaded: boolean; /** his Retry's read is out: the failed line stays, spinning */ retrying?: boolean; retry(): void; onLoad(): void; onError(): void };

/** The kept picture of a computer act, read whole: undefined while it comes, "failed" when the host did not answer, null when none was kept. */
export function usePicture(item: HostItem): Picture {
  const kept = item.kind === "computer.act" ? (item.payload as { picture?: { width?: number; height?: number } | null } | null)?.picture : null;
  const key = kept ? JSON.stringify(item.ref) : null;
  const [src, setSrc] = useState<string | null | undefined | "failed">(undefined);
  const [loaded, setLoaded] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // His Retry keeps "did not load" said, its Retry spinning, until the answer replaces it: never the bone (R3-O1).
  const [retrying, setRetrying] = useState(false);
  const pressed = useRef(false);
  useEffect(() => {
    if (!key) return;
    let live = true;
    const again = pressed.current;
    pressed.current = false;
    if (!again) setSrc(undefined);
    setLoaded(false);
    fetchDetail(item)
      .then(
        (whole) => {
          const picture = (whole.payload as { picture?: { data?: string; mimeType?: string } | null } | null)?.picture;
          // A picture the act kept but whose bytes did not come is a failure, never "none kept".
          if (live) setSrc(picture?.data ? `data:${picture.mimeType ?? "image/jpeg"};base64,${picture.data}` : "failed");
        },
        () => live && setSrc("failed"),
      )
      .finally(() => live && setRetrying(false));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- read again only for another act or a Retry
  }, [key, attempt]);
  return {
    kept,
    src: key ? src : null,
    loaded,
    retrying,
    retry: () => {
      pressed.current = true;
      setRetrying(true);
      setAttempt((n) => n + 1);
    },
    onLoad: () => setLoaded(true), onError: () => setSrc("failed") };
}

/** Whether what his press approves is all on screen: a computer act's kept picture has drawn, or none was kept. */
export const pictureShown = (p: Picture): boolean => p.src === null || (typeof p.src === "string" && p.src !== "failed" && p.loaded);

export function KeptPicture({ item, picture }: { item: HostItem; picture: Picture }) {
  const { kept, src } = picture;
  if (!kept || src === null) return null;
  const shape = kept.width && kept.height ? `${kept.width} / ${kept.height}` : "16 / 10";
  if (src === "failed")
    return (
      <p className="flex items-baseline gap-2 text-[13px] leading-5">
        <span className="text-destructive">The picture did not load</span>
        <Button variant="ghost" size="xs" disabled={!!picture.retrying} focusableWhenDisabled={!!picture.retrying} className="aria-disabled:opacity-50" onClick={picture.retry}>
          <BusyLabel busy={!!picture.retrying} label="Retry" />
        </Button>
      </p>
    );
  // The picture has no words to measure: one bone in its own box while its bytes are read.
  return (
    <Region loading={src === undefined} label="Loading the picture" bones={<Bone className="w-full rounded-lg" style={{ aspectRatio: shape }} />}>
      {src ? <img src={src} onLoad={picture.onLoad} onError={picture.onError} alt={`The window as it was read, ${item.summary}`} draggable={false} className="h-auto w-full rounded-lg outline outline-1 -outline-offset-1 outline-image-outline" style={{ aspectRatio: shape }} /> : null}
    </Region>
  );
}

/**
 * The line that leads a press with deletes in it (docs/DESIGN.md "The Outbox"): the destructive callout, before the
 * rows, held at the top while they scroll, its words from what the press would take now ("Deletes 7 files. 2 cannot be
 * put back."). Nothing when none of them deletes. `surface`: what it stands on, so the rows never show through it.
 */
export function DeletesLine({ deletes, surface = "bg-background", className }: { deletes: readonly (Deletes | null | undefined)[]; surface?: string; className?: string }) {
  const line = deletesLine(deletes);
  if (!line) return null;
  return (
    <div data-outbox-deletes className={cn("sticky top-0 z-10", surface, className)}>
      <Alert variant="error">
        <AlertDescription className="text-destructive">{line}</AlertDescription>
      </Alert>
    </div>
  );
}

/** A press's label with how many things it deletes in it: "Approve 12, deleting 7" (`deletingCount`). */
export const withDeleting = (label: string, deleting: number): string => (deleting ? `${label}, deleting ${deleting}` : label);
/**
 * Everything a press takes away, in things: what its deletes take, the originals its moves delete, the events it
 * cancels. The callout says each of those in its own sentence; the label is their sum.
 */
export const deletingCount = (deletes: readonly (Deletes | null | undefined)[]): number => deletes.reduce((n, d) => n + (d?.count ?? 0), 0);
