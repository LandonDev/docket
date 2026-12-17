import { dialogErrorWords } from "../../lib/dialogErrorWords";
import { useCallback, useEffect, useState } from "react";
import type { SetupPeek, SetupState, SetupStep } from "@server/shared/contract-devices";
import { runDone, type RunRow } from "@server/shared/setupRun";
import { PageRow } from "../../components/page";
import { BusyLabel, Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { DialogFooter } from "../../chrome/ConfirmDialog";
import { Field } from "../../chrome/DialogField";
import { Modal, ModalBody, useModalClose } from "../../chrome/Modal";
import { giveSetupFolders, leaveSetup, onDevicesPush, peekSetupLink, readSetupState, retrySetupStep, startSetup, type StepPush } from "../../lib/devicesClient";
import { pickFolders } from "../../lib/fs";
import { thisDesktopInLine, thisDesktopName } from "../../lib/native";
import { allDone, givesText, landStep } from "../settings/hosts/computersText";
import { ChecklistRow, FixRow, useChecklistFixes } from "../settings/computers/SetupRun";
import { useHost } from "../settings/parts/hostRpc";
import { LOCAL_ENVIRONMENT_ID } from "../../lib/connection";
import { hostOf } from "./setupFlow";

/**
 * The computer's side of a setup link (docs/agents/pc-setup.md "On the PC"):
 * paste the link, see who gives what from where, Set up this PC, then each
 * step until Ready. The first screen of a fresh install, and Settings →
 * Hosts → Use a setup link…. The link stays in this component's state, and
 * only until the setup starts.
 */

/** `readFailed`: the last read of the steps did not answer (the setup still runs on its host); a Retry asks again. */
/** `paste` may open filled: a link Docket was opened with goes on to its peek at once; a refusal stands as the field's error. */
type Phase = { at: "paste"; link?: string; error?: string } | { at: "confirm"; link: string; peek: SetupPeek } | { at: "steps"; state: SetupState; readFailed?: boolean };

export interface UseSetupLinkProps {
  onClose: () => void;
  /** The first screen of a fresh install: its way out is Skip. */
  first?: boolean;
  /** Where it opens (ui:preview's fixtures; a setup under way opens on its steps). */
  phase?: Phase;
}

/** A step pushed over the one on file, in the checklist's row too until the host folds it again. */
const land = (state: SetupState, { words, ...row }: StepPush): SetupState => ({
  ...state,
  steps: landStep(state.steps, row),
  ...(state.rows ? { rows: state.rows.map((r) => (r.step === row.step ? { ...row } : r)) } : {}),
  ...(words ? { words } : {}),
});

/** The rows the dialog draws: the one checklist (src/shared/setupRun.ts) where the host folds it, else its link steps. */
export const checklistOf = (state: SetupState): RunRow[] => state.rows ?? state.steps;

/** Done when the host says so; or, from pushes since its last answer, every link step and every checklist row. */
export const setupReady = (state: SetupState): boolean => state.done || (allDone(state.steps) && (!state.rows || runDone(state.rows)));

export function UseSetupLinkDialog(props: UseSetupLinkProps) {
  const { title, pending, at, body } = useSetupLink(props);
  return (
    <Modal onClose={props.onClose} busy={pending} title={title} size="sm" data-setup-link={at}>
      {body}
    </Modal>
  );
}

/** The flow's title, wait and body, apart from its frame (UseSetupLink.preview.tsx draws it in the Modal's box). */
export function useSetupLink({ onClose, first = false, phase: initial }: UseSetupLinkProps) {
  const [phase, setPhase] = useState<Phase>(initial ?? { at: "paste" });
  const [pending, setPending] = useState(false);
  // The host says done; steps that landed by push since its last answer say it too.
  const ready = phase.at === "steps" && setupReady(phase.state);

  // Once under way: each step as it moves, and the state read again on a push it cannot place.
  // A read that fails is said over the steps with Retry, never as a refused Start: the link is claimed by then.
  const reread = useCallback(async () => {
    try {
      const state = await readSetupState();
      setPhase((p) => (p.at === "steps" ? { at: "steps", state: state ?? p.state } : p));
    } catch {
      setPhase((p) => (p.at === "steps" ? { ...p, readFailed: true } : p));
    }
  }, []);
  useEffect(() => {
    if (phase.at !== "steps") return;
    return onDevicesPush({
      step: (step) => setPhase((p) => (p.at === "steps" ? { ...p, state: land(p.state, step) } : p)),
      // The checklist past the link moved (its kind, a sync's first round, Ready for work): read it again.
      run: () => void reread(),
    });
  }, [phase.at, reread]);

  const here = thisDesktopName();
  const title = phase.at === "steps" ? (ready ? "Ready" : `Setting up ${thisDesktopInLine()}`) : "Use a setup link";
  const body =
    phase.at === "paste" ? (
      <Paste
        first={first}
        initial={phase}
        onClose={onClose}
        pending={pending}
        setPending={setPending}
        onPeek={(link, peek) => setPhase({ at: "confirm", link, peek })}
      />
    ) : phase.at === "confirm" ? (
      <Confirm
        link={phase.link}
        peek={phase.peek}
        onClose={onClose}
        pending={pending}
        setPending={setPending}
        verb={`Set up ${thisDesktopInLine()}`}
        onStarted={(state) => {
          setPhase({ at: "steps", state });
          void reread();
        }}
      />
    ) : ready ? (
      <Ready line={`${here} has everything ${phase.state.giver} gave it.`} onClose={onClose} />
    ) : (
      <Steps state={phase.state} readFailed={phase.readFailed === true} onReread={reread} onLeave={onClose} />
    );
  return { title, pending, at: phase.at, body };
}

function Paste({
  first,
  initial,
  onClose,
  pending,
  setPending,
  onPeek,
}: {
  first: boolean;
  initial: { link?: string; error?: string };
  onClose: () => void;
  pending: boolean;
  setPending: (on: boolean) => void;
  onPeek: (link: string, peek: SetupPeek) => void;
}) {
  const close = useModalClose();
  const [link, setLink] = useState(initial.link ?? "");
  const [error, setError] = useState<string | null>(initial.error ?? null);
  const go = async (text: string): Promise<void> => {
    setPending(true);
    setError(null);
    try {
      onPeek(text.trim(), await peekSetupLink(text.trim()));
    } catch (err) {
      setError(dialogErrorWords(err));
    } finally {
      setPending(false);
    }
  };
  // Opened with a link (the installer's, a docket://setup press): straight on to who gives what from where.
  const opened = initial.link && !initial.error ? initial.link : null;
  useEffect(() => {
    if (opened) void go(opened);
    // Once, for the link it opened with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opened]);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (link.trim() && !pending) void go(link);
      }}
    >
      <ModalBody>
        <Field label="Paste the setup link" error={error}>
          <Input
            data-setup-field
            value={link}
            autoFocus
            spellCheck={false}
            autoComplete="off"
            onChange={(e) => {
              setLink(e.target.value);
              setError(null);
            }}
            className="font-mono text-xs"
          />
        </Field>
      </ModalBody>
      <DialogFooter pending={pending} confirmLabel="Continue" disabled={!link.trim()}>
        {/* The first screen's way on without a link; elsewhere it is Cancel. */}
        <Button data-setup-skip variant="secondary" disabled={pending} onClick={() => (close ? close(onClose) : onClose())}>
          {first ? "Skip" : "Cancel"}
        </Button>
      </DialogFooter>
    </form>
  );
}

