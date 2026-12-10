import { useEffect, useId, useState } from "react";
import type { SetupItems } from "@server/shared/contract-devices";
import type { LifeosStatus } from "@server/shared/contract-work-lifeos";
import { BusyLabel, Button } from "../../../components/ui/button";
import { Input } from "../../../components/ui/input";
import { Tip } from "../../../components/tip";
import { DialogFooter, ErrorLine } from "../../../chrome/ConfirmDialog";
import { CheckRow, Field } from "../../../chrome/DialogField";
import { ModalBody, useModalClose } from "../../../chrome/Modal";
import { LOCAL_ENVIRONMENT_ID } from "../../../lib/connection";
import { cancelSetupLink, installOverSsh, makeSetupLink, type MadeLink, type OverSshAnswer } from "../../../lib/devicesClient";
import { thisDesktopInLine } from "../../../lib/native";
import { useWorkspaces } from "../../../lib/tcserver/workspaces";
import { hostRequest } from "../parts/hostRpc";
import { addErrorWords } from "./addWords";
import { ChoiceField, Secret, useFrame } from "./frame";
import { GIVEN, KindChoice, kindOfDraft, type KindDraft, type KindJob } from "./kind";

/**
 * Set up a new computer (docs/agents/pc-setup.md "The setup link"): a name and the list of what it gets, then the
 * link with Copy and the time it ends. Cancel the link withdraws it. The link lives in the dialog's state alone.
 */

type Workspace = { id: string; name: string; sector?: string | null };

/** Signed in to LifeOS: a token is here, whether or not LifeOS answered last. */
const signedIn = (status: LifeosStatus | null): boolean =>
  !!status && (status.lifeos.state === "connected" || status.lifeos.state === "connecting" || status.lifeos.state === "unreachable");

export function SetupWay({ onClose, onChanged }: { onClose: () => void; onChanged: () => void }) {
  const work = useWorkspaces().filter((w) => w.kind === "work");
  const [lifeos, setLifeos] = useState<LifeosStatus | null>(null);
  useEffect(() => {
    void hostRequest<LifeosStatus>(LOCAL_ENVIRONMENT_ID, "work.lifeos.status").then(setLifeos, () => setLifeos(null));
  }, []);
  return <SetupWayView onClose={onClose} onChanged={onChanged} workspaces={work.map(({ id, name, sector }) => ({ id, name, sector }))} lifeosSignedIn={signedIn(lifeos)} />;
}

export type SetupWayViewProps = {
  onClose: () => void;
  onChanged?: () => void;
  workspaces: Workspace[];
  lifeosSignedIn: boolean;
  /** A link already made (ui:preview's fixture). */
  made?: MadeLink | null;
};

export function SetupWayView({ onClose, onChanged = () => {}, workspaces, lifeosSignedIn, made: madeAtFirst = null }: SetupWayViewProps) {
  const [pending, setPending] = useState(false);
  const [made, setMade] = useState<MadeLink | null>(madeAtFirst);
  useFrame({ title: "Set up a new computer", endsAt: made?.expiresAt, busy: pending });
  return made ? (
    <LinkMade made={made} onClose={onClose} onChanged={onChanged} />
  ) : (
    <SetupForm
      workspaces={workspaces}
      lifeosSignedIn={lifeosSignedIn}
      onClose={onClose}
      pending={pending}
      setPending={setPending}
      onMade={(next) => {
        setMade(next);
        onChanged();
      }}
    />
  );
}

/** The link, Copy and its end on the frame's line. Cancel the link takes it back; Done keeps it for the computer. */
function LinkMade({ made, onClose, onChanged }: { made: MadeLink; onClose: () => void; onChanged: () => void }) {
  const close = useModalClose();
  const [error, setError] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const cancel = async (): Promise<void> => {
    setCancelling(true);
    setError(null);
    try {
      await cancelSetupLink(made.pairingId);
      onChanged();
      if (close) close(onClose);
      else onClose();
    } catch (err) {
      setError(addErrorWords(err, thisDesktopInLine()));
      setCancelling(false);
    }
  };
  return (
    <>
      <ModalBody>
        <Secret label="Link" value={made.link} />
        <OverSsh link={made.link} />
        <ErrorLine error={error} />
      </ModalBody>
      <DialogFooter busy={cancelling} confirmLabel="Done" closeOnConfirm onConfirm={onClose}>
        <Button data-setup-cancel variant="secondary" disabled={cancelling} onClick={() => void cancel()}>
          <BusyLabel busy={cancelling} label="Cancel the link" />
        </Button>
      </DialogFooter>
    </>
  );
}

/**
 * Install over SSH (devices/setup/overSsh.ts): this Mac's own ssh installs Docket on a Mac or Linux computer with
 * Remote Login on and opens it with the link. No password is asked; the answer is the installer's last word.
 */
function OverSsh({ link }: { link: string }) {
  const [target, setTarget] = useState("");
  const [running, setRunning] = useState(false);
  const [answer, setAnswer] = useState<OverSshAnswer | null>(null);
  const install = async (): Promise<void> => {
    setRunning(true);
    setAnswer(null);
    try {
      setAnswer(await installOverSsh(target.trim(), link));
    } catch (err) {
      setAnswer({ ok: false, reason: addErrorWords(err, thisDesktopInLine()), lines: [] });
    } finally {
      setRunning(false);
    }
  };
  return (
    <Field
      label="Install over SSH"
      hint={answer?.ok ? "Installed. Docket opens there with the link." : "A Mac or Linux computer with Remote Login on"}
      error={answer && !answer.ok ? answer.reason : undefined}
    >
      <SshRow target={target} running={running} onTarget={(next) => { setTarget(next); setAnswer(null); }} onInstall={() => void install()} />
    </Field>
  );
}

