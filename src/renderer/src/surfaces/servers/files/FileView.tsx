import { lazy, Suspense, useEffect, useId, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { ArrowLeft } from "../../../chrome/icons";
import { Bones, Region } from "../../../components/bones";
import { Tip } from "../../../components/tip";
import { BusyLabel, Button } from "../../../components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "../../../components/ui/empty";
import { loadToast } from "../../../components/ui/toaster";
import { useDocumentVisible, usePaneVisible } from "../../../hooks/paneVisibility";
import { registerEditorFlusher } from "../../../lib/editorFlush";
import { keyHint } from "../../../lib/keys";
import { faultOf } from "./ends";
import { keysTo } from "./keysTo";
import { FOLLOW_MS, LogTail } from "./log";
import type { OpenFile } from "./openFile";
import { useStore } from "./store";

const TextEditor = lazy(() => import("../../../work/files/FileTextEditor").then((m) => ({ default: m.FileTextEditor })));
const PdfPages = lazy(() => import("./PdfPages").then((m) => ({ default: m.PdfPages })));

const TextBones = () => (
  <Bones label="Loading the file" fill>
    <div className="flex flex-col gap-1 px-5 py-4 font-mono text-[13px] leading-5">
      {["server {", "listen 443 ssl http2;", "server_name www.example.com;", "location / {", "proxy_pass http://127.0.0.1:3000;", "proxy_set_header Host $host;", "}", "}"].map((line, i) => (
        <span key={i} className="w-fit">
          {line}
        </span>
      ))}
    </div>
  </Bones>
);

const saveNow = (open: OpenFile): Promise<boolean> =>
  open.save().catch((err: unknown) => {
    void loadToast().then((toast) => toast.error(faultOf(err).words));
    return false;
  });

/** A file open in its pane, over the folder it lies in: text to change and save where it lies, a log's end, a picture, a PDF. */
export function FileView({ open, onBack }: { open: OpenFile; onBack(): void }) {
  const { face, dirty, saving } = useStore(open);
  const text = face.is === "text";
  const root = useRef<HTMLDivElement>(null);
  // the file itself takes his keys, no button of it: a button's tooltip would take his Escape
  useEffect(() => keysTo(root.current), []);
  // the app takes ⌘S before the page does, and asks who holds the focus (lib/saveKey.ts)
  const id = useId();
  useEffect(() => registerEditorFlusher(`server-file:${id}`, () => saveNow(open), () => !!root.current?.contains(document.activeElement)), [id, open]);
  return (
    <div
      ref={root}
      tabIndex={-1}
      className="flex min-h-0 flex-1 flex-col outline-none"
      data-servers-file={face.is}
      onKeyDown={(event) => {
        if (event.key === "Escape" && !event.defaultPrevented && !text) {
          event.stopPropagation();
          onBack();
        }
      }}
    >
      <header className="flex h-10 shrink-0 items-center gap-1 border-b border-border px-1.5">
        <Tip label="Back to the folder">
          <Button variant="ghost" size="icon-sm" aria-label="Back to the folder" className="text-muted-foreground" onClick={onBack}>
            <ArrowLeft />
          </Button>
        </Tip>
        <h2 className="min-w-0 truncate px-1 text-[13px] leading-5 font-medium text-foreground">{open.name}</h2>
        {dirty ? <span role="img" aria-label="Unsaved changes" className="size-1.5 shrink-0 rounded-full bg-foreground" /> : null}
        <span className="flex-1" />
        {text && dirty ? (
          <Button size="sm" variant="ghost" disabled={saving} className="text-muted-foreground" onClick={() => open.revert()}>
            Undo changes
          </Button>
        ) : null}
        {text ? (
          <Tip label="Save" shortcut={keyHint("mod+S")}>
            <Button size="sm" variant="secondary" disabled={!dirty || saving} onClick={() => void saveNow(open)}>
              <BusyLabel busy={saving} label={open.files.name.length > 18 ? "Save" : `Save to ${open.files.name}`} />
            </Button>
          </Tip>
        ) : null}
        {face.is === "log" && face.editable ? (
          <Button size="sm" variant="ghost" className="text-muted-foreground" onClick={() => void open.load("text")}>
            Edit
          </Button>
        ) : null}
      </header>
      {face.is === "waiting" ? (
        <TextBones />
      ) : face.is === "text" ? (
        <Suspense fallback={<TextBones />}>
          <TextEditor key={face.at} name={open.name} path={open.file} text={face.text.text} readOnly={false} place={open.place} onChange={(typed) => open.typedNow(typed)} />
          <KeysToText key={`keys-${face.at}`} root={root} />
        </Suspense>
      ) : face.is === "log" ? (
        <LogView open={open} />
      ) : face.is === "picture" ? (
        <div className="grid min-h-0 flex-1 place-items-center overflow-hidden p-4">
          <img src={face.url} alt={open.name} draggable={false} className="max-h-full max-w-full rounded-sm object-contain outline-1 -outline-offset-1 outline-(--image-outline)" />
        </div>
      ) : face.is === "pdf" ? (
        <Suspense fallback={<TextBones />}>
          <PdfPages bytes={face.bytes} name={open.name} />
        </Suspense>
      ) : (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>{face.is === "none" ? "No preview" : "Could not open it"}</EmptyTitle>
            <EmptyDescription>{face.is === "none" ? face.why : face.words}</EmptyDescription>
          </EmptyHeader>
          {face.is === "fault" ? (
            <EmptyContent>
              <Button size="sm" variant="secondary" onClick={() => void open.load()}>
                Try again
              </Button>
            </EmptyContent>
          ) : null}
        </Empty>
      )}
    </div>
  );
}

/** Beside the editor, so it runs once the editor is there: the caret stands in the text. */
function KeysToText({ root }: { root: RefObject<HTMLDivElement | null> }) {
  useEffect(() => keysTo(root.current?.querySelector<HTMLElement>("[data-file-text] [contenteditable=true]")), [root]);
  return null;
}

/** A log's end. It follows what is added while he stands at its foot, and holds still while he reads above. */
function LogView({ open }: { open: OpenFile }) {
  const [tail] = useState(() => new LogTail(open.files, open.file));
  const { parts, before, following, waiting, anew, fault } = useStore(tail);
  const shown = usePaneVisible();
  const seen = useDocumentVisible();
  const box = useRef<HTMLDivElement>(null);
  const foot = useRef(true);
  const top = useRef<{ id: number; height: number } | null>(null);
  useEffect(() => {
    if (!waiting) keysTo(box.current);
  }, [waiting]);
  const live = following && shown && seen;
  useEffect(() => {
    if (!live) return;
    let over = false;
    let timer: ReturnType<typeof setTimeout>;
    // each look waits for the one before: a slow line is not asked twice at once
    const look = async (): Promise<void> => {
      await tail.more();
      if (!over) timer = setTimeout(() => void look(), FOLLOW_MS);
    };
    void look();
    return () => {
      over = true;
      clearTimeout(timer);
    };
  }, [live, tail]);
  const first = parts[0]?.id;
  const last = parts.at(-1)?.id;
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    // lines put above what he reads leave it where it was
    if (top.current && top.current.id !== first && !foot.current) el.scrollTop += el.scrollHeight - top.current.height;
    else if (foot.current) el.scrollTop = el.scrollHeight;
    if (first !== undefined) top.current = { id: first, height: el.scrollHeight };
  }, [first, last]);
  return (
    <>
      <Region loading={waiting} fill label="Loading the log" bones={<LogBones />}>
        <div
          ref={box}
          tabIndex={0}
          aria-label={open.name}
          role="log"
          aria-live="off"
          className="focus-ring min-h-0 flex-1 overflow-x-hidden overflow-y-auto"
          onScroll={(event) => {
            const el = event.currentTarget;
            foot.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
          }}
        >
          {before > 0 ? (
            <div className="flex justify-center py-2">
              <Button size="xs" variant="ghost" className="text-muted-foreground" onClick={() => void tail.earlier()}>
                Show earlier lines
              </Button>
            </div>
          ) : null}
          <pre className="px-3 py-2 font-mono text-xs leading-5 wrap-anywhere whitespace-pre-wrap text-foreground">
            {parts.map((part) => (
              <span key={part.id}>{part.text}</span>
            ))}
          </pre>
        </div>
      </Region>
      <footer className="flex h-9 shrink-0 items-center gap-2 border-t border-border ps-3 pe-1.5 text-xs text-muted-foreground">
        <span role={fault ? "alert" : undefined} className={fault ? "min-w-0 truncate text-destructive" : "min-w-0 truncate"}>
          {fault ?? (anew ? "The file was started anew" : following ? "Following" : "Paused")}
        </span>
        <span className="flex-1" />
        <Button size="xs" variant="ghost" onClick={() => tail.set({ following: !following })}>
          {following ? "Pause" : "Follow"}
        </Button>
      </footer>
    </>
  );
}
const LogBones = () => (
  <div className="flex flex-col px-3 py-2 font-mono text-xs leading-5">
    {Array.from({ length: 14 }, (_, i) => (
      <span key={i} className="w-fit">{`203.0.113.${i} GET /api/items/${i * 37} 200 ${"0.0".repeat((i % 4) + 1)}`}</span>
    ))}
  </div>
);