function Confirm({
  link,
  peek,
  verb,
  onClose,
  pending,
  setPending,
  onStarted,
}: {
  link: string;
  peek: SetupPeek;
  verb: string;
  onClose: () => void;
  pending: boolean;
  setPending: (on: boolean) => void;
  onStarted: (state: SetupState) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const start = async (): Promise<void> => {
    setPending(true);
    setError(null);
    try {
      await startSetup(link);
    } catch (err) {
      setError(dialogErrorWords(err));
      return;
    } finally {
      setPending(false);
    }
    // Started, so the link is claimed and Allow is awaited: the steps, from the peek until the host's first answer lands.
    onStarted({ giver: peek.giver, origin: peek.origin, steps: [{ step: "link", state: "done" }, { step: "allow", state: "working" }], words: null, done: false });
  };
  return (
    <>
      <ModalBody>
        <p data-setup-gives className="text-[13px] text-foreground">
          From <span className="font-medium">{peek.giver}</span> at <span className="font-medium">{hostOf(peek.origin)}</span>: {givesText(peek.items)}
        </p>
        {error ? <p className="whitespace-pre-wrap text-xs text-destructive">{error}</p> : null}
      </ModalBody>
      <DialogFooter onCancel={onClose} confirmLabel={verb} pending={pending} onConfirm={() => void start()} />
    </>
  );
}

const LINK_STEPS: readonly string[] = ["link", "allow", "accounts", "lifeos", "work", "folders"];
const isLinkStep = (step: string): step is SetupStep => LINK_STEPS.includes(step);

function Steps({
  state,
  readFailed,
  onReread,
  onLeave,
}: {
  state: SetupState;
  readFailed: boolean;
  onReread: () => Promise<void>;
  onLeave: () => void;
}) {
  const close = useModalClose();
  const steps = state.steps;
  // A row Ready for work can fix (Install, Sign in, Clone all, Turn on) has that press here, on this computer.
  const host = useHost(LOCAL_ENVIRONMENT_ID);
  const fixes = useChecklistFixes(host, checklistOf(state));
  const [busy, setBusy] = useState<SetupStep | "read" | "leave" | null>(null);
  const [errors, setErrors] = useState<Partial<Record<SetupStep, string>>>({});
  const reread = async (): Promise<void> => {
    setBusy("read");
    await onReread();
    setBusy(null);
  };
  const run = async (step: SetupStep, work: () => Promise<unknown>): Promise<void> => {
    setBusy(step);
    setErrors(({ [step]: _gone, ...rest }) => rest);
    try {
      await work();
      await onReread();
    } catch (err) {
      setErrors((prev) => ({ ...prev, [step]: dialogErrorWords(err) }));
    } finally {
      setBusy(null);
    }
  };
  const leave = async (): Promise<void> => {
    setBusy("leave");
    // The host keeps the steps either way; closing is what he asked for.
    await leaveSetup(true).catch(() => {});
    setBusy(null);
    if (close) close(onLeave);
    else onLeave();
  };
  // His pick goes once the giver allowed this computer: before that there is nothing to show the folders in.
  const allowed = steps.some((s) => s.step === "allow" && s.state === "done");
  const addFolders = async (): Promise<void> => {
    const paths = await pickFolders("Folders for Files");
    if (paths) await giveSetupFolders(paths);
  };
  return (
    <>
      {/* The header's × is its one close: the steps run on with the dialog shut, so no footer says Close twice. */}
      <ModalBody className="gap-0 pt-1 pb-3">
        {/* The host's answer did not come: one red line over the steps there are, with the list's one button weight. */}
        {readFailed ? (
          <p role="alert" data-setup-read-failed className="flex items-center gap-2 py-2 text-xs text-destructive">
            <span className="min-w-0 flex-1 text-pretty">Couldn't read the steps</span>
            <Button variant="secondary" size="sm" disabled={busy !== null} onClick={() => void reread()}>
              <BusyLabel busy={busy === "read"} label="Retry" />
            </Button>
          </p>
        ) : null}
        {checklistOf(state).map((row) => {
          const step = isLinkStep(row.step) ? row.step : null;
          if (row.fixes?.length)
            return (
              <FixRow
                key={row.step}
                host={host}
                row={row}
                giver={state.giver}
                fixes={fixes.fixesOf(row)}
                onDone={() => {
                  void fixes.reread();
                  void onReread();
                }}
              />
            );
          return (
            <ChecklistRow
              key={row.step}
              row={row}
              giver={state.giver}
              description={row.step === "allow" && state.words && row.state !== "done" ? <span data-setup-words className="font-medium text-foreground">{state.words.join(" · ")}</span> : undefined}
              error={step ? errors[step] : undefined}
            >
              {/* One button weight in the list: Retry and Add folders… are both secondary. */}
              {step && row.state === "failed" ? (
                <Button variant="secondary" size="sm" disabled={busy !== null} onClick={() => void run(step, () => retrySetupStep(step))}>
                  <BusyLabel busy={busy === step} label="Retry" />
                </Button>
              ) : step === "folders" && row.state === "waiting" && allowed ? (
                <Button variant="secondary" size="sm" disabled={busy !== null} onClick={() => void run("folders", addFolders)}>
                  <BusyLabel busy={busy === "folders"} label="Add folders…" />
                </Button>
              ) : undefined}
            </ChecklistRow>
          );
        })}
        {/* Left, the steps run on, but this screen stays shut at launch until he picks it up here or on the giver. */}
        <PageRow data-setup-leave="" title="Leave setup">
          <Button variant="secondary" size="sm" disabled={busy !== null} onClick={() => void leave()}>
            <BusyLabel busy={busy === "leave"} label="Leave" />
          </Button>
        </PageRow>
      </ModalBody>
    </>
  );
}

function Ready({ line, onClose }: { line: string; onClose: () => void }) {
  return (
    <>
      <ModalBody>
        <p data-setup-ready className="text-[13px] text-foreground">
          {line}
        </p>
      </ModalBody>
      <DialogFooter confirmLabel="Done" closeOnConfirm onConfirm={onClose} />
    </>
  );
}
