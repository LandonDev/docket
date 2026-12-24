import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import type { JudgeTask } from "@shared/contract-modelTests";
import { X } from "../../../chrome/icons";
import { ChoiceToggle } from "../../../components/choice-toggle";
import { Button } from "../../../components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogTitle } from "../../../components/ui/dialog";
import { cn } from "../../../lib/cn";
import { keyMove, openPage, step, type KeyMove } from "./judgeKeys";
import { JudgedPage, PagePicker } from "./Page";
import { ResultView } from "./ResultView";

/**
 * A test's pages at the window's size (HtmlRenderViewer's frame): the letters
 * at the top, ← → between them, the rank keys as on the table. Each letter
 * he has seen stays drawn, so going back to one is instant and it stands as
 * he left it. A letter with no page shows its reply.
 */
export function LargePages({
  task,
  letter,
  letters,
  picked,
  rank,
  onPick,
  onLetter,
  onMark,
  onRetry,
  onClose,
}: {
  task: JudgeTask;
  letter: string;
  letters: readonly string[];
  /** The page he chose of a letter's, by letter. */
  picked: Readonly<Record<string, number>>;
  /** The rank control, as the pane draws it. */
  rank: ReactNode;
  onPick: (letter: string, page: number) => void;
  onLetter: (letter: string) => void;
  onMark: (move: KeyMove) => void;
  onRetry: () => void;
  onClose: () => void;
}) {
  const body = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(true);
  const [seen, setSeen] = useState<readonly string[]>([letter]);
  if (!seen.includes(letter)) setSeen([...seen, letter]);
  const turn = (by: -1 | 1) => onLetter(letters[step(letters.indexOf(letter), by, letters.length)] ?? letter);
  // The keyboard goes with the letter: a frame that had it is hidden now, and keys would go nowhere.
  useEffect(() => {
    if (body.current?.contains(document.activeElement)) body.current.focus({ preventScroll: true });
  }, [letter]);
  const pages = task.results.find((r) => r.letter === letter)?.pages ?? [];
  const close = () => setOpen(false);

  function onKey(event: ReactKeyboardEvent<HTMLDivElement>) {
    // The picker's own list is outside this dialog and keeps its keys.
    if (event.nativeEvent.isComposing || !event.currentTarget.contains(event.target as Node)) return;
    const move = keyMove(event, letters.length);
    if (!move || "reveal" in move || "reason" in move || ("move" in move && move.move === "test")) return;
    event.preventDefault();
    event.stopPropagation();
    if ("move" in move) turn(move.by);
    else onMark(move);
  }

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? null : close())} onOpenChangeComplete={(now) => (now ? null : onClose())}>
      <DialogContent size="full" showCloseButton={false} initialFocus={body} onKeyDownCapture={onKey} className="flex flex-col gap-0 overflow-hidden rounded-2xl bg-background p-0 shadow-overlay ring-1 ring-border">
        <DialogTitle className="sr-only">{task.title}</DialogTitle>
        <div className="flex min-h-12 shrink-0 items-center gap-3 border-b border-border px-3">
          <ChoiceToggle label="Result" value={letter} onChange={onLetter} options={letters.map((l) => ({ value: l, label: l }))} />
          <PagePicker pages={pages} value={picked[letter] ?? openPage(pages)} onChange={(i) => onPick(letter, i)} className="max-w-64" />
          <div className="ms-auto max-md:hidden">{rank}</div>
          <DialogClose aria-label="Close" render={<Button variant="ghost" size="icon-sm" className="text-muted-foreground max-md:ms-auto" />}>
            <X />
          </DialogClose>
        </div>
        <div ref={body} tabIndex={-1} className="relative flex min-h-0 flex-1 flex-col outline-none">
          {letters
            .filter((l) => seen.includes(l))
            .map((l) => {
              const result = task.results.find((r) => r.letter === l);
              const page = result?.pages?.[picked[l] ?? openPage(result.pages)];
              return (
                <div key={l} className={cn("min-h-0 flex-1 flex-col", l === letter ? "flex" : "hidden")}>
                  {page ? (
                    <JudgedPage key={page.url} page={page} fill onStep={turn} onEscape={close} onRetry={onRetry} />
                  ) : result ? (
                    <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto p-6">
                      <ResultView result={result} className="mx-auto max-w-[768px]" />
                    </div>
                  ) : null}
                </div>
              );
            })}
        </div>
      </DialogContent>
    </Dialog>
  );
}
