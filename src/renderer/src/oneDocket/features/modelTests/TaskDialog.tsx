import { useEffect, useMemo, useState, useRef } from "react";
import { FENCE_NO_NETWORK_LINE, FENCE_OFF_RISK_LINE, FENCE_PROVIDERS_LINE, KIND_DEFAULTS, fenceProblem, kindDefaults, seatKey, taskProblem, type Seat, type TestTask, type TestTaskInput } from "@shared/modelTests";
import { DialogFooter } from "../../../chrome/ConfirmDialog";
import { useConfirm } from "../../../chrome/confirmQueue";
import { CheckRow, Field } from "../../../chrome/DialogField";
import { Modal, ModalBody } from "../../../chrome/Modal";
import { Loaded } from "../../../components/bones";
import { ChoiceSelect } from "../../../components/choice-select";
import { ChoiceToggle } from "../../../components/choice-toggle";
import { Button } from "../../../components/ui/button";
import { Input } from "../../../components/ui/input";
import { Textarea } from "../../../components/ui/textarea";
import { dayShort } from "../../../lib/duration";
import { gitLog, type GitLogEntry } from "../../../lib/fs";
import { refusalWords } from "../../../lib/settingsHome";
import { FailLine } from "../../../surfaces/FailLine";
import type { WorkspaceIdentity } from "../../identity";
import { fenceChoice, keepLineup, seatsFor, useOfferedSeats, usePicks } from "./lineup";
import { ModelName, SwitchRow } from "./parts";
import { refreshRunSettings, removeTask, saveTask, startRun, useRunSettingsRead } from "./store";

/** A kind as a sentence's first word: "Web screen". */
export const kindWord = (kind: string): string => (kind ? kind[0]!.toUpperCase() + kind.slice(1) : kind);

/** The checkout a repo task starts from: the copy on the host that keeps the tests (the box), where it has one. */
export function homeCopy(identity: WorkspaceIdentity, key: string | null): { environmentId: string; path: string } | null {
  const group = key ? identity.groups.get(key as never) : undefined;
  if (!group || group.kind !== "code") return null;
  const copy = identity.boxHost
    ? group.copies.find((c) => identity.wireHost(c.environmentId) === identity.boxHost)
    : (group.copies.find((c) => c.environmentId === "local" || c.environmentId === "web") ?? group.copies[0]);
  return copy?.git ? { environmentId: copy.environmentId, path: copy.path } : null;
}

/** What the Models list looks like while his rules and the catalog are read: its bones are drawn from these. */
// Twelve rows, near what his rules leave of the catalogs, so the dialog does not grow when the list lands.
const SAMPLE_SEATS: Seat[] = Array.from({ length: 12 }, (_, i) => ({ provider: i % 2 ? "codex" : "claude", model: `gpt-6.3-astra-${i}`, reasoning: "high" }));

/**
 * A test, made or edited: the words every model gets, where it starts and
 * whether its attempts run fenced. A new one also names the models and can
 * start at once; a test he edits keeps its runs, and Remove takes the test
 * away.
 *
 * Fence attempts is his switch. A saved test shows its own; a new one starts
 * at his default (off unless he changed it), or on once he pastes into the
 * brief: pasted words may be someone else's. His own press on the switch
 * wins from then on.
 */
