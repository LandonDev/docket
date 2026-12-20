import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type MouseEvent } from "react";
import { PICTURE_BYTES_MAX, type PictureLayout, type PictureOp, type PictureSetView, type SetNote } from "@shared/contract-resources-pictures";
import { Modal, ModalBody } from "../../../../chrome/Modal";
import { DialogFooter } from "../../../../chrome/ConfirmDialog";
import { confirmAction } from "../../../../chrome/confirmQueue";
import { ChevronLeft, ChevronRight, MoreHorizontal, Plus } from "../../../../chrome/icons";
import { RowsMenu, type MenuRow } from "../../../../chrome/menuRows";
import { Region } from "../../../../components/bones";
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
 * caption under each picture, notes on a spot as numbered pins with the Notes column beside. He and a thread both
 * edit; every picture is a `tempcode-asset://` token of the set's host, never a path.
 */

type Shown = PictureSetView["pictures"][number];
export type Edit = (ops: PictureOp[]) => Promise<boolean>;

const LAYOUT_WORD: Record<PictureLayout, string> = { one: "One", pair: "Side by side", walk: "All" };
const IMAGE = "outline-1 -outline-offset-1 outline-(--image-outline)";
const GROUND = "flex items-center justify-center rounded-lg bg-muted p-6";

const say = (err: unknown, words: string): void => void loadToast().then((toast) => toast.error(workErrorWords(err) || words));
const whoOf = (by: string, names: Record<string, string>): string => (by === "you" ? "You" : (names[by] ?? "A thread"));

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
        "pointer-events-none absolute flex size-5 -translate-1/2 items-center justify-center rounded-full text-[11px] leading-none font-medium tabular-nums shadow-[0_1px_3px_oklch(0_0_0/0.35)] ring-2 ring-background",
        done ? "bg-muted-foreground text-background" : "bg-primary text-primary-foreground",
      )}
    >
      {n}
    </span>
  );
}

