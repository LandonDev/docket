import { useLayoutEffect, useRef, useState } from "react";
import { useModalClose } from "../../../chrome/Modal";
import { Button } from "../../../components/ui/button";

/** What an opened page of a master says with it: what it was about, whole, and the way back to where it was shown. */
export type PageWords = { about?: string; show?: () => void };

/**
 * Over an open page (docs/agents/resources.md "A master's pages"): what the page was about in full, four lines of it
 * until he asks for the rest, and the press that closes the reader on the place in the transcript it was shown at.
 */
export function PageAbout({ about, show, onClose }: PageWords & { onClose: () => void }) {
  const close = useModalClose();
  const text = useRef<HTMLParagraphElement>(null);
  const [over, setOver] = useState(false);
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    const box = text.current;
    if (!box) return undefined;
    // Measured only while it is cut: opened, it keeps the button that folds it again.
    const read = () => box.classList.contains("line-clamp-4") && setOver(box.scrollHeight > box.clientHeight + 1);
    read();
    const watch = new ResizeObserver(read);
    watch.observe(box);
    return () => watch.disconnect();
  }, []);
  if (!about && !show) return null;
  const go = () => {
    const leave = () => {
      onClose();
      show?.();
    };
    if (close) close(leave);
    else leave();
  };
  return (
    <div className="flex shrink-0 items-start gap-6 px-5 pt-3" data-page-about="">
      <div className="min-w-0 flex-1">
        {about ? (
          <p ref={text} className={`max-w-[75ch] text-[13px] leading-5 break-words whitespace-pre-line text-muted-foreground ${open ? "" : "line-clamp-4"}`}>
            {about}
          </p>
        ) : null}
        {over ? (
          <Button variant="link" size="xs" aria-expanded={open} className="mt-0.5 px-0 text-muted-foreground" onClick={() => setOpen(!open)}>
            {open ? "Show less" : "Show more"}
          </Button>
        ) : null}
      </div>
      {show ? (
        <Button variant="outline" size="sm" className="shrink-0" onClick={go}>
          Show in transcript
        </Button>
      ) : null}
    </div>
  );
}
