import { dialogErrorWords } from "../lib/dialogErrorWords";
import { useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { BusyLabel, Button } from "@renderer/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@renderer/components/ui/dialog";
import { useClosingDialog, useModalClose } from "./Modal";

export const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function ErrorLine({ error }: { error: string | null }) {
  return error ? <p className="whitespace-pre-wrap text-xs text-destructive">{error}</p> : null;
}

/** A dialog's footer, the one every form dialog ends in: a hairline, then
 *  at the start an optional `start` action of the dialog's own (Remove
 *  override, Clear, Delete) and a quiet `note` (where a save lands, or why it
 *  cannot), then Cancel, any extra verbs (`children`), and the confirm, which
 *  holds its width through `BusyLabel` while pending. With no `onCancel` the
 *  footer has no Cancel (a Done once nothing is left to cancel). */
export function DialogFooter({
  onCancel,
  confirmLabel,
  busyLabel,
  danger,
  pending,
  busy,
  disabled,
  onConfirm,
  closeOnConfirm,
  note,
  start,
  fill,
  children,
}: {
  note?: ReactNode;
  /** The start takes the free room and its note is cut there: the verbs never drop to a second line (Save As's long outcome). */
  fill?: boolean;
  /** An action of the dialog's own at the footer's start. */
  start?: ReactNode;
  /** Verbs between Cancel and the confirm (Commit & switch). */
  children?: ReactNode;
  onCancel?: () => void;
  /** Absent: no confirm (a footer that only cancels while it waits). */
  confirmLabel?: string;
  /** The confirm's words while pending, when they change ("Starting…"). */
  busyLabel?: string;
  danger?: boolean;
  /** The confirm's work is in flight: it spins, and Cancel waits. */
  pending?: boolean;
  /** Another of the footer's verbs is in flight: Cancel and the confirm wait. */
  busy?: boolean;
  disabled?: boolean;
  onConfirm?: () => void;
  /** The verb ends the dialog: it plays the exit, then runs `onConfirm`
   *  (a parent that unmounts the dialog on confirm would cut it). */
  closeOnConfirm?: boolean;
}) {
  const close = useModalClose();
  const confirm = onConfirm && closeOnConfirm && close ? () => close(onConfirm) : onConfirm;
  return (
    <div data-slot="dialog-footer" className="flex flex-wrap items-center justify-end gap-2 border-t border-border px-5 pt-4 pb-5">
      {start || note ? (
        <div data-footer-start className={`flex min-w-0 items-center gap-2 ${fill ? "flex-1 basis-0" : "me-auto"}`}>
          {start}
          {note ? (
            <span data-footer-note className="min-w-0 truncate text-xs text-muted-foreground">
              {note}
            </span>
          ) : null}
        </div>
      ) : null}
      {onCancel ? (
        <Button data-dialog-cancel variant="secondary" disabled={pending || busy} onClick={() => (close ? close(onCancel) : onCancel())}>
          Cancel
        </Button>
      ) : null}
      {children}
      {confirmLabel ? (
        <Button
          data-dialog-confirm
          type={onConfirm ? "button" : "submit"}
          variant={danger ? "destructive" : "default"}
          onClick={confirm}
          disabled={pending || busy || disabled}
        >
          <BusyLabel busy={!!pending} label={confirmLabel} busyLabel={busyLabel} />
        </Button>
      ) : null}
    </div>
  );
}

/** One-clause confirmation for an irreversible action. `onConfirm` may be
 *  async; its rejection shows inline and the dialog stays open. */
export function ConfirmDialog({
  title,
  body,
  note,
  confirmLabel,
  keepLabel = "Cancel",
  danger,
  otherLabel,
  onOther,
  focusOther,
  holding = false,
  onCancel,
  onConfirm,
  onDone,
}: {
  title: string;
  body?: string;
  /** One specific fact under the body (what this move carries), a notch stronger than it. */
  note?: ReactNode;
  confirmLabel: string;
  /** The dismiss's words where "Cancel" would read as the step itself (Keep booking beside Cancel booking). */
  keepLabel?: string;
  danger?: boolean;
  /** The cost is still being counted (the note's skeleton stands in): the verb spins and waits until it is said. */
  holding?: boolean;
  /** A second answer beside the verb (Discard beside Keep trying): secondary, between Cancel and the verb. */
  otherLabel?: string;
  onOther?: () => void;
  /** the second answer holds the focus when the dialog opens */
  focusOther?: boolean;
  onCancel: () => void;
  onConfirm: () => void | Promise<void>;
  /** The confirm landed: the dialog plays its exit, then this runs. The
   *  parent clears its state here, never in `onConfirm`, so the verb's
   *  close plays the same exit as Cancel's. */
  onDone: () => void;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const otherRef = useRef<HTMLButtonElement>(null);
  const { root, closeThen } = useClosingDialog(onCancel, pending);
  const confirm = async () => {
    setPending(true);
    setError(null);
    try {
      await onConfirm();
      // The verb stays spinning through the exit, so it cannot be pressed
      // again and Cancel cannot replace the landing.
      closeThen(onDone);
    } catch (err) {
      setError(dialogErrorWords(err));
      setPending(false);
    }
  };
  return (
    <AlertDialog {...root}>
      <AlertDialogContent aria-busy={pending || undefined} {...(focusOther ? { initialFocus: otherRef } : {})}>
        {/* The form dialog's shape: 20px in, the words 16px off the footer's hairline; no close, so the title has the whole line. */}
        <AlertDialogHeader className="px-5 pt-5 pb-4 pe-5">
          <AlertDialogTitle>{title}</AlertDialogTitle>
          {body ? <AlertDialogDescription>{body}</AlertDialogDescription> : null}
          {note ? (
            <div data-confirm-note className="text-sm text-foreground">
              {note}
            </div>
          ) : null}
        </AlertDialogHeader>
        {error ? (
          <div className="px-5 pb-4">
            <ErrorLine error={error} />
          </div>
        ) : null}
        <AlertDialogFooter className="mt-0 flex-wrap items-center border-t border-border px-5 pt-4 pb-5">
          <AlertDialogCancel disabled={pending}>{keepLabel}</AlertDialogCancel>
          {otherLabel ? (
            <Button
              ref={otherRef}
              data-confirm-other
              variant="secondary"
              disabled={pending}
              onClick={() => {
                onOther?.();
                closeThen(onDone);
              }}
            >
              {otherLabel}
            </Button>
          ) : null}
          <AlertDialogAction variant={danger ? "destructive" : "default"} disabled={pending || holding} onClick={() => void confirm()}>
            <BusyLabel busy={pending || holding} label={confirmLabel} />
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export type ConfirmRequest = {
  title: string;
  body?: string;
  action: string;
  /** The dismiss's words, where "Cancel" would read as the step itself ("Keep booking"). */
  keep?: string;
  danger?: boolean;
  /** the second answer takes the first focus (Keep Both over Replace) */
  focusOther?: boolean;
  /** The step itself, run inside the confirm: the verb spins until it lands, and a refusal is the confirm's red line
   *  with the dialog kept (a refused Delete stays in its confirm). The answer resolves true once it has landed. */
  run?: () => Promise<void>;
};

type Pending = ConfirmRequest & { id: number; other?: string; resolve: (answer: boolean | "other") => void };

let queue: Pending[] = [];
let nextId = 0;
const listeners = new Set<() => void>();
const publish = (next: Pending[]) => {
  queue = next;
  for (const listener of listeners) listener();
};

/** Ask before an irreversible step; resolves true on the verb, false on
 *  Cancel, Escape or the backdrop. Requests queue and show one at a time. */
export function confirmAction(request: ConfirmRequest): Promise<boolean> {
  return new Promise((resolve) => publish([...queue, { ...request, id: nextId++, resolve: (answer) => resolve(answer === true) }]));
}

/** The same confirm with a second answer (`other`): resolves "action" on the verb, "other" on the second, null on Cancel, Escape or the backdrop. */
export function confirmChoice(request: ConfirmRequest & { other: string }): Promise<"action" | "other" | null> {
  return new Promise((resolve) => publish([...queue, { ...request, id: nextId++, resolve: (answer) => resolve(answer === true ? "action" : answer === "other" ? "other" : null) }]));
}

export function useConfirm() {
  return confirmAction;
}

/** Renders the request at the head of the queue; mounted once beside the app. */
export function ConfirmHost() {
  const head = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => queue[0],
  );
  if (!head) return null;
  // The caller hears its answer at once; the head leaves the queue only after
  // the dialog's exit, so the verb fades out as Cancel does.
  const drop = () => publish(queue.filter((entry) => entry !== head));
  return (
    <ConfirmDialog
      key={head.id}
      title={head.title}
      body={head.body}
      confirmLabel={head.action}
      {...(head.keep ? { keepLabel: head.keep } : {})}
      danger={head.danger}
      {...(head.other ? { otherLabel: head.other, onOther: () => head.resolve("other"), focusOther: head.focusOther } : {})}
      onCancel={() => {
        drop();
        head.resolve(false);
      }}
      onConfirm={async () => {
        if (head.run) await head.run();
        head.resolve(true);
      }}
      onDone={drop}
    />
  );
}
