import { useCallback, useEffect, useState } from "react";
import type { WordTheirs } from "@shared/contract-work-files";
import { DialogFooter } from "../../chrome/ConfirmDialog";
import { Modal, useModalClose } from "../../chrome/Modal";
import { Region } from "../../components/bones";
import { Button } from "../../components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../../components/ui/empty";
import { loadToast } from "../../components/ui/toaster";
import { CompareDoc, SAMPLE_COMPARE_TITLE, SAMPLE_DIFF } from "../history/Compare";
import { whenWords } from "./fileText";
import { wordTheirs } from "./store";

/**
 * What changed in a Word file where it lies, drawn against his document (docs/agents/work-files.md "A Word file that
 * changed there"): Work's compare, their changes alone where the file as he opened it is known. Review Each Change
 * takes them in as suggestions over his document, and History's review opens beside the file (`onReview`). Nothing
 * here writes the Word file.
 */

type Seen = Extract<WordTheirs, { diff: unknown }>;

export default function WordChanges({ env, workspaceId, tabId, name, service, onClose, onReview }: { env: string; workspaceId: string; tabId: string; name: string; service: string; onClose(): void; /** their changes are suggestions now, in this branch */ onReview(branchId: string): void }) {
  const [seen, setSeen] = useState<Seen | null>(null);
  const [error, setError] = useState<string | null>(null);
  // It changed again while he looked: the compare is of the file as it is now, and the footer says when.
  const [again, setAgain] = useState<number | null>(null);
  const [taking, setTaking] = useState(false);
  const gone = `${name} was moved or deleted in ${service}`;
  const load = useCallback(() => {
    setError(null);
    setSeen(null);
    wordTheirs(env, workspaceId, tabId, "see").then(
      (got) => ("diff" in got ? setSeen(got) : setError("gone" in got ? gone : "The file could not be read")),
      (err: unknown) => setError(err instanceof Error ? err.message : String(err)),
    );
  }, [env, workspaceId, tabId, gone]);
  useEffect(load, [load]);
  const none = !!seen && seen.diff.rows.length === 0 && !seen.diff.page?.length;
  return (
    <Modal onClose={onClose} busy={taking} title={`What changed in ${service}`} description={seen && !seen.based ? "Your own edits since you opened it show as changes too" : undefined} size="lg" data-word-changes="">
      <div className="mt-4 flex h-[560px] min-h-0 shrink flex-col overflow-x-hidden overflow-y-auto border-t border-border">
        <Region loading={!seen && !error} label="Loading the changes" className="grow" bones={() => <CompareDoc diff={SAMPLE_DIFF} layout="one" current={-1} title={SAMPLE_COMPARE_TITLE} />}>
          {error ? (
            <Empty className="min-h-[240px]">
              <EmptyHeader>
                <EmptyTitle>The changes did not load</EmptyTitle>
                <EmptyDescription>{error}</EmptyDescription>
              </EmptyHeader>
              <Button variant="secondary" size="sm" onClick={load}>
                Try Again
              </Button>
            </Empty>
          ) : !seen ? null : none ? (
            <Empty className="min-h-[240px]">
              <EmptyHeader>
                <EmptyTitle>No differences</EmptyTitle>
              </EmptyHeader>
            </Empty>
          ) : (
            <CompareDoc diff={seen.diff} layout="one" current={-1} title={name} />
          )}
        </Region>
      </div>
      <Foot
        note={again ? `It changed again ${whenWords(again)}` : undefined}
        pending={taking}
        disabled={!seen || none}
        onCancel={onClose}
        take={async () => {
          if (!seen) return null;
          setTaking(true);
          try {
            const got = await wordTheirs(env, workspaceId, tabId, "suggest", seen.version);
            if ("suggested" in got) {
              if (got.branchId && got.suggested > 0) return got.branchId;
              void loadToast().then((toast) => toast.message("No differences"));
              return "";
            }
            if ("moved" in got) {
              setAgain(got.moved.changed);
              load();
            } else setError("gone" in got ? gone : "The file could not be read");
          } catch (err: unknown) {
            setError(err instanceof Error ? err.message : String(err));
          } finally {
            setTaking(false);
          }
          return null;
        }}
        onReview={onReview}
      />
    </Modal>
  );
}

/** The footer, inside the Modal so its close plays the exit before History opens. */
function Foot({ note, pending, disabled, onCancel, take, onReview }: { note?: string; pending: boolean; disabled: boolean; onCancel(): void; /** the branch taken in; "" for nothing to review; null: stay */ take(): Promise<string | null>; onReview(branchId: string): void }) {
  const close = useModalClose();
  return (
    <DialogFooter
      note={note}
      onCancel={onCancel}
      confirmLabel="Review Each Change"
      pending={pending}
      disabled={disabled}
      onConfirm={() =>
        void take().then((branchId) => {
          if (branchId === null) return;
          const then = (): void => (branchId ? onReview(branchId) : onCancel());
          if (close) close(then);
          else then();
        })
      }
    />
  );
}
