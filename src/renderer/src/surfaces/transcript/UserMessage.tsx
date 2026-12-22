// A7 (turn structure): the person's message.
import { MessageSquare } from "../../chrome/icons";
import { Button } from "../../components/ui/button";
import { cn } from "../../lib/cn";
import { DUR } from "../../lib/ease";
import { MorphText } from "../../motion/MorphText";
import {
  type AnimationEvent,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { talkChunk, workCanvasChunk } from "../chunks";
import { AttachmentChip, openAttachmentImages } from "../../chrome/AttachmentChip";
import { SecondOpinionCard } from "../../chrome/SecondOpinionCard";
import { HarnessIcon } from "../../chrome/HarnessIcon";
import { NoteMiniCard } from "../../chrome/NoteMiniCard";
import { sendOffset, sendOrigin } from "../../lib/sendOrigin";
import { HARNESS_TITLE, type Block, type SecondOpinionMeta, type SteerStamp } from "../../lib/session";
import { steerTip, steerWord } from "../../lib/steerWords";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../components/ui/tooltip";
import { CommandChip } from "../ToolChips";
import { commandParts, useKnownCommands, type CommandPart } from "../toolMarks";
import { SelectSessionContext } from "../AgentMarkdown";
import { threadMentionParts, type ThreadMentionPart, useThreadTitles } from "../../lib/threadMentions";
import { CopyMessageButton } from "../CopyMessageButton";
import { reveal } from "../../components/ui/reveal";
import { copyUserMessage } from "../../lib/copyMessage";
import { MessageMenu, SendMessageButton } from "./MessageMenu";
import { PreambleRow } from "../PreambleRow";
import { useWorkSessionId } from "../../lib/workRow";
import { useHasOpenedRepo } from "../../lib/openedRepos";
import { useTranscriptSession } from "../transcriptSession";
import { ParkPendingContext } from "../turnState";
import { NoticeLine } from "./NoticeLine";

/** The send-in entrance's length: transcript.css `bubble-send-flip` and
 *  `bubble-send-in` run `--dur-slow` on the drawer curve. */
export const SEND_IN_MS = DUR.slow * 1000;

/** The farthest a followed bubble flies from the field; past it, or when
 *  the transcript parks the prompt, it rises in place instead. */
export const FLIP_REACH_PX = 240;

/**
 * The person's message: a soft bubble on the right, 14px, no avatar and no
 * time. The project rules it opened with fold to one line above it. A
 * second opinion carries no words of the person's, so it is a notice line
 * on the left instead; a handoff keeps its bubble (its text is the brief).
 */
export function UserMessageBlock({
  block,
  stickyIndex,
  environmentId,
}: {
  block: Block;
  stickyIndex: number;
  /** The host the turn's attachments live on. */
  environmentId: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const [overflows, setOverflows] = useState(false);
  const textRef = useRef<HTMLPreElement>(null);
  const quoteRef = useRef<HTMLQuoteElement>(null);
  // How far into its entrance this bubble is at mount; null once it is
  // over (or was never this window's send). A negative delay resumes it.
  const [entering, setEntering] = useState<number | null>(() => {
    const age = block.born == null ? Infinity : Date.now() - block.born;
    return age < SEND_IN_MS ? age : null;
  });
  // The entrance, decided once from the bubble's rest box on the frame
  // before its first paint, after the scroll engine took the send: while
  // the transcript parks the prompt, the bubble rides with the content and
  // rises 16px (`bubble-send-in`); followed, it flies from the composer
  // field (`bubble-send-flip`, transform only) when it lands within
  // FLIP_REACH_PX of it, else rises. Applied straight to the element so no
  // React render sits between the measurement and the first frame; the
  // class comes off at animationend.
  const bubbleRef = useRef<HTMLDivElement>(null);
  const parking = useContext(ParkPendingContext);
  useLayoutEffect(() => {
    if (entering == null) return;
    const el = bubbleRef.current;
    if (!el) return;
    const frame = requestAnimationFrame(() => {
      const offset = parking() ? null : sendOffset(sendOrigin(), el.getBoundingClientRect(), FLIP_REACH_PX);
      if (offset) {
        el.style.setProperty("--send-dx", `${offset.dx}px`);
        el.style.setProperty("--send-dy", `${offset.dy}px`);
      }
      el.classList.add(offset ? "bubble-send-flip" : "bubble-send-in");
    });
    return () => cancelAnimationFrame(frame);
    // Mount only: the entrance is decided once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const settleEntrance = (e: AnimationEvent<HTMLDivElement>) => {
    e.currentTarget.classList.remove("bubble-send-flip", "bubble-send-in");
    e.currentTarget.style.removeProperty("--send-dx");
    e.currentTarget.style.removeProperty("--send-dy");
    setEntering(null);
  };
  const card = block.secondOpinion;
  const note = block.noteCard;
  const full = card && card.kind !== "handoff" ? "" : block.text;
  // A message he sent on from another thread (Send to thread…, Report to Docket…): the quote stands apart from his own line.
  // Only a row the host stamped as his reads as one: a row a thread wrote, or one from before the stamp, is drawn as it went.
  // And only one the host marked as a forward (or from before the mark): his own words shaped like one are his words.
  const shaped = block.wroteBy === "person" && !!block.forward;
  const { forwarded, own, plain, ready } = useForwarded(shaped ? full : "");
  const Quote = forwarded ? talkChunk.loaded()?.ForwardedQuote : undefined;
  // What the message was about went as lines the model reads; here they are chips, and the rest his words.
  const sent = useSentChips(shaped ? own : full);
  const text = sent.text;
  // What a copy takes of it: a forward as plain words, never its tags, reference or notes.
  const whole = shaped ? plain : full;
  const sessionId = useTranscriptSession();
  // Read at the press: the row's seq lands with the host's echo. The words go as stored; the host reads a forward back itself.
  // Who wrote it is the row's stamp; one not echoed yet is his own send, and one from before the stamp says nothing.
  const wrote = block.wroteBy ?? (block.pending ? ("person" as const) : undefined);
  // Its files by name: the picker says which stay behind where they cannot ride.
  const files = (block.attachments ?? []).map((a) => a.name);
  const source = () => (sessionId && full && ready ? { sessionId, seq: block.seq, text: full, ...(wrote ? { wrote } : {}), ...(files.length ? { files } : {}), forward: !!block.forward } : null);
  // A Work thread's rules live in its project's settings, never as a row over his message.
  // What a job's thread is told stays unsaid until it opens a repo: from there it is read like any code thread's.
  const opened = useHasOpenedRepo(sessionId);
  const work = useWorkSessionId(sessionId) && !opened;

  // Whether the clamp cuts anything, read again whenever the words, the quote's part (it lands with talkChunk) or a
  // clamped box's size change: a pane made narrower can cut what fit before.
  useLayoutEffect(() => {
    const cut = (el: HTMLElement | null) => !!el && el.scrollHeight > el.clientHeight + 1;
    if (!text && !forwarded) {
      setOverflows(false);
      return;
    }
    if (expanded) return;
    // Laid out, the boxes say; with no layout yet (a still page, a box not drawn) the words' own estimate stands, so
    // the control is there from the first paint and the measurement only corrects it.
    const check = () => {
      const boxes = [textRef.current, quoteRef.current];
      const laidOut = boxes.some((el) => !!el && el.clientHeight > 0);
      setOverflows(laidOut ? boxes.some(cut) : likelyCut(text, TEXT_LINES) || (!!forwarded && likelyCut(forwarded.quote, QUOTE_LINES)));
    };
    check();
    const observer = new ResizeObserver(check);
    for (const el of [textRef.current, quoteRef.current]) if (el) observer.observe(el);
    return () => observer.disconnect();
  }, [text, forwarded, expanded, Quote]);

  const toggle = () => setExpanded((value) => !value);

  if (card && card.kind !== "handoff") return <SecondOpinionLine card={card} />;

  return (
    <div className="flex min-w-0 flex-col items-end">
      {block.preamble && !work ? (
        <div className="flex max-w-[85%] justify-end">
          <PreambleRow text={block.preamble.text} words={block.preamble.words} />
        </div>
      ) : null}
      <MessageMenu source={source} onCopy={ready ? () => void copyUserMessage({ text: whole, attachments: block.attachments ?? [] }).catch(() => {}) : undefined}>
      <div
        ref={bubbleRef}
        data-user-bubble=""
        className="group/message relative w-fit max-w-[85%] min-w-0 rounded-xl bg-card px-3 py-2 font-sans text-sm leading-[22px] text-foreground"
        style={
          entering == null
            ? { zIndex: stickyIndex }
            : { zIndex: stickyIndex, animationDelay: `${-entering}ms` }
        }
        onAnimationEnd={entering == null ? undefined : settleEntrance}
      >
        {/* A forward's Copy and Send wait for its words to be read back: neither ever takes his line without the message. */}
        {(full || block.attachments?.length) && ready ? (
          <CopyMessageButton text={whole} attachments={block.attachments ?? []} />
        ) : null}
        {/* Left of Copy, on the same reveal; an open menu holds it in view. */}
        {full && sessionId && ready ? (
          <span className={`absolute -left-14 top-1/2 z-10 flex -translate-y-1/2 ${reveal("message")} has-aria-expanded:opacity-100`}>
            <SendMessageButton source={source} />
          </span>
        ) : null}
        {block.attachments?.length ? (
          <div
            className={`flex flex-wrap gap-2 ${text || card || note ? "mb-2" : ""}`}
          >
            {block.attachments.map((file) => (
              <AttachmentChip
                key={file.id}
                environmentId={environmentId}
                attachment={file}
                onOpen={
                  file.kind === "image"
                    ? (from) => openAttachmentImages(environmentId, block.attachments ?? [], file, from)
                    : undefined
                }
              />
            ))}
          </div>
        ) : null}
        {sent.chips.length > 0 ? (
          <div className={text || card || note ? "mb-2" : ""}>
            {sessionId ? <SentChips chips={sent.chips} sessionId={sessionId} environmentId={environmentId} /> : null}
          </div>
        ) : null}
        {note ? (
          <div className={text || card ? "mb-2" : ""}>
            <NoteMiniCard card={note} embedded />
          </div>
        ) : null}
        {card ? (
          <div className={text ? "mb-2" : undefined}>
            <SecondOpinionCard card={card} />
          </div>
        ) : null}
        {forwarded && Quote ? <Quote forwarded={forwarded} quoteRef={quoteRef} expanded={expanded} spaced={!!text} /> : null}
        {text ? (
          <pre
            ref={textRef}
            className={`min-w-0 whitespace-pre-wrap break-words font-sans ${expanded ? "" : "line-clamp-12"}`}
          >
            <UserText text={text} />
          </pre>
        ) : null}
        {overflows || expanded ? (
          <Button variant="link" size="xs" aria-expanded={expanded} className="-mb-0.5 mt-0.5 h-6 px-0 text-muted-foreground" onClick={toggle}>
            {expanded ? "Show less" : "Show more"}
          </Button>
        ) : null}
      </div>
      </MessageMenu>
      {block.steer || block.ask ? <SteerLine stamp={block.steer} ask={block.ask} /> : null}
    </div>
  );
}

/**
 * The one 12px line under a bubble, at the bubble's right edge: Question in
 * medium weight and the foreground tone on a message sent as one (the
 * composer's Ask), then where a steer stands, muted, 4px after it, the time
 * in its tooltip: two facts apart by weight and colour. An unread steer says
 * what it is behind in the word Sent's place, with that call's own running
 * time ("Reads this after the gate 4m 12s", `SteerWords`, its chunk; the
 * plain word until it lands). The line keeps one height through every word;
 * a word that changes while it is on screen morphs into the next
 * (MorphText), and one it mounts with does not (a reload never replays it).
 */
export function SteerLine({ stamp, ask = false }: { stamp?: SteerStamp; ask?: boolean }) {
  const word = stamp ? steerWord(stamp) : "";
  // The chunk's part once it has landed; the plain word until then, and for good if it never does.
  const [Words, setWords] = useState(() => talkChunk.loaded()?.SteerWords ?? null);
  const steered = !!stamp;
  useEffect(() => {
    if (!steered || Words) return undefined;
    let live = true;
    void talkChunk.load().then(
      (m) => live && setWords(() => m.SteerWords),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [steered, Words]);
  return (
    <div data-steer={stamp?.state} data-ask={ask ? "" : undefined} className="mt-1 flex h-4 items-center justify-end gap-1 text-xs leading-4 text-muted-foreground">
      {ask ? <span className="font-medium text-foreground">Question</span> : null}
      {stamp ? (
        <Tooltip>
          <TooltipTrigger render={<span className={cn("flex min-w-0 items-center gap-1 text-xs leading-4", stamp.state === "failed" ? "text-destructive" : "text-muted-foreground")} />}>
            {Words ? <Words stamp={stamp} /> : <MorphText state={word}>{word}</MorphText>}
          </TooltipTrigger>
          <TooltipContent>{steerTip(stamp)}</TooltipContent>
        </Tooltip>
      ) : null}
    </div>
  );
}

/** "Second opinion  Codex  3 files", led by the reviewing harness's mark. */
function SecondOpinionLine({ card }: { card: SecondOpinionMeta }) {
  const files = card.files ? `${card.files} ${card.files === 1 ? "file" : "files"}` : null;
  return (
    <div data-second-opinion="" className="min-w-0">
      <NoticeLine glyph={<HarnessIcon harness={card.to} />} lead="Second opinion" details={[HARNESS_TITLE[card.to], files]} />
    </div>
  );
}

const SentChips = workCanvasChunk.surface("SentChips");
/** A thread mention on the bubble's line: the line's height holds, and its hit area reaches 24px through `after`. */
export const MENTION_CHIP = "h-auto gap-1 px-1 align-baseline font-normal after:absolute after:-inset-y-0.5 after:inset-x-0 after:content-['']";
const NO_CHIPS = { chips: [] as const };

/** The clamps (Tailwind's line-clamp-12 on his words, line-clamp-4 on a quote) and the measure a narrow pane wraps at. */
const TEXT_LINES = 12;
const QUOTE_LINES = 4;
const WRAP_CHARS = 60;

/** Whether words likely run past a clamp of `lines` before any layout: their own lines, each long one wrapped at a
 *  narrow pane's measure. A browser's measurement replaces it as soon as there is one. */
function likelyCut(words: string, lines: number): boolean {
  return words.split("\n").reduce((count, line) => count + Math.max(1, Math.ceil(line.length / WRAP_CHARS)), 0) > lines;
}

/**
 * A message he sent on from another thread (Send to thread…, Report to
 * Docket…), read back from its text by talkChunk (shared/forward.ts
 * `parseForward`), which also draws the quote (transcript/ForwardedQuote.tsx).
 * Only a message that holds the block asks for the chunk. `own` is his own
 * line and `plain` the message as plain words; until the chunk lands
 * (`ready`) his line shows alone, never the block's tags, and the quote
 * joins it.
 */
function useForwarded(full: string) {
  const at = full.indexOf("<forwarded-message ");
  const [, landed] = useState(0);
  useEffect(() => {
    if (at >= 0 && !talkChunk.loaded()) void talkChunk.load().then(() => landed((n) => n + 1), () => undefined);
  }, [at]);
  const talk = at >= 0 ? talkChunk.loaded() : undefined;
  return useMemo(() => {
    if (at < 0) return { forwarded: null, own: full, plain: full, ready: true };
    const forwarded = talk?.parseForward(full) ?? null;
    if (forwarded && talk) return { forwarded, own: forwarded.words, plain: talk.forwardedPlain(forwarded), ready: true };
    // Not landed yet: his line alone. Landed and not a forward after all (he wrote about the tag): the words as they went.
    const own = talk ? full : full.slice(0, at).trim();
    return { forwarded: null, own, plain: own, ready: !!talk };
  }, [full, at, talk]);
}

/**
 * The chips a message went with, read back from its lines by the
 * work-canvas chunk (work/canvas/sentChipsOf.ts), which draws and opens them
 * (SentChips.tsx). Only a message that may hold chip lines asks for the
 * chunk; until it lands the words show as they went.
 */
function useSentChips(full: string) {
  const maybe = full.startsWith("About this ") || full.includes("\n\nAbout this ");
  const [, landed] = useState(0);
  useEffect(() => {
    if (maybe && !workCanvasChunk.loaded()) void workCanvasChunk.load().then(() => landed((n) => n + 1), () => undefined);
  }, [maybe]);
  const parse = maybe ? workCanvasChunk.loaded()?.sentChipsOf : undefined;
  return useMemo(() => (parse ? parse(full) : { ...NO_CHIPS, text: full }), [full, parse]);
}

/**
 * A user's words, with each `@thread:<id>` as a chip that opens the thread
 * and each `/command` the session knows as the addon it names.
 */
export function UserText({ text }: { text: string }) {
  const titleOf = useThreadTitles(text);
  const commands = useKnownCommands(useTranscriptSession());
  const onSelectSession = useContext(SelectSessionContext);
  const parts: (ThreadMentionPart | CommandPart)[] = threadMentionParts(text, titleOf).flatMap(
    (part): (ThreadMentionPart | CommandPart)[] => ("id" in part ? [part] : commandParts(part.text, commands)),
  );
  if (parts.length === 1 && "text" in parts[0]) return <>{text}</>;
  return (
    <>
      {parts.map((part, index) =>
        "id" in part ? (
          part.title ? (
            <Button
              key={index}
              variant="ghost"
              size="xs"
              className={MENTION_CHIP}
              onClick={() => onSelectSession?.(part.id)}
            >
              <MessageSquare className="text-muted-foreground" />
              {part.title}
            </Button>
          ) : (
            // A thread no one here knows (deleted, or on a host this window does not hold): the chip's shape, muted, opening nothing.
            <span key={index} data-slot="thread-mention-unknown" className="inline-flex items-center gap-1 px-1 align-baseline text-xs text-muted-foreground [&_svg]:size-3">
              <MessageSquare />
              Thread
            </span>
          )
        ) : "command" in part ? (
          <CommandChip key={index} command={part.command} />
        ) : (
          part.text
        ),
      )}
    </>
  );
}
