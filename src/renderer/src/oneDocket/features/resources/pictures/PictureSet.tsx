import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type MouseEvent } from "react";
import { PICTURE_BYTES_MAX, type PictureLayout, type PictureOp, type PictureSetView, type SetNote } from "@shared/contract-resources-pictures";
import { Modal, ModalBody } from "../../../../chrome/Modal";
import { DialogFooter } from "../../../../chrome/ConfirmDialog";
import { confirmAction } from "../../../../chrome/confirmQueue";
import { ChevronLeft, ChevronRight, MoreHorizontal, Plus } from "../../../../chrome/icons";
import { RowsMenu, type MenuRow } from "../../../../chrome/menuRows";
import { Bone, Region, useInBones } from "../../../../components/bones";
import { Button } from "../../../../components/ui/button";
import { Input } from "../../../../components/ui/input";
import { Textarea } from "../../../../components/ui/textarea";
import { loadToast } from "../../../../components/ui/toaster";
import { ToggleGroup, ToggleGroupItem } from "../../../../components/ui/toggle-group";
import { cn } from "../../../../lib/cn";
import { registry } from "../../../../lib/connection";
import { dayTime } from "../../../../lib/duration";
import { workErrorWords } from "../../../../lib/workErrorWords";

/**
 * A picture set (`.tcpics`, docs/agents/resources.md "Picture sets"), after look E: One, Side by side or All, a
 * caption under each picture, notes on a spot as numbered pins with the Notes column beside. Which layout shows is
 * the window's own and never a write. He and a thread both edit where the set's host says `editable`; where it does
 * not, no edit is offered. Every picture is a `tempcode-asset://` token of the set's host, never a path.
 */

type Shown = PictureSetView["pictures"][number];
export type Edit = (ops: PictureOp[]) => Promise<boolean>;

const LAYOUT_WORD: Record<PictureLayout, string> = { one: "One", pair: "Side by side", walk: "All" };
const IMAGE = "outline-1 -outline-offset-1 outline-(--image-outline)";
const GROUND = "flex items-center justify-center rounded-lg bg-muted p-6";

const say = (err: unknown, words: string): void => void loadToast().then((toast) => toast.error(workErrorWords(err) || words));
/** Who wrote it: him, a thread by its name, or "Someone" where the host cannot vouch for the author. */
const whoOf = (by: string, names: Record<string, string>): string => (by === "you" ? "You" : by === "someone" ? "Someone" : (names[by] ?? "A thread"));

