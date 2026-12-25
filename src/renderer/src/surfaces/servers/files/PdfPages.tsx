import { useEffect, useRef, useState } from "react";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../../../components/ui/empty";
import { CSS_PER_POINT, PasswordNeeded, pdfjsEngine, type PdfDoc } from "../../../work/pdf/engine";
import { keysTo } from "./keysTo";

/** A PDF's pages down the pane, each drawn as it comes near. Reading alone: it is changed in the Files place. */
export function PdfPages({ bytes, name }: { bytes: Uint8Array; name: string }) {
  const [doc, setDoc] = useState<PdfDoc | null>(null);
  const [fault, setFault] = useState<string | null>(null);
  const [width, setWidth] = useState(0);
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    let over = false;
    let made: PdfDoc | null = null;
    pdfjsEngine.open({ size: bytes.length, read: async (offset, length) => bytes.slice(offset, offset + length), onFail: (words) => !over && setFault(words) }).then(
      (opened) => {
        made = opened;
        if (over) opened.destroy();
        else setDoc(opened);
      },
      (err: unknown) => !over && setFault(err instanceof PasswordNeeded ? "It needs a password. Copy it to your computer to open it." : "It could not be read as a PDF."),
    );
    return () => {
      over = true;
      made?.destroy();
    };
  }, [bytes]);
  useEffect(() => {
    if (!box) return;
    keysTo(box);
    const observer = new ResizeObserver(() => setWidth(Math.min(768, box.clientWidth - 32)));
    observer.observe(box);
    return () => observer.disconnect();
  }, [box]);
  if (fault)
    return (
      <Empty>
        <EmptyHeader>
          <EmptyTitle>No preview</EmptyTitle>
          <EmptyDescription>{fault}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  return (
    <div ref={setBox} tabIndex={0} aria-label={name} role="document" className="focus-ring flex min-h-0 flex-1 flex-col items-center gap-3 overflow-x-hidden overflow-y-auto p-4">
      {doc && width > 0 && box ? Array.from({ length: doc.pages }, (_, i) => <PdfPage key={i} doc={doc} page={i + 1} width={width} root={box} />) : null}
    </div>
  );
}

function PdfPage({ doc, page, width, root }: { doc: PdfDoc; page: number; width: number; root: HTMLElement }) {
  const host = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const [size, setSize] = useState(() => doc.size(page));
  useEffect(() => {
    if (!host.current) return;
    const observer = new IntersectionObserver(([seen]) => setNear(!!seen?.isIntersecting), { root, rootMargin: "100% 0px" });
    observer.observe(host.current);
    return () => observer.disconnect();
  }, [root]);
  useEffect(() => {
    const el = host.current;
    if (!near || !el) return;
    const stop = new AbortController();
    void doc
      .measure(page)
      .then((at) => {
        if (stop.signal.aborted) return;
        setSize(at);
        return doc.paint(page, el, width / (at.width * CSS_PER_POINT), null, stop.signal);
      })
      .catch(() => undefined);
    return () => {
      stop.abort();
      el.replaceChildren();
      doc.release(page);
    };
  }, [near, doc, page, width]);
  return <div ref={host} role="img" aria-label={`Page ${page}`} className="shrink-0 rounded-sm bg-(--paper) outline-1 -outline-offset-1 outline-(--image-outline)" style={{ width, height: (width * size.height) / size.width }} />;
}
