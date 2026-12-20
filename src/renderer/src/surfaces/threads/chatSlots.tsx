import { useCallback, useRef, useSyncExternalStore, type ReactNode } from "react";
import { messageListFold } from "../../lib/messageListFold";
import { useColumnGlide } from "../columnGlide";
import { registerToastAnchor } from "../../lib/toastAnchor";
import { tallyRender } from "../../lib/devRenders";
import { COLUMN_MAX_CLASS, LIST_SPACE, PANE_PAD_PX, columnBeside, type OutlinePlacement } from "../transcriptOutlineModel";

/**
 * The chat column pulled into its three slots so a view can seat them
 * apart: the transcript in a side panel, the composer under a board. A
 * view that wants the plain column asks `chatOf` and gets the same
 * stack the pane builds on its own.
 */

/** What a view may ask of the chat column it is handed. */
export type ChatOpts = {
  /** Rides the composer's top edge (the pass banner). */
  topSlot?: ReactNode;
  /** Who hears what he types, said in the empty field: a view that seats the composer away from its transcript names the hearer. */
  hearer?: string;
};

export type ChatSlots = {
  /** The transcript with its jump-to-bottom button; fills its container. */
  transcript: ReactNode;
  /** The working strip; null where the view has no use for it. */
  strip: ReactNode;
  composer: ReactNode;
  /** The pane's thread while the pane holds the focus and shows: the toast
   *  stack sits above this footer, and that thread gets no toast for its own ask. */
  anchor?: string;
  /** Where the transcript's column sits (its message list's placement, which
   *  AgentTranscript reports), so the footer's column lands on it. */
  placement?: OutlinePlacement;
};

export type RenderChat = (opts?: ChatOpts) => ReactNode;
export type RenderSlots = (opts?: ChatOpts) => ChatSlots;

export type ChatSource = {
  /** Builds the whole column; call it once per render. */
  renderChat: RenderChat;
  /** The same column as parts; present once the pane splits its chat. */
  renderSlots?: RenderSlots;
};

/** The stack the pane builds: transcript above, strip and composer in a footer
 *  whose edges are the transcript column's. */
export function ChatColumn({ slots }: { slots: ChatSlots }) {
  return (
    <>
      {slots.transcript}
      <ChatFooter slots={slots} />
    </>
  );
}

/**
 * The gutter around the column, the transcript scroller's to the pixel: 16px
 * a side, plus on the end the scrollbar's strip the scroller reserves
 * (`scrollbar-gutter: stable`), which the footer and the empty screen have
 * no scrollbar to reserve. The empty box and the docked one share it, so a
 * first send moves the box and never resizes it.
 */
export const COLUMN_GUTTER_CLASS = "w-full ps-4 pe-[calc(1rem+var(--scrollbar-size))]";

/** The column inside that gutter: centred, or after the message list when it sits beside, open. */
export function columnClass(beside = false): string {
  return `${beside ? "mr-auto" : "mx-auto"} w-full ${COLUMN_MAX_CLASS}`;
}

/**
 * A band on the transcript's column outside its scroller (the footer, a
 * view's header over the transcript): the column's gutter outside, the column
 * inside, in the placement the transcript reports, after the message list
 * while it sits beside and open, gliding with it. Every band of a pane
 * follows one rule, so their edges are the transcript's.
 */
export function ColumnBand({
  placement,
  className = "",
  children,
  bandRef,
  ...rest
}: {
  placement: OutlinePlacement;
  className?: string;
  children: ReactNode;
  bandRef?: (el: HTMLDivElement | null) => void;
} & Record<`data-${string}`, string | undefined>) {
  // The transcript's own rule (AgentTranscript): a folded list gives the
  // column its centre back, and the band glides there with it.
  const folded = useSyncExternalStore(messageListFold.subscribe, messageListFold.get, messageListFold.get);
  const beside = columnBeside(placement, folded);
  const column = useRef<HTMLDivElement>(null);
  // The pane's width as the transcript reads it: the band less the
  // scrollbar's strip its end padding holds for it.
  useColumnGlide(column, placement, beside, () => {
    const band = column.current?.parentElement;
    return band ? band.clientWidth - parseFloat(getComputedStyle(band).paddingRight) + PANE_PAD_PX : 0;
  });
  return (
    <div ref={bandRef} {...rest} className={`${COLUMN_GUTTER_CLASS} shrink-0 ${className}`} style={beside ? { paddingLeft: LIST_SPACE } : undefined}>
      <div ref={column} data-column-beside={beside || undefined} className={columnClass(beside)}>
        {children}
      </div>
    </div>
  );
}

/**
 * The footer alone, for a view that seats the transcript elsewhere: a
 * `ColumnBand`, so the composer's box edges are the column's edges, in the
 * placement the slots carry (`placement` names it outright).
 */
export function ChatFooter({
  slots,
  className = "",
  placement,
}: {
  slots: ChatSlots;
  className?: string;
  placement?: OutlinePlacement;
}) {
  tallyRender("chatFooter");
  const where = placement ?? slots.placement ?? "hidden";
  const anchored = !!slots.anchor;
  const ref = useCallback(
    (el: HTMLDivElement | null) => (anchored ? registerToastAnchor(el) : undefined),
    [anchored],
  );
  return (
    <ColumnBand bandRef={ref} placement={where} className={className} data-toast-anchor={slots.anchor || undefined} data-chat-footer={where}>
      {slots.strip}
      {slots.composer}
    </ColumnBand>
  );
}

/** The plain column from whichever builder the pane handed over. */
export function chatOf(source: ChatSource, opts?: ChatOpts): ReactNode {
  return source.renderSlots ? <ChatColumn slots={source.renderSlots(opts)} /> : source.renderChat(opts);
}

/** The thread's own paused row for a board whose chat is folded
 *  (SplitShell's `held`): the strip itself, with its Stop and Continue,
 *  while the thread or its tree is paused; null otherwise and where the
 *  pane did not split its chat. */
export function heldRowOf(source: ChatSource, session: { status?: string | null; parentId?: string | null; treeHasPaused?: boolean }): ReactNode {
  const paused = session.status === "paused" || (!session.parentId && !!session.treeHasPaused);
  return paused && source.renderSlots ? source.renderSlots().strip : null;
}

/**
 * The column as parts when the pane split it, else the whole column in
 * `transcript` with the other slots empty: a view lays out its pieces
 * the same way either way and the composer renders exactly once.
 */
export function slotsOf(source: ChatSource, opts?: ChatOpts): ChatSlots {
  if (source.renderSlots) return source.renderSlots(opts);
  return { transcript: source.renderChat(opts), strip: null, composer: null };
}