/** A file from his computer as the base64 `add` takes; null past the set's limit. */
export async function pictureData(file: Blob): Promise<string | null> {
  if (file.size > PICTURE_BYTES_MAX) return null;
  const bytes = new Uint8Array(await file.arrayBuffer());
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

/** Pictures chosen on his computer, as `add` ops from `at` on; a refusal in words for any past the limit. */
export async function addOps(files: readonly File[], at?: number): Promise<PictureOp[]> {
  const ops: PictureOp[] = [];
  for (const file of files) {
    const data = await pictureData(file);
    if (data === null) {
      say(null, `${file.name} is over 20 MB.`);
      continue;
    }
    ops.push({ op: "add", data, ...(at === undefined ? {} : { at: at + ops.length }) });
  }
  return ops;
}

/** The hidden file field every Add picture opens. */
export function usePicturePicker(take: (files: File[]) => void) {
  const ref = useRef<HTMLInputElement>(null);
  const field = (
    <input
      ref={ref}
      type="file"
      accept="image/png,image/jpeg,image/webp,image/gif"
      multiple
      hidden
      data-testid="picture-file"
      onChange={(e) => {
        const files = [...(e.target.files ?? [])];
        e.target.value = "";
        if (files.length) take(files);
      }}
    />
  );
  return { field, open: () => ref.current?.click() };
}

/* ---------------------------------------------------------------- one picture, its pins */

type Draft = { picture: string; x: number; y: number };

function Pin({ n, done, x, y }: { n: number; done?: boolean; x: number; y: number }) {
  return (
    <span
      aria-hidden
      style={{ left: `${x * 100}%`, top: `${y * 100}%` }}
      className={cn(
        "pointer-events-none absolute flex size-5 -translate-1/2 items-center justify-center rounded-full text-[11px] leading-none font-medium tabular-nums ring-2 ring-background",
        done ? "bg-muted-foreground text-background" : "bg-primary text-primary-foreground",
      )}
    >
      {n}
    </span>
  );
}

/** A picture's pixels; one whose size its host could not read is laid out as 4 by 3 and fitted inside. */
const sizeOf = (p: Shown): { width: number; height: number } => (p.w && p.h ? { width: p.w, height: p.h } : { width: 1280, height: 960 });
/** A picture's box in its own shape: as wide as its place, never past its own pixels or `tall` high. */
function boxOf(p: Shown, tall: string): CSSProperties {
  const { width, height } = sizeOf(p);
  return { aspectRatio: `${width} / ${height}`, width: `min(100%, ${width}px, calc(${tall} * ${+(width / height).toFixed(5)}))` };
}

/**
 * A picture with its pins, in a box of its own shape: a bone holds the box until the bytes land, and a picture that
 * does not come says so there, with no pins and never the browser's broken mark. A press on it points at a spot for
 * a new note where `onSpot` is given.
 */
function Spotted({
  p,
  pins,
  draft,
  next,
  onSpot,
  box,
  lazy,
}: {
  p: Shown;
  pins: readonly { note: SetNote; n: number }[];
  draft: Draft | null;
  next: number;
  onSpot?: (spot: Draft) => void;
  box: CSSProperties;
  lazy?: boolean;
}) {
  const inBones = useInBones();
  // What became of these bytes, kept for the address it happened to: a new address waits again.
  const [settled, setSettled] = useState<{ src: string; drawn: boolean } | null>(null);
  const landed = settled?.src === p.src;
  if (inBones) return <Bone className="shrink-0 rounded-md" style={box} />;
  if (landed && settled?.drawn === false)
    return (
      <div data-picture={p.id} className="flex shrink-0 items-center justify-center rounded-md bg-muted p-2 text-center" style={box}>
        <p className="text-[13px] leading-5 text-muted-foreground">This picture is gone.</p>
      </div>
    );
  const point = (e: MouseEvent<HTMLButtonElement>) => {
    const at = e.currentTarget.getBoundingClientRect();
    if (!at.width || !at.height) return;
    const clamp = (v: number) => Math.min(1, Math.max(0, Math.round(v * 1000) / 1000));
    onSpot?.({ picture: p.id, x: clamp((e.clientX - at.left) / at.width), y: clamp((e.clientY - at.top) / at.height) });
  };
  const inside = (
    <>
      {/* Under the picture, which paints over it as it draws. */}
      {!landed && <Bone className="absolute inset-0 size-full rounded-md" />}
      <img
        src={p.src}
        alt={p.caption || p.label || ""}
        draggable={false}
        loading={lazy ? "lazy" : undefined}
        decoding="async"
        onLoad={() => setSettled({ src: p.src, drawn: true })}
        onError={() => setSettled({ src: p.src, drawn: false })}
        className={cn("absolute inset-0 size-full rounded-md object-contain", IMAGE)}
      />
      {pins.map(({ note, n }) => (
        <Pin key={note.id} n={n} done={note.done} x={note.x} y={note.y} />
      ))}
      {draft?.picture === p.id && <Pin n={next} x={draft.x} y={draft.y} />}
    </>
  );
  return onSpot ? (
    <button
      type="button"
      data-picture={p.id}
      onClick={point}
      aria-label={`Point at a spot on ${p.label || "this picture"} for a note`}
      className="relative block shrink-0 cursor-crosshair rounded-md"
      style={box}
    >
      {inside}
    </button>
  ) : (
    <div data-picture={p.id} className="relative shrink-0" style={box}>
      {inside}
    </div>
  );
}

/** A picture in the strip under One: asked for only as it nears the view, and an empty place where it did not come. */
function Thumb({ p, current }: { p: Shown; current: boolean }) {
  const inBones = useInBones();
  const [gone, setGone] = useState<string | null>(null);
  const box = cn("h-12 w-20 rounded-md bg-muted", current && "ring-2 ring-primary ring-offset-2 ring-offset-background");
  if (inBones) return <Bone className="h-12 w-20 rounded-md" />;
  if (gone === p.src) return <span className={cn("block", box)} />;
  return <img src={p.src} alt="" draggable={false} loading="lazy" decoding="async" onError={() => setGone(p.src)} className={cn(box, "object-cover", IMAGE)} />;
}

function Caption({ p, className }: { p: Shown; className?: string }) {
  if (!p.label && !p.caption) return null;
  return (
    <div className={cn("flex min-w-0 flex-col", className)}>
      {p.label && <span className="text-[13px] leading-5 font-medium">{p.label}</span>}
      {p.caption && <p className="text-[13px] leading-5 text-pretty text-muted-foreground">{p.caption}</p>}
    </div>
  );
}

/* ---------------------------------------------------------------- the notes column */

function Disc({ n, done }: { n: number; done?: boolean }) {
  return (
    <span
      className={cn(
        "mt-px flex size-5 shrink-0 items-center justify-center rounded-full text-[11px] leading-none font-medium tabular-nums",
        done ? "bg-muted text-muted-foreground" : "bg-primary text-primary-foreground",
      )}
    >
      {n}
    </span>
  );
}

function Note({ note, n, names, edit, editable }: { note: SetNote; n: number; names: Record<string, string>; edit: Edit; editable: boolean }) {
  const [reply, setReply] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (ops: PictureOp[]) => {
    setBusy(true);
    const ok = await edit(ops);
    setBusy(false);
    return ok;
  };
  const answer = async () => {
    if (reply?.trim() && (await run([{ op: "answer", note: note.id, text: reply.trim() }]))) setReply(null);
  };
  return (
    <li className="grid grid-cols-[20px_minmax(0,1fr)] gap-x-2.5">
      <Disc n={n} done={note.done} />
      <div className="flex min-w-0 flex-col">
        <p className={cn("text-[13px] leading-5 break-words whitespace-pre-wrap", note.done && "text-muted-foreground")}>{note.text}</p>
        <span className="text-xs leading-4 text-muted-foreground">{`${whoOf(note.by, names)}, ${dayTime(note.at)}`}</span>
        {note.answers.map((a, i) => (
          <div key={i} className="mt-2.5 flex flex-col">
            <p className="text-[13px] leading-5 break-words whitespace-pre-wrap">{a.text}</p>
            <span className="text-xs leading-4 text-muted-foreground">{`${whoOf(a.by, names)}, ${dayTime(a.at)}`}</span>
          </div>
        ))}
        {!editable ? null : reply === null ? (
          <div className="mt-1 -ms-2 flex gap-0.5">
            <Button variant="ghost" size="xs" className="text-muted-foreground" disabled={busy} onClick={() => setReply("")}>
              Reply
            </Button>
            <Button variant="ghost" size="xs" className="text-muted-foreground" disabled={busy} onClick={() => void run([{ op: "done", note: note.id, done: !note.done }])}>
              {note.done ? "Reopen" : "Done"}
            </Button>
            <Button variant="ghost" size="xs" className="text-muted-foreground" disabled={busy} onClick={() => void run([{ op: "remove", note: note.id }])}>
              Delete
            </Button>
          </div>
        ) : (
          <div className="mt-2 flex flex-col gap-2">
            <Textarea
              autoFocus
              aria-label="Reply"
              placeholder="Reply"
              value={reply}
              maxLength={4000}
              className="min-h-14"
              onChange={(e) => setReply(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void answer();
                }
                if (e.key === "Escape") {
                  e.stopPropagation();
                  setReply(null);
                }
              }}
            />
            <div className="flex justify-end gap-1">
              <Button variant="ghost" size="xs" onClick={() => setReply(null)}>
                Cancel
              </Button>
              <Button size="xs" disabled={busy || !reply.trim()} onClick={() => void answer()}>
                Reply
              </Button>
            </div>
          </div>
        )}
      </div>
    </li>
  );
}

