import {
  memo,
  useEffect,
  useMemo,
  useState,
} from "react";
import { cn } from "../lib/cn";
import { useMarkdownReady } from "../lib/markdownParse";
import { REVEAL } from "../lib/ease";
import { createStreamReveal } from "../lib/streamReveal";
import type { OpenFileFn } from "../lib/search";
import { hasThreadMention, threadMentionsToLinks, useThreadTitles } from "../lib/threadMentions";
import { isAtxHeadingLine } from "../lib/markdownSource";
import { useLockOverscroll } from "../hooks/useLockOverscroll";
import { useReportReveal } from "./revealDrain";
import { useSmoothText } from "./smoothText";
import { useRevealLead } from "./transcriptSession";
import { guestChipsToLinks } from "./lifeosLink";
import { FileOpenContext } from "./markdownContext";
import { useMarkdownBody } from "./markdownBody";

export { SelectSessionContext } from "./markdownContext";

/** Streamdown's own root classes, which it puts before the row's. */
const STREAMDOWN_ROOT = "space-y-4 whitespace-normal [&>*:first-child]:mt-0 [&>*:last-child]:mb-0";

/** Anything markdown or GFM reads as more than words: marks, HTML, entities, escapes, tabs, carriage returns, controls. */
const NOT_PLAIN = /[`*_[\]<>#|~\\&$=@{}^\u0000-\u0009\u000b-\u001f\u007f]/;
/** A bare link GFM would make one of. */
const AUTOLINK = /www\.|:\/\//i;
/** A line that opens a list, a heading underline or a rule, or one whose spaces markdown would strip or read. */
const OPEN_LINE = /^(?:\s|[-+]|\d{1,9}[.)])|\s$/;

/**
 * The paragraphs of a text that is prose alone, or null: every paragraph is
 * lines of words, none a block of its own, nothing inline but text. Its
 * markup is then a `<p>` a paragraph, each the paragraph's own text, and
 * AgentMarkdown.plain.test.tsx holds it to streamdown's, byte for byte.
 */
export function plainParagraphs(text: string): string[] | null {
  if (!text || NOT_PLAIN.test(text) || AUTOLINK.test(text)) return null;
  const paragraphs = text.replace(/^\n+|\n+$/g, "").split(/\n{2,}/);
  for (const paragraph of paragraphs) {
    for (const line of paragraph.split("\n")) if (!line || OPEN_LINE.test(line)) return null;
  }
  return paragraphs;
}

/** Transcript prose is 14/22 (transcriptRows' prose line), and so do the
 *  narrow columns (`compact`: the notes panel, an inbox item, a plan card).
 *  A plan, a board's plan or a report reads as a document: 15/24, its
 *  headings scaled above it (`.is-document` in transcript/markdown.css).
 *  Its block rhythm is transcript/markdown.css. */
const SIZE_CLASS = { prose: "text-sm leading-[22px]", compact: "text-sm leading-[22px]", document: "text-[15px] leading-6 is-document" } as const;

export const AgentMarkdown = memo(function AgentMarkdown({
  text,
  streaming,
  revealFromStart,
  leadMs: leadGiven,
  className,
  size = "prose",
  cwd,
  onOpenFile,
}: {
  text: string;
  streaming?: boolean;
  /** The row was born live: reveal from its first word, even when its first
   *  commit already carried most of the reply. */
  revealFromStart?: boolean;
  /** The reveal's seed lead where no transcript says which host the words
   *  come from (the sister's page); a transcript's own stands otherwise. */
  leadMs?: number;
  className?: string;
  size?: keyof typeof SIZE_CLASS;
  cwd?: string;
  onOpenFile?: OpenFileFn;
}) {
  const fileOpen = useMemo(() => ({ cwd, onOpenFile }), [cwd, onOpenFile]);
  // A mentioned thread reads as its title, linking back to the thread.
  const titleOf = useThreadTitles(text);
  const source = guestChipsToLinks(hasThreadMention(text) ? threadMentionsToLinks(text, titleOf) : text);
  // Coarse chunks glide out through a reveal buffer in whole-word steps,
  // each step fading in whole (lib/streamReveal.ts). History mounts at full
  // text; a row born live reveals from its first word, with the lead its
  // host calls for.
  const leadOwn = useRevealLead();
  const leadMs = leadGiven ?? leadOwn;
  const shown = useSmoothText(source, streaming, { fromStart: revealFromStart, leadMs });
  const [reveal] = useState(createStreamReveal);
  useEffect(() => reveal.arm(), [reveal]);
  // The settle waits for the drain and the last step's fade, so a reply's
  // last words (and a Stop's) finish fading before the cached tree takes
  // their place.
  const revealing = !!streaming || shown !== source;
  const done = !revealing;
  // `fading` turns on in the render the stream ends in (state from the
  // previous render), so the cached tree never mounts for a frame first:
  // when that render shows new text (its step is timed once it commits) or
  // an earlier step is still fading.
  const [fading, setFading] = useState(false);
  const [last, setLast] = useState({ done, shown: shown.length });
  if (done !== last.done || shown.length !== last.shown) {
    setLast({ done, shown: shown.length });
    if (done !== last.done) {
      setFading(done && (shown.length > last.shown || reveal.lastStepAt() + REVEAL.fadeMs > performance.now()));
    }
  }
  useEffect(() => {
    if (!fading) return;
    const timer = window.setTimeout(() => setFading(false), Math.max(0, reveal.lastStepAt() + REVEAL.fadeMs - performance.now()));
    return () => clearTimeout(timer);
  }, [fading, reveal]);
  const settled = done && !fading;
  // Revealing until every step is painted and the last fade is done: the
  // turn's closing line waits for it (revealDrain.ts).
  useReportReveal(!settled);
  // A row that mounts settled (history, a row scrolled into view) mounts
  // its tree once the worker has parsed it; until then the text holds the
  // row's place, unseen, in the same measure. A row that streamed here is
  // already parsed on this thread, and settles in place as before: taking
  // it down for the worker would remount its tree and flicker. Plain prose
  // asks the worker nothing.
  const [streamedHere, setStreamedHere] = useState(revealing);
  if (revealing && !streamedHere) setStreamedHere(true);
  const mountsSettled = settled && !streamedHere;
  const plain = useMemo(() => (mountsSettled ? plainParagraphs(shown) : null), [mountsSettled, shown]);
  const ready = useMarkdownReady(shown, mountsSettled && !plain);
  const Body = useMarkdownBody()?.MarkdownBody;
  const rootClass = cn("agent-markdown min-w-0 wrap-break-word font-sans", SIZE_CLASS[size], className);
  return (
    <FileOpenContext.Provider value={fileOpen}>
      {/* A token longer than the column (a bare URL, a path, an id) breaks
          rather than widening the transcript; code blocks scroll in their own box. */}
      <div className="min-w-0">
        {plain ? (
          <div className={cn(STREAMDOWN_ROOT, rootClass)}>
            {plain.map((paragraph, index) => (
              <p key={index}>{paragraph}</p>
            ))}
          </div>
        ) : !ready || !Body ? (
          <pre
            aria-hidden
            className={cn("agent-markdown invisible min-w-0 whitespace-pre-wrap break-words font-sans", SIZE_CLASS[size], className)}
          >
            {shown}
          </pre>
        ) : (
          <Body text={shown} settled={settled} reveal={reveal} className={rootClass} />
        )}
      </div>
    </FileOpenContext.Provider>
  );
});

export const MarkdownPreview = memo(function MarkdownPreview({
  text,
  streaming,
  cwd,
  onOpenFile,
}: {
  text: string;
  streaming?: boolean;
  cwd?: string;
  onOpenFile?: OpenFileFn;
}) {
  const lockOverscroll = useLockOverscroll<HTMLDivElement>();

  return (
    <div
      ref={lockOverscroll}
      className="markdown-preview h-full overflow-x-hidden overflow-y-auto overscroll-none [overflow-anchor:none]"
    >
      <div className="px-6 py-8">
        <AgentMarkdown
          text={text}
          streaming={streaming}
          cwd={cwd}
          onOpenFile={onOpenFile}
        />
      </div>
    </div>
  );
});

export const MarkdownSource = memo(function MarkdownSource({
  text,
}: {
  text: string;
}) {
  const lockOverscroll = useLockOverscroll<HTMLDivElement>();

  return (
    <div
      ref={lockOverscroll}
      className="markdown-preview h-full overflow-x-hidden overflow-y-auto overscroll-none [overflow-anchor:none]"
    >
      <pre className="min-h-full min-w-0 whitespace-pre-wrap wrap-break-word px-4 py-3 font-mono text-[13px] leading-5 text-foreground">
        <MarkdownSourceHighlight text={text} />
      </pre>
    </div>
  );
});

export function MarkdownSourceHighlight({ text }: { text: string }) {
  if (!text) return null;
  return (
    <>
      {text.split(/(\n)/).map((part, index) =>
        part === "\n" ? (
          "\n"
        ) : isAtxHeadingLine(part) ? (
          <span key={index} className="markdown-source-heading">
            {part}
          </span>
        ) : (
          <span key={index}>{part}</span>
        ),
      )}
    </>
  );
}