import { useEffect, useRef, useState } from "react";
import type { DeckVersion } from "@shared/contract-work-slides";
import { DialogFooter } from "../../../chrome/ConfirmDialog";
import { Modal, ModalBody } from "../../../chrome/Modal";
import { Bone, Region } from "../../../components/bones";
import { Tip } from "../../../components/tip";
import { BusyLabel, Button } from "../../../components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "../../../components/ui/popover";
import { ROW_PRESS } from "../../../components/ui/press";
import { dayTime } from "../../../lib/duration";
import { History } from "../../icons";
import type { PdfDoc, PdfEngine } from "../../pdf/engine";
import type { DeckHost } from "../deck";
import { Picture } from "../Picture";
import type { HandSession } from "./session";

/**
 * History, in the deck's own bar (docs/DESIGN.md "The slide editor"): the
 * kept copies of the deck, newest first. A press on one opens it to look at
 * (`VersionLook`: its slides as the host draws the copy), with Restore there.
 * A restore puts the copy in the file's place and keeps the deck as it was
 * first, so the copy from just before is at the top of the list next time.
 */

export const FIRST_WORDS = "Before Docket changed it";

export type Kept = { list: DeckVersion[] | null; error: string | null; /** his Retry's read is out: the error stays, its Retry spinning */ retrying?: boolean };

export function HistoryButton({ host, session, engine }: { host: DeckHost; session: HandSession; engine: PdfEngine }) {
  const [open, setOpen] = useState(false);
  const [kept, setKept] = useState<Kept>({ list: null, error: null });
  const [restoring, setRestoring] = useState<string | null>(null);
  const [looking, setLooking] = useState<DeckVersion | null>(null);
  // Each opening asks again, so a version kept a moment ago is there; an answer for an older opening is dropped.
  const asked = useRef(0);
  const read = (again = false): void => {
    const ask = ++asked.current;
    // An opening asks afresh; his Retry keeps the error said, spinning, until the answer replaces it (R3-O1).
    setKept((was) => (again && was.error ? { ...was, retrying: true } : { list: was.list, error: null }));
    host.versions().then(
      (list) => ask === asked.current && setKept({ list, error: null }),
      (error: unknown) => ask === asked.current && setKept({ list: null, error: error instanceof Error && error.message ? error.message : "The host did not answer" }),
    );
  };
  // From the look: the list closes for it, and the look closes once the copy is in the file's place.
  const restore = (version: DeckVersion): void => {
    setRestoring(version.id);
    void session.restore(version.id).then((done) => {
      setRestoring(null);
      if (done) setLooking(null);
    });
  };
  const look = (version: DeckVersion): void => {
    setOpen(false);
    setLooking(version);
  };
  // Under 560px of bar the word goes and the glyph takes the tip, as the pane's own History does.
  const word = useRef<HTMLSpanElement>(null);
  const [bare, setBare] = useState(false);
  const measure = (): void => setBare(!!word.current && getComputedStyle(word.current).display === "none");
  return (
    <>
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) read();
      }}
    >
      <Tip label="History" disabled={!bare}>
        <PopoverTrigger
          render={
            <Button variant="ghost" size="xs" aria-label="History" data-slides-history className="shrink-0 @max-[560px]/bar:px-1.5" onPointerEnter={measure} onFocus={measure}>
              <History />
              <span ref={word} className="@max-[560px]/bar:hidden">
                History
              </span>
            </Button>
          }
        />
      </Tip>
      <PopoverContent align="end" sideOffset={4} aria-label="History" className="w-[280px] gap-0 p-1">
        <VersionList kept={kept} onRetry={() => read(true)} onLook={look} />
      </PopoverContent>
    </Popover>
    {looking ? <VersionLook version={looking} host={host} engine={engine} restoring={restoring === looking.id} onRestore={() => restore(looking)} onClose={() => setLooking(null)} /> : null}
    </>
  );
}

/** A kept copy's picture, opened by range from the host as it draws it; its failure in words, with Retry. */
type Opened = { doc: PdfDoc | null; error: string | null };

/**
 * A kept copy to look at before Restore: its slides one under another as the host draws the copy, in a dialog with
 * Restore beside Cancel. Nothing changes until Restore; Escape, Cancel or the backdrop leave the deck as it is.
 */