function Notes({
  notes,
  numbers,
  names,
  draft,
  edit,
  editable,
  clear,
}: {
  notes: readonly SetNote[];
  numbers: Map<string, number>;
  names: Record<string, string>;
  draft: Draft | null;
  edit: Edit;
  editable: boolean;
  clear: () => void;
}) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (draft) field.current?.focus();
  }, [draft]);
  const add = async () => {
    if (!draft || !text.trim() || busy) return;
    setBusy(true);
    const ok = await edit([{ op: "note", picture: draft.picture, x: draft.x, y: draft.y, text: text.trim() }]);
    setBusy(false);
    if (ok) {
      setText("");
      clear();
    }
  };
  return (
    <aside aria-label="Notes" className="flex min-h-0 flex-col border-s border-border @max-[720px]/set:border-s-0 @max-[720px]/set:border-t">
      <h3 className="px-4 pt-4 pb-2 text-[13px] leading-5 font-medium">Notes</h3>
      <ol className="flex min-h-0 flex-1 flex-col gap-4 overflow-x-hidden overflow-y-auto px-4 pb-4">
        {notes.map((note) => (
          <Note key={note.id} note={note} n={numbers.get(note.id) ?? 0} names={names} edit={edit} editable={editable} />
        ))}
      </ol>
      {editable && (
      <div className="flex flex-col gap-2 border-t border-border p-3">
        <Textarea
          ref={field}
          aria-label="New note"
          placeholder={draft ? "Write the note" : "Point at a spot, then write"}
          disabled={!draft || busy}
          value={text}
          maxLength={4000}
          className="min-h-14"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void add();
            }
            if (e.key === "Escape" && draft) {
              e.stopPropagation();
              clear();
            }
          }}
        />
        {draft && (
          <div className="flex justify-end gap-1">
            <Button variant="ghost" size="xs" onClick={clear}>
              Cancel
            </Button>
            <Button size="xs" disabled={busy || !text.trim()} onClick={() => void add()}>
              Add note
            </Button>
          </div>
        )}
      </div>
      )}
    </aside>
  );
}