/** A picture with its pins; a press on it points at a spot for a new note. */
function Spotted({
  p,
  pins,
  draft,
  next,
  onSpot,
  className,
  style,
}: {
  p: Shown;
  pins: readonly { note: SetNote; n: number }[];
  draft: Draft | null;
  next: number;
  onSpot: (spot: Draft) => void;
  className?: string;
  style?: CSSProperties;
}) {
  const point = (e: MouseEvent<HTMLButtonElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    if (!box.width || !box.height) return;
    const clamp = (v: number) => Math.min(1, Math.max(0, Math.round(v * 1000) / 1000));
    onSpot({ picture: p.id, x: clamp((e.clientX - box.left) / box.width), y: clamp((e.clientY - box.top) / box.height) });
  };
  return (
    <button
      type="button"
      onClick={point}
      aria-label={`Point at a spot on ${p.label || "this picture"} for a note`}
      className={cn("relative block cursor-crosshair rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring", className)}
      style={style}
    >
      <img src={p.src} alt={p.caption || p.label || ""} draggable={false} className={cn("block size-full max-h-[inherit] rounded-md object-contain", IMAGE)} />
      {pins.map(({ note, n }) => (
        <Pin key={note.id} n={n} done={note.done} x={note.x} y={note.y} />
      ))}
      {draft?.picture === p.id && <Pin n={next} x={draft.x} y={draft.y} />}
    </button>
  );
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

function Note({ note, n, names, edit }: { note: SetNote; n: number; names: Record<string, string>; edit: Edit }) {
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
    <li className="group/note grid grid-cols-[20px_minmax(0,1fr)] gap-x-2.5">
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
        {reply === null ? (
          <div className="mt-1 -ms-2 flex gap-0.5 group-focus-within/note:opacity-100 group-hover/note:opacity-100 [@media(hover:hover)]:opacity-0">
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
  clear,
}: {
  notes: readonly SetNote[];
  numbers: Map<string, number>;
  names: Record<string, string>;
  draft: Draft | null;
  edit: Edit;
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
      <ol className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 pb-4">
        {notes.map((note) => (
          <Note key={note.id} note={note} n={numbers.get(note.id) ?? 0} names={names} edit={edit} />
        ))}
      </ol>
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
  const { pictures, layout, notes, names } = view;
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

  return (
    <div className="@container/set flex min-h-0 flex-1 flex-col">
      {picker.field}
      <div className="flex h-11 shrink-0 items-center gap-2 border-b border-border px-5 @max-[560px]/set:px-3">
        <ToggleGroup size="sm" aria-label="Layout" value={[layout]} onValueChange={(v: unknown[]) => v[0] && v[0] !== layout && void edit([{ op: "layout", layout: v[0] as PictureLayout }])}>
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
          {count > 0 && (
            <Button variant="ghost" size="sm" aria-label="Add picture" className="text-muted-foreground @max-[560px]/set:px-1.5" disabled={adding} onClick={picker.open}>
              <Plus aria-hidden />
              <span className="@max-[560px]/set:sr-only">Add picture</span>
            </Button>
          )}
          {current && layout !== "walk" && (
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

      <div className={cn("grid min-h-0 flex-1 @max-[720px]/set:grid-cols-1 @max-[720px]/set:overflow-y-auto", count ? "grid-cols-[minmax(0,1fr)_272px]" : "grid-cols-1")}>
        <div className="flex min-h-0 flex-col gap-3 overflow-auto px-5 py-4 @max-[560px]/set:px-3">
          {!count ? (
            <div className={cn(GROUND, "min-h-80 flex-1 @max-[560px]/set:min-h-48 @max-[560px]/set:p-3")}>
              <Button variant="outline" size="sm" disabled={adding} onClick={picker.open}>
                <Plus aria-hidden />
                Add picture
              </Button>
            </div>
          ) : layout === "one" && current ? (
            <>
              <div className={cn(GROUND, "min-h-80 flex-1 @max-[560px]/set:min-h-48 @max-[560px]/set:p-3")}>
                <Spotted p={current} pins={pinsOf(current.id)} draft={draft} next={next} onSpot={setDraft} className="max-h-[min(62vh,720px)] max-w-full" />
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
                      className="flex w-20 shrink-0 flex-col gap-1 rounded-md text-start outline-none"
                    >
                      <img
                        src={p.src}
                        alt=""
                        draggable={false}
                        className={cn("h-12 w-20 rounded-md bg-muted object-cover", IMAGE, i === index && "ring-2 ring-primary ring-offset-2 ring-offset-background")}
                      />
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
                    <Spotted p={p} pins={pinsOf(p.id)} draft={draft} next={next} onSpot={setDraft} className="max-h-[56vh] max-w-full" />
                  </div>
                  {p.caption && <figcaption className="text-[13px] leading-5 text-pretty text-muted-foreground">{p.caption}</figcaption>}
                </figure>
              ))}
            </div>
          ) : (
            <Walk pictures={pictures} pinsOf={pinsOf} draft={draft} next={next} onSpot={setDraft} />
          )}
        </div>
        {count > 0 && <Notes notes={listed} numbers={numbers} names={names} draft={draft} edit={edit} clear={() => setDraft(null)} />}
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
  onSpot: (spot: Draft) => void;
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
              onSpot={onSpot}
              className="w-auto max-w-none"
              style={{ height: heights[i], aspectRatio: p.w && p.h ? `${p.w} / ${p.h}` : undefined }}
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
        (err) => alive && setGone(workErrorWords(err) || "This set is out of reach."),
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

function SetDialog({ shown }: { shown: Opened }) {
  const { view, gone, edit } = usePictureSet(shown.host, shown.id);
  return (
    <Modal title={view?.title || shown.title} onClose={() => publish(null)} size="lg" className="h-[calc(100vh-4rem)] sm:max-w-[min(1240px,calc(100%-2rem))]">
      {gone ? (
        <p className="px-5 py-4 text-[13px] text-muted-foreground">{gone}</p>
      ) : (
        <Region loading={!view} label="Loading" className="flex min-h-0 flex-1 flex-col" bones={<div className="m-5 h-80 rounded-lg bg-muted" />}>
          {view && <PictureSetBody view={view} edit={edit} />}
        </Region>
      )}
    </Modal>
  );
}

/** The set he opened, in the app's large dialog. Mounted once by the Resources screen. */
export function PicturesReader() {
  const shown = useSyncExternalStore(subscribe, () => opened);
  return shown ? <SetDialog key={`${shown.host}:${shown.id}`} shown={shown} /> : null;
}