export function VersionLook({ version, host, engine, restoring, onRestore, onClose }: { version: DeckVersion; host: DeckHost; engine: PdfEngine; restoring: boolean; onRestore(): void; onClose(): void }) {
  const [opened, setOpened] = useState<Opened>({ doc: null, error: null });
  const [tries, setTries] = useState(0);
  // His Retry keeps the error said, its Retry spinning, until the copy opens or fails again (R3-O1).
  const [retrying, setRetrying] = useState(false);
  const pressed = useRef(false);
  useEffect(() => {
    let live = true;
    const again = pressed.current;
    pressed.current = false;
    if (!again) setOpened({ doc: null, error: null });
    void host
      .version(version.id, 0, 1)
      .then(({ size, rev }) => engine.open({ size, read: async (offset, length) => (await host.version(version.id, offset, length, rev)).data }))
      .then(
        (doc) => live && setOpened({ doc, error: null }),
        (error: unknown) => live && setOpened({ doc: null, error: error instanceof Error && error.message ? error.message : "The host did not answer" }),
      )
      .finally(() => live && setRetrying(false));
    return () => {
      live = false;
    };
  }, [version.id, host, engine, tries]);
  const { doc, error } = opened;
  return (
    <Modal onClose={onClose} title={dayTime(version.at)} {...(version.first ? { description: FIRST_WORDS } : {})} size="md" busy={restoring} data-slides-version={version.id}>
      <ModalBody className="max-h-[min(560px,60vh)] gap-3 overflow-x-hidden overflow-y-auto overscroll-contain">
        {/* One read, the copy's picture: two slides' frames while it opens (pictures: no words to draw from). */}
        <Region loading={!doc && !error} label="Loading" bones={VersionBones}>
          {error ? (
            <div className="flex min-h-7 items-center justify-between gap-2 text-[13px] leading-5 text-muted-foreground">
              <span className="min-w-0">{error}</span>
              <Button
                variant="ghost"
                size="xs"
                className="shrink-0 text-foreground aria-disabled:opacity-50"
                disabled={retrying}
                focusableWhenDisabled={retrying}
                onClick={() => {
                  pressed.current = true;
                  setRetrying(true);
                  setTries((n) => n + 1);
                }}
              >
                <BusyLabel busy={retrying} label="Retry" />
              </Button>
            </div>
          ) : doc ? (
            <div className="flex flex-col gap-3">
              {Array.from({ length: doc.pages }, (_, i) => (
                <div key={i} data-version-slide={i + 1} className="overflow-hidden rounded-md outline-1 -outline-offset-1 outline-(--image-outline)">
                  <Picture doc={doc} page={i + 1} width={536} title={`Slide ${i + 1}`} thumb first />
                </div>
              ))}
            </div>
          ) : null}
        </Region>
      </ModalBody>
      <DialogFooter onCancel={onClose} confirmLabel="Restore" busyLabel="Restoring" pending={restoring} disabled={!doc} onConfirm={onRestore} />
    </Modal>
  );
}

function VersionBones() {
  return (
    <div data-slides-version-loading className="flex flex-col gap-3">
      <Bone className="aspect-video w-full rounded-md" />
      <Bone className="aspect-video w-full rounded-md" />
    </div>
  );
}

/** History's rows while the copies are read: three kept copies at fixed times, none the first. */
export const SAMPLE_VERSIONS: readonly DeckVersion[] = [
  { id: "sample:version-3", at: 1_795_000_000_000, size: 1, first: false },
  { id: "sample:version-2", at: 1_794_900_000_000, size: 1, first: false },
  { id: "sample:version-1", at: 1_794_800_000_000, size: 1, first: false },
];

const LOOK_NOWHERE = (): void => undefined;

/** What History holds: the kept copies, each opening its look, its loading rows, its empty line, or why it could not be read. */
export function VersionList({ kept, onRetry, onLook }: { kept: Kept; onRetry(): void; onLook(version: DeckVersion): void }) {
  return (
    <Region loading={!kept.list && !kept.error} label="Loading" bones={() => <VersionRows list={SAMPLE_VERSIONS} onLook={LOOK_NOWHERE} drawn />}>
      {kept.error ? (
        <div className="flex min-h-7 items-center justify-between gap-2 py-1 ps-2 text-[13px] leading-5 text-muted-foreground">
          <span className="min-w-0">{kept.error}</span>
          <Button variant="ghost" size="xs" className="shrink-0 text-foreground aria-disabled:opacity-50" disabled={!!kept.retrying} focusableWhenDisabled={!!kept.retrying} onClick={onRetry}>
            <BusyLabel busy={!!kept.retrying} label="Retry" />
          </Button>
        </div>
      ) : kept.list?.length === 0 ? (
        <div className="flex min-h-7 items-center px-2 text-[13px] leading-5 text-muted-foreground">No versions yet</div>
      ) : kept.list ? (
        <VersionRows list={kept.list} onLook={onLook} />
      ) : null}
    </Region>
  );
}

/** The kept copies, newest first, each a press that opens its look. `drawn`: the sample's rows, as bones. */
function VersionRows({ list, onLook, drawn = false }: { list: readonly DeckVersion[]; onLook(version: DeckVersion): void; drawn?: boolean }) {
  return (
    <div role="list" data-slides-history-loading={drawn ? "" : undefined} className="flex max-h-[284px] flex-col overflow-x-hidden overflow-y-auto">
      {list.map((v) => (
        <div key={v.id} role="listitem" data-version={drawn ? undefined : v.id}>
          <button
            type="button"
            aria-label={`Look at the ${dayTime(v.at)} version`}
            onClick={() => onLook(v)}
            className={`flex min-h-9 w-full flex-col justify-center rounded-lg py-1 ps-2 pe-1 text-start ${ROW_PRESS}`}
          >
            <span className="truncate text-[13px] leading-5 tabular-nums">{dayTime(v.at)}</span>
            {v.first ? <span className="truncate text-xs leading-4 text-muted-foreground">{FIRST_WORDS}</span> : null}
          </button>
        </div>
      ))}
    </div>
  );
}