/* ---------------------------------------------------------------- a picture's label and caption */

function CaptionDialog({ p, edit, close }: { p: Shown; edit: Edit; close: () => void }) {
  const [label, setLabel] = useState(p.label ?? "");
  const [caption, setCaption] = useState(p.caption ?? "");
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    const ok = await edit([{ op: "caption", picture: p.id, label: label.trim(), caption: caption.trim() }]);
    setBusy(false);
    if (ok) close();
  };
  return (
    <Modal title="Caption" onClose={close} busy={busy}>
      <ModalBody>
        <Input aria-label="Label" placeholder="Label" autoFocus value={label} maxLength={200} onChange={(e) => setLabel(e.target.value)} />
        <Textarea aria-label="Caption" placeholder="Caption" value={caption} maxLength={4000} onChange={(e) => setCaption(e.target.value)} />
      </ModalBody>
      <DialogFooter onCancel={close} confirmLabel="Save" pending={busy} disabled={label.trim() === (p.label ?? "") && caption.trim() === (p.caption ?? "")} onConfirm={() => void save()} />
    </Modal>
  );
}

/* ---------------------------------------------------------------- the set */

/** Every note's number: its place among the set's notes, the same on its pin and in the column. */
export const numbersOf = (notes: readonly SetNote[]): Map<string, number> => new Map(notes.map((note, i) => [note.id, i + 1]));

/** Which pictures a layout shows from `at`: one, the pair it starts, or all. */
export function shownOf(pictures: readonly Shown[], layout: PictureLayout, at: number): Shown[] {
  if (layout === "walk") return [...pictures];
  if (layout === "pair") return pictures.slice(at, at + 2);
  return pictures.slice(at, at + 1);
}

/** Heights for All that keep the pictures' sizes true to each other: the tallest at `tallest` px. */
export function walkHeights(pictures: readonly Shown[], tallest: number): number[] {
  const most = Math.max(0, ...pictures.map((p) => p.h ?? 0));
  return pictures.map((p) => (most && p.h ? Math.max(48, Math.round((p.h / most) * tallest)) : tallest));
}