/** The field's control: the address and Install, wired by the Field around it. */
function SshRow({
  target,
  running,
  onTarget,
  onInstall,
  id,
  "aria-describedby": describedBy,
  "aria-invalid": invalid,
}: {
  target: string;
  running: boolean;
  onTarget: (next: string) => void;
  onInstall: () => void;
  id?: string;
  "aria-describedby"?: string;
  "aria-invalid"?: boolean;
}) {
  return (
    <div data-setup-ssh className="flex items-center gap-1">
      <Input
        id={id}
        aria-describedby={describedBy}
        aria-invalid={invalid}
        value={target}
        disabled={running}
        placeholder="user@host"
        spellCheck={false}
        autoComplete="off"
        onChange={(e) => onTarget(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && target.trim() && !running) {
            e.preventDefault();
            onInstall();
          }
        }}
        className="flex-1 font-mono text-xs"
      />
      <Button variant="secondary" disabled={!target.trim() || running} onClick={onInstall}>
        <BusyLabel busy={running} label="Install" />
      </Button>
    </div>
  );
}

function SetupForm({
  workspaces,
  lifeosSignedIn,
  onClose,
  pending,
  setPending,
  onMade,
}: {
  workspaces: Workspace[];
  lifeosSignedIn: boolean;
  onClose: () => void;
  pending: boolean;
  setPending: (on: boolean) => void;
  onMade: (made: MadeLink) => void;
}) {
  const getsId = useId();
  const [name, setName] = useState("");
  const [items, setItems] = useState<SetupItems>({ accounts: true, lifeos: lifeosSignedIn, reader: lifeosSignedIn, folders: workspaces.length > 0 });
  const [chosen, setChosen] = useState<string[]>(() => workspaces.map((w) => w.id));
  const [kind, setKind] = useState<KindDraft>(GIVEN);
  const jobs: KindJob[] = workspaces.flatMap((w) => (w.sector ? [{ sector: w.sector, name: w.name }] : []));
  const setKindOf = kindOfDraft(kind);
  const [error, setError] = useState<string | null>(null);
  // The status answers after the dialog opens: LifeOS takes its tick once it is known signed in.
  useEffect(() => {
    setItems((prev) => ({ ...prev, lifeos: lifeosSignedIn, reader: lifeosSignedIn }));
  }, [lifeosSignedIn]);
  const set = (patch: Partial<SetupItems>) => setItems((prev) => ({ ...prev, ...patch }));
  const folders = items.folders && chosen.length > 0;

  const make = async (): Promise<void> => {
    setPending(true);
    setError(null);
    try {
      onMade(await makeSetupLink({ name: name.trim(), items: { ...items, folders }, workspaces: folders ? chosen : [], ...(setKindOf && setKindOf.kind !== "given" ? { kind: setKindOf } : {}) }));
    } catch (err) {
      setError(addErrorWords(err, thisDesktopInLine()));
    } finally {
      setPending(false);
    }
  };

  const lifeosRow = <CheckRow label="LifeOS signed in" checked={items.lifeos} disabled={!lifeosSignedIn} onCheckedChange={(on) => set({ lifeos: on, reader: on })} />;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim() && setKindOf && !pending) void make();
      }}
    >
      <ModalBody>
        <Field label="Name">
          <Input value={name} autoFocus onChange={(e) => setName(e.target.value)} placeholder="Purdue laptop" spellCheck={false} autoComplete="off" />
        </Field>
        <ChoiceField label="It gets" id={getsId}>
          <div role="group" aria-labelledby={getsId} className="flex flex-col">
            {/* Always given: everything else travels over it. */}
            <CheckRow label="Link to the box" checked disabled onCheckedChange={() => {}} />
            <CheckRow label="Your accounts" checked={items.accounts} onCheckedChange={(on) => set({ accounts: on })} />
            {lifeosSignedIn ? (
              lifeosRow
            ) : (
              <Tip label={`Work on ${thisDesktopInLine()} is not signed in to LifeOS`}>
                <span className="flex">{lifeosRow}</span>
              </Tip>
            )}
            <CheckRow className="ps-6" label="Outlook and Teams reader" checked={items.reader} disabled={!items.lifeos} onCheckedChange={(on) => set({ reader: on })} />
            <CheckRow label="Folders in Files" checked={items.folders} disabled={workspaces.length === 0} onCheckedChange={(on) => set({ folders: on })} />
            {workspaces.map((w) => (
              <CheckRow
                key={w.id}
                className="ps-6"
                label={w.name}
                checked={chosen.includes(w.id)}
                disabled={!items.folders}
                onCheckedChange={(on) => setChosen((prev) => (on ? [...prev, w.id] : prev.filter((id) => id !== w.id)))}
              />
            ))}
          </div>
        </ChoiceField>
        <KindChoice value={kind} onChange={setKind} jobs={jobs} />
        <ErrorLine error={error} />
      </ModalBody>
      <DialogFooter onCancel={onClose} confirmLabel="Make the link" pending={pending} disabled={!name.trim() || !setKindOf} />
    </form>
  );
}