export function TaskDialog({ task, identity, kinds, onStarted, onClose }: { task: TestTask | null; identity: WorkspaceIdentity; kinds: readonly string[]; /** Its run began. */ onStarted?: () => void; onClose: () => void }) {
  const [title, setTitle] = useState(task?.title ?? "");
  const [workspace, setWorkspace] = useState<string>(task?.workspace ?? "");
  const [kind, setKind] = useState(task?.kind ?? "");
  const [brief, setBrief] = useState(task?.brief ?? "");
  const [from, setFrom] = useState<"nothing" | "repo">(task?.start.kind ?? "nothing");
  const [commit, setCommit] = useState(task?.start.kind === "repo" ? task.start.commit : "");
  const [setup, setSetup] = useState(task?.setup ?? "");
  const { settings, failed: settingsFailed, retry: readSettingsAgain } = useRunSettingsRead();
  // His default as the host has it now, not as this window last read it.
  useEffect(refreshRunSettings, []);
  /** His own press on the switch; null until he makes one. */
  const [chosen, setChosen] = useState<boolean | null>(null);
  const [pasted, setPasted] = useState(false);
  const { fenced, known: fenceKnown } = fenceChoice({ chosen, saved: task ? task.fenced : null, pasted, his: settings?.fenced ?? null });
  const offer = useOfferedSeats();
  const offered = useMemo(() => offer.seats ?? [], [offer.seats]);
  const { lineup, picks, pick } = usePicks(offered, fenced);
  /** Some model he could seat cannot run fenced: the switch says which harnesses a fenced test runs on. */
  const leavesOut = fenceProblem({ fenced: true, lineup: task?.lineup }, offered) !== null;
  const [pending, setPending] = useState<"save" | "start" | null>(null);
  const confirm = useConfirm();
  const [error, setError] = useState("");

  const copy = homeCopy(identity, workspace || null);
  const commits = useCommits(from === "repo" ? copy : null);
  useEffect(() => {
    if (commits && !commits.some((c) => c.hash === commit)) setCommit(commits[0]?.hash ?? "");
  }, [commits]);

  const workspaces = useMemo(
    () => [...identity.groups.values()].map((g) => ({ value: g.key, label: g.label })).sort((a, b) => a.label.localeCompare(b.label)),
    [identity],
  );
  const kindList = useMemo(() => [...new Set([...Object.keys(KIND_DEFAULTS), ...kinds.map((k) => k.toLowerCase())])], [kinds]);

  const input = (): TestTaskInput => {
    const d = kindDefaults(kind);
    const repo = from === "repo" && copy && commit;
    return {
      // A new test this dialog already saved (its start was refused, or it cannot run as it stands) is saved again as itself.
      ...(task ? { id: task.id } : savedId.current ? { id: savedId.current } : {}),
      title: title.trim(),
      workspace: workspace || null,
      kind,
      brief,
      threadType: task?.threadType ?? d.threadType,
      start: repo ? { kind: "repo", repo: copy.path, commit } : { kind: "nothing" },
      result: repo ? (task?.result ?? d.result) : { ...(task?.result ?? d.result), diff: false, check: undefined },
      setup: repo && setup.trim() ? setup.trim() : null,
      fenced,
    };
  };
  const problem = !title.trim() || !kind || !brief.trim() || !fenceKnown ? "" : from === "repo" && !copy ? "That workspace has no checkout on the box." : from === "repo" && !commit ? "Pick a commit." : null;

  /** Asks first: the test goes for good; what its runs made and what he judged stay. */
  async function remove() {
    if (!task) return;
    const { id, title: name } = task;
    const gone = await confirm({ title: `Remove “${name}”?`, body: "Its runs and what you judged stay.", action: "Remove", danger: true, run: () => removeTask(id) });
    if (gone) onClose();
  }

  /** The id the host gave this dialog's new test at its first save, so a second press makes no second copy. */
  const savedId = useRef<string | null>(null);
  async function act(what: "save" | "start") {
    setPending(what);
    setError("");
    try {
      const saved = await saveTask(input());
      savedId.current = saved.id;
      const why = taskProblem(saved);
      if (why) {
        setError(why);
        setPending(null);
        return;
      }
      if (what === "start") {
        keepLineup(picks, offered);
        await startRun([saved.id], lineup);
        onStarted?.();
      }
      onClose();
    } catch (err) {
      setError(refusalWords(err) || "It could not be saved.");
      setPending(null);
    }
  }

  return (
    <Modal title={task ? "Edit test" : "New test"} size="md" busy={pending !== null} onClose={onClose}>
      <ModalBody>
        <Field label="Title">
          <Input value={title} onChange={(e) => setTitle(e.target.value)} autoFocus={!task} />
        </Field>
        <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
          <Field label="Workspace">
            <ChoiceSelect label="Workspace" className="w-full" value={workspace} onChange={setWorkspace} options={[{ value: "", label: "None" }, ...workspaces]} />
          </Field>
          <Field label="Kind of work">
            <ChoiceSelect
              label="Kind of work"
              className="w-full"
              value={kind}
              onChange={setKind}
              options={[...(kind ? [] : [{ value: "", label: "Choose…" }]), ...kindList.map((k) => ({ value: k, label: kindWord(k) }))]}
            />
          </Field>
        </div>
        <Field label="Brief">
          <Textarea rows={4} className="max-sm:max-h-[7.5rem]" value={brief} onChange={(e) => setBrief(e.target.value)} onPaste={() => !task && setPasted(true)} />
        </Field>
        <Field label="Starts from">
          <ChoiceToggle
            label="Starts from"
            value={from}
            onChange={setFrom}
            options={[
              { value: "nothing", label: "Nothing" },
              { value: "repo", label: "The repo at a commit", disabled: !copy, note: copy ? undefined : "Pick a workspace with code on the box" },
            ]}
          />
        </Field>
        {from === "repo" && copy ? (
          <div className="-mt-2 grid grid-cols-2 gap-3 max-sm:grid-cols-1">
            <ChoiceSelect
              label="Commit"
              className="w-full"
              value={commit}
              onChange={setCommit}
              options={commits === null ? [{ value: commit, label: "Reading commits…" }] : commits.map((c) => ({ value: c.hash, label: `${c.subject}, ${dayShort(Date.parse(c.date))}` }))}
            />
            <Input aria-label="Before it starts" value={setup} onChange={(e) => setSetup(e.target.value)} placeholder="Run first" />
          </div>
        ) : null}
        {/* A new test's switch is drawn only once it is known where it stands (his default read): never "off" by guess. */}
        <Loaded
          data={fenceKnown ? fenced : null}
          sample={false}
          label="Loading your default for the fence"
          failed={
            !fenceKnown && settingsFailed ? (
              <div className="flex min-h-7 items-center gap-3">
                <span className="text-muted-foreground">Your default for the fence could not be read.</span>
                <Button variant="ghost" size="sm" onClick={readSettingsAgain}>
                  Retry
                </Button>
              </div>
            ) : null
          }
        >
          {(on) => (
            <SwitchRow
              label="Fence attempts"
              checked={on}
              onCheckedChange={setChosen}
              description={on ? (leavesOut ? `${FENCE_NO_NETWORK_LINE} ${FENCE_PROVIDERS_LINE}` : FENCE_NO_NETWORK_LINE) : FENCE_OFF_RISK_LINE}
            />
          )}
        </Loaded>
        {task ? null : (
          <div className="flex flex-col">
            <span className="text-xs font-medium text-muted-foreground">Models</span>
            <Loaded
              data={offer.seats}
              sample={SAMPLE_SEATS}
              label="Loading the models"
              failed={
                offer.failed ? (
                  <div className="mt-1 flex min-h-7 items-center gap-3">
                    <span className="text-muted-foreground">The models could not be read.</span>
                    <Button variant="ghost" size="sm" onClick={offer.retry}>
                      Retry
                    </Button>
                  </div>
                ) : null
              }
            >
              {(seats) =>
                seats.length ? (
                  <div className="mt-1 grid grid-cols-2 gap-x-6 max-sm:grid-cols-1">
                    {seatsFor(seats, fenced).map((seat) => (
                      <CheckRow
                        key={seatKey(seat)}
                        checked={lineup.some((s) => seatKey(s) === seatKey(seat))}
                        onCheckedChange={(on) => pick(seat, on)}
                        label={<ModelName provider={seat.provider} model={seat.model} />}
                      />
                    ))}
                  </div>
                ) : (
                  <p className="m-0 mt-1 text-xs text-muted-foreground">No model is turned on in Settings</p>
                )
              }
            </Loaded>
          </div>
        )}
        {/* Read whole: a refusal is a sentence, and the footer's note is one cut line. */}
        {error ? <FailLine words={error} className="text-pretty" /> : null}
      </ModalBody>
      <DialogFooter
        onCancel={onClose}
        note={problem || (!task && lineup.length < 2 ? "Pick two models or more." : undefined)}
        start={
          task ? (
            <Button variant="ghost" disabled={pending !== null} onClick={() => void remove()}>
              Remove…
            </Button>
          ) : undefined
        }
        confirmLabel={task ? "Save" : "Start test"}
        pending={pending === (task ? "save" : "start")}
        busy={pending !== null && pending !== (task ? "save" : "start")}
        disabled={problem !== null || (!task && lineup.length < 2)}
        onConfirm={() => void act(task ? "save" : "start")}
      >
        {task ? null : (
          <Button variant="secondary" disabled={pending !== null || problem !== null} onClick={() => void act("save")}>
            Save
          </Button>
        )}
      </DialogFooter>
    </Modal>
  );
}

/** The last commits of a checkout, newest first; null while they are read. */
function useCommits(copy: { environmentId: string; path: string } | null): GitLogEntry[] | null {
  const [commits, setCommits] = useState<GitLogEntry[] | null>(null);
  const key = copy ? `${copy.environmentId}:${copy.path}` : "";
  useEffect(() => {
    if (!copy) return setCommits(null);
    let live = true;
    setCommits(null);
    gitLog(copy.environmentId, copy.path, 20).then(
      (list) => live && setCommits(list),
      () => live && setCommits([]),
    );
    return () => {
      live = false;
    };
  }, [key]);
  return commits;
}