export function PictureSetBody({ view, edit }: { view: PictureSetView; edit: Edit }) {
  const [at, setAt] = useState(0);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [captioning, setCaptioning] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  // Which layout shows is the window's own, from the set's default: switching it never writes.
  const [layout, setLayout] = useState<PictureLayout>(view.layout);
  const { pictures, notes, names, editable } = view;
  const spot = editable ? setDraft : undefined;
  const count = pictures.length;
  const step = layout === "pair" ? 2 : 1;
  const index = Math.min(at, Math.max(0, count - 1));
  const current = pictures[index];
  const shown = shownOf(pictures, layout, index);
  const visible = new Set(shown.map((p) => p.id));
  const numbers = numbersOf(notes);
  const pinsOf = (id: string) => notes.filter((n) => n.picture === id).map((note) => ({ note, n: numbers.get(note.id) ?? 0 }));
  const listed = notes.filter((n) => visible.has(n.picture));
  const next = notes.length + 1;

  const picker = usePicturePicker((files) => {
    setAdding(true);
    void addOps(files, count ? index + 1 : 0)
      .then(async (ops) => {
        if (ops.length && (await edit(ops))) setAt(count ? index + 1 : 0);
      })
      .finally(() => setAdding(false));
  });

  const move = (by: number) => {
    const ids = pictures.map((p) => p.id);
    const to = index + by;
    [ids[index], ids[to]] = [ids[to], ids[index]];
    void edit([{ op: "order", pictures: ids }]).then((ok) => ok && setAt(to));
  };
  const remove = async () => {
    if (!current) return;
    const yes = await confirmAction({ title: "Remove this picture?", body: "Its notes go with it.", action: "Remove", danger: true });
    if (yes) await edit([{ op: "remove", picture: current.id }]);
  };
  const rows = (): MenuRow[] => [
    { kind: "item", id: "caption", label: "Edit caption…" },
    { kind: "item", id: "left", label: "Move earlier", disabled: index === 0 },
    { kind: "item", id: "right", label: "Move later", disabled: index >= count - 1 },
    { kind: "sep" },
    { kind: "item", id: "remove", label: "Remove picture", danger: true },
  ];
  const pick = (id: string) => {
    if (!current) return;
    if (id === "caption") setCaptioning(current.id);
    if (id === "left") move(-1);
    if (id === "right") move(1);
    if (id === "remove") void remove();
  };
  const go = (to: number) => {
    setAt(Math.min(Math.max(0, to), Math.max(0, count - step)));
    setDraft(null);
  };
  const editing = pictures.find((p) => p.id === captioning);
  // A set he cannot write has a Notes column only where there is a note to read.
  const column = count > 0 && (editable || notes.length > 0);

  return (
    <div className="@container/set flex min-h-0 flex-1 flex-col">
      {editable && picker.field}
      <div className="flex h-11 shrink-0 items-center gap-2 border-b border-border px-5 @max-[560px]/set:px-3">
        <ToggleGroup size="sm" aria-label="Layout" value={[layout]} onValueChange={(v: unknown[]) => v[0] && setLayout(v[0] as PictureLayout)}>
          {(Object.keys(LAYOUT_WORD) as PictureLayout[]).map((l) => (
            <ToggleGroupItem key={l} value={l} className="px-2.5 text-[13px]">
              {LAYOUT_WORD[l]}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        {layout !== "walk" && count > step && (
          <div className="flex items-center">
            <Button variant="ghost" size="icon-sm" aria-label="Previous picture" disabled={index === 0} onClick={() => go(index - step)}>
              <ChevronLeft aria-hidden />
            </Button>
            <span className="min-w-9 text-center text-xs text-muted-foreground tabular-nums">{`${index + 1}/${count}`}</span>
            <Button variant="ghost" size="icon-sm" aria-label="Next picture" disabled={index + step >= count} onClick={() => go(index + step)}>
              <ChevronRight aria-hidden />
            </Button>
          </div>
        )}
        <div className="ms-auto flex items-center gap-1">
          {editable && count > 0 && (
            <Button variant="ghost" size="sm" aria-label="Add picture" className="text-muted-foreground @max-[560px]/set:px-1.5" disabled={adding} onClick={picker.open}>
              <Plus aria-hidden />
              <span className="@max-[560px]/set:sr-only">Add picture</span>
            </Button>
          )}
          {editable && current && layout !== "walk" && (
            <RowsMenu
              label="Picture"
              align="end"
              rows={rows}
              onPick={pick}
              trigger={
                <Button variant="ghost" size="icon-sm" aria-label="More for this picture" className="text-muted-foreground">
                  <MoreHorizontal aria-hidden />
                </Button>
              }
            />
          )}
        </div>
      </div>

      <div className={cn("grid min-h-0 flex-1 @max-[720px]/set:auto-rows-max @max-[720px]/set:grid-cols-1 @max-[720px]/set:overflow-x-hidden @max-[720px]/set:overflow-y-auto", column ? "grid-cols-[minmax(0,1fr)_272px]" : "grid-cols-1")}>
        <div className="flex min-h-0 flex-col gap-3 overflow-auto px-5 py-4 @max-[560px]/set:px-3">
          {!count ? (
            <div className={cn(GROUND, "min-h-80 flex-1 @max-[560px]/set:min-h-48 @max-[560px]/set:p-3")}>
              {editable ? (
                <Button variant="outline" size="sm" disabled={adding} onClick={picker.open}>
                  <Plus aria-hidden />
                  Add picture
                </Button>
              ) : (
                <p className="text-[13px] leading-5 text-muted-foreground">No pictures</p>
              )}
            </div>
          ) : layout === "one" && current ? (
            <>
              <div className={cn(GROUND, "min-h-80 flex-1 @max-[560px]/set:min-h-48 @max-[560px]/set:p-3")}>
                <Spotted p={current} pins={pinsOf(current.id)} draft={draft} next={next} {...(spot ? { onSpot: spot } : {})} box={boxOf(current, "min(62vh, 720px)")} />
              </div>
              <Caption p={current} />
              {count > 1 && (
                <div role="list" aria-label="Pictures" className="flex gap-2 overflow-x-auto pt-1 pb-0.5 ps-0.5">
                  {pictures.map((p, i) => (
                    <button
                      key={p.id}
                      type="button"
                      role="listitem"
                      aria-current={i === index}
                      aria-label={p.label || `Picture ${i + 1}`}
                      onClick={() => go(i)}
                      className="flex w-20 shrink-0 flex-col gap-1 rounded-md text-start"
                    >
                      <Thumb p={p} current={i === index} />
                      <span className={cn("truncate text-xs leading-4", i === index ? "text-foreground" : "text-muted-foreground")}>{p.label || `${i + 1}`}</span>
                    </button>
                  ))}
                </div>
              )}
            </>
          ) : layout === "pair" ? (
            <div className="grid grid-cols-2 gap-4 @max-[560px]/set:grid-cols-1">
              {shown.map((p) => (
                <figure key={p.id} className="flex min-w-0 flex-col gap-2">
                  <span className="truncate text-[13px] leading-5 font-medium">{p.label || `Picture ${pictures.indexOf(p) + 1}`}</span>
                  <div className={cn(GROUND, "min-h-60 p-4")}>
                    <Spotted p={p} pins={pinsOf(p.id)} draft={draft} next={next} {...(spot ? { onSpot: spot } : {})} box={boxOf(p, "56vh")} lazy />
                  </div>
                  {p.caption && <figcaption className="text-[13px] leading-5 text-pretty text-muted-foreground">{p.caption}</figcaption>}
                </figure>
              ))}
            </div>
          ) : (
            <Walk pictures={pictures} pinsOf={pinsOf} draft={draft} next={next} {...(spot ? { onSpot: spot } : {})} />
          )}
        </div>
        {column && <Notes notes={listed} numbers={numbers} names={names} draft={draft} edit={edit} editable={editable} clear={() => setDraft(null)} />}
      </div>
      {editing && <CaptionDialog p={editing} edit={edit} close={() => setCaptioning(null)} />}
    </div>
  );
}

function Walk({
  pictures,
  pinsOf,
  draft,
  next,
  onSpot,
}: {
  pictures: readonly Shown[];
  pinsOf: (id: string) => { note: SetNote; n: number }[];
  draft: Draft | null;
  next: number;
  onSpot?: (spot: Draft) => void;
}) {
  const heights = walkHeights(pictures, 420);
  return (
    <div className="flex items-start gap-3 overflow-x-auto pb-2">
      {pictures.map((p, i) => (
        <div key={p.id} className="flex shrink-0 items-start gap-3">
          {i > 0 && <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" style={{ marginTop: 20 + heights[i] / 2 - 8 }} />}
          <figure className="flex w-min min-w-32 flex-col gap-2">
            <span className="truncate text-[13px] leading-5 font-medium">{p.label || `${i + 1}`}</span>
            <Spotted
              p={p}
              pins={pinsOf(p.id)}
              draft={draft}
              next={next}
              {...(onSpot ? { onSpot } : {})}
              box={{ height: heights[i], aspectRatio: `${sizeOf(p).width} / ${sizeOf(p).height}` }}
              lazy
            />
            {p.caption && <figcaption className="text-[13px] leading-5 text-pretty text-muted-foreground">{p.caption}</figcaption>}
          </figure>
        </div>
      ))}
    </div>
  );
}

/* ---------------------------------------------------------------- reading a set from its host */

/** A set read from its host, read again on each `resources-pictures` push of a newer rev and each new socket. */
export function usePictureSet(host: string, id: string) {
  const [view, setView] = useState<PictureSetView | null>(null);
  const [gone, setGone] = useState<string | null>(null);
  const rev = useRef(-1);
  useEffect(() => {
    const link = registry.linkOf(host);
    let alive = true;
    rev.current = -1;
    setView(null);
    setGone(null);
    const read = () =>
      void link.request<PictureSetView>("resources.pictures.get", { id, watch: true }, { retry: false }).then(
        (next) => {
          if (!alive || next.rev < rev.current) return;
          rev.current = next.rev;
          setView(next);
        },
        (err) => alive && setGone(workErrorWords(err) || "This set cannot be opened."),
      );
    read();
    const offPush = link.onPush((push) => {
      if ("push" in push && push.push === "resources-pictures" && push.id === id && push.rev !== rev.current) read();
    });
    const offOpen = link.onOpen(read);
    return () => {
      alive = false;
      offPush();
      offOpen();
    };
  }, [host, id]);
  const edit: Edit = async (ops) => {
    try {
      const next = await registry.linkOf(host).request<PictureSetView>("resources.pictures.edit", { id, ops }, { retry: false });
      if (next.rev >= rev.current) {
        rev.current = next.rev;
        setView(next);
      }
      return true;
    } catch (err) {
      say(err, "That did not save.");
      return false;
    }
  };
  return { view, gone, edit };
}

type Opened = { host: string; id: string; title: string };
let opened: Opened | null = null;
const listeners = new Set<() => void>();
const subscribe = (f: () => void): (() => void) => (listeners.add(f), () => void listeners.delete(f));
const publish = (next: Opened | null): void => {
  opened = next;
  listeners.forEach((f) => f());
};

/** Opens a set in the reader below. */
export const showSet = (host: string, id: string, title: string): void => publish({ host, id, title });

const STILL: Edit = async () => false;
/** The shape a set waits in (docs/agents/loading-bones.md): three pictures, the first with two notes. */
export const SAMPLE_SET: PictureSetView = {
  id: "sample:set",
  title: "Sign-in, before and after",
  rev: 0,
  layout: "one",
  private: false,
  editable: false,
  pictures: [
    { id: "sample:a", src: "", label: "Before", caption: "Three fields and a grey button.", by: "you", at: Date.UTC(2026, 0, 5, 17, 5), w: 1280, h: 800 },
    { id: "sample:b", src: "", label: "After", by: "you", at: Date.UTC(2026, 0, 5, 17, 5), w: 1280, h: 800 },
    { id: "sample:c", src: "", label: "Sent", by: "you", at: Date.UTC(2026, 0, 5, 17, 5), w: 1280, h: 800 },
  ],
  notes: [
    { id: "sample:n1", picture: "sample:a", x: 0.4, y: 0.4, text: "Who needs a username here?", by: "you", at: Date.UTC(2026, 0, 5, 17, 5), rev: 0, answers: [{ text: "Dropped it; email is the name.", by: "you", at: Date.UTC(2026, 0, 5, 17, 6) }] },
    { id: "sample:n2", picture: "sample:a", x: 0.6, y: 0.7, text: "The button reads as disabled.", by: "you", at: Date.UTC(2026, 0, 5, 17, 7), rev: 0, answers: [] },
  ],
  names: {},
};

/**
 * The set's window: the app's large dialog under the set's title. While the set is on its way its bones are the
 * body itself drawn from the sample; a set that did not open says why.
 */
export function SetWindow({ title, view, gone, edit, onClose }: { title: string; view: PictureSetView | null; gone: string | null; edit: Edit; onClose: () => void }) {
  return (
    <Modal title={view?.title || title} onClose={onClose} size="lg" className="h-[calc(100vh-4rem)] sm:max-w-[min(1240px,calc(100%-2rem))]">
      {gone ? (
        <p className="px-5 py-4 text-[13px] text-muted-foreground">{gone}</p>
      ) : (
        <Region loading={!view} label="Loading" className="flex min-h-0 flex-1 flex-col" bones={() => <PictureSetBody view={SAMPLE_SET} edit={STILL} />}>
          {view && <PictureSetBody view={view} edit={edit} />}
        </Region>
      )}
    </Modal>
  );
}

function SetDialog({ shown }: { shown: Opened }) {
  const { view, gone, edit } = usePictureSet(shown.host, shown.id);
  return <SetWindow title={shown.title} view={view} gone={gone} edit={edit} onClose={() => publish(null)} />;
}

/** The set he opened, in the app's large dialog. Mounted once by the Resources screen. */
export function PicturesReader() {
  const shown = useSyncExternalStore(subscribe, () => opened);
  return shown ? <SetDialog key={`${shown.host}:${shown.id}`} shown={shown} /> : null;
}
