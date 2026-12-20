import { useEffect, useMemo, useState } from "react";
import { KIND_DEFAULTS, kindDefaults, seatKey, taskProblem, type Seat, type TestTask, type TestTaskInput } from "@shared/modelTests";
import { DialogFooter } from "../../../chrome/ConfirmDialog";
import { useConfirm } from "../../../chrome/confirmQueue";
import { CheckRow, Field } from "../../../chrome/DialogField";
import { Modal, ModalBody } from "../../../chrome/Modal";
import { ChoiceSelect } from "../../../components/choice-select";
import { ChoiceToggle } from "../../../components/choice-toggle";
import { Button } from "../../../components/ui/button";
import { Input } from "../../../components/ui/input";
import { Textarea } from "../../../components/ui/textarea";
import { dayShort } from "../../../lib/duration";
import { gitLog, type GitLogEntry } from "../../../lib/fs";
import { refusalWords } from "../../../lib/settingsHome";
import type { WorkspaceIdentity } from "../../identity";
import { keepLineup, savedLineup, useOfferedSeats } from "./lineup";
import { ModelName } from "./parts";
import { removeTask, saveTask, startRun } from "./store";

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

/**
 * A test, made or edited: the words every model gets and where it starts.
 * A new one also names the models and can start at once; a test he edits
 * keeps its runs, and Remove takes the test away.
 */
export function TaskDialog({ task, identity, kinds, onClose }: { task: TestTask | null; identity: WorkspaceIdentity; kinds: readonly string[]; onClose: () => void }) {
  const [title, setTitle] = useState(task?.title ?? "");
  const [workspace, setWorkspace] = useState<string>(task?.workspace ?? "");
  const [kind, setKind] = useState(task?.kind ?? "");
  const [brief, setBrief] = useState(task?.brief ?? "");
  const [from, setFrom] = useState<"nothing" | "repo">(task?.start.kind ?? "nothing");
  const [commit, setCommit] = useState(task?.start.kind === "repo" ? task.start.commit : "");
  const [setup, setSetup] = useState(task?.setup ?? "");
  const offered = useOfferedSeats();
  // His picks by seat; the lineup is the offered seats he picked, so his rules arriving late never seat a model he turned off.
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set(savedLineup(offered).map(seatKey)));
  const lineup = useMemo(() => offered.filter((s) => picked.has(seatKey(s))), [offered, picked]);
  const pick = (seat: Seat, on: boolean) => {
    const next = new Set(picked);
    if (on) next.add(seatKey(seat));
    else next.delete(seatKey(seat));
    setPicked(next);
  };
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
      ...(task ? { id: task.id } : {}),
      title: title.trim(),
      workspace: workspace || null,
      kind,
      brief,
      threadType: task?.threadType ?? d.threadType,
      start: repo ? { kind: "repo", repo: copy.path, commit } : { kind: "nothing" },
      result: repo ? (task?.result ?? d.result) : { ...(task?.result ?? d.result), diff: false, check: undefined },
      setup: repo && setup.trim() ? setup.trim() : null,
    };
  };
  const problem = !title.trim() || !kind || !brief.trim() ? "" : from === "repo" && !copy ? "That workspace has no checkout on the box." : from === "repo" && !commit ? "Pick a commit." : null;

  /** Asks first: the test goes for good; what its runs made and what he judged stay. */
  async function remove() {
    if (!task) return;
    const { id, title: name } = task;
    const gone = await confirm({ title: `Remove “${name}”?`, body: "Its runs and what you judged stay.", action: "Remove", danger: true, run: () => removeTask(id) });
    if (gone) onClose();
  }

  async function act(what: "save" | "start") {
    setPending(what);
    setError("");
    try {
      const saved = await saveTask(input());
      const why = taskProblem(saved);
      if (why) {
        setError(why);
        setPending(null);
        return;
      }
      if (what === "start") {
        keepLineup(lineup);
        await startRun([saved.id], lineup);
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
          <Textarea rows={4} className="max-sm:max-h-[7.5rem]" value={brief} onChange={(e) => setBrief(e.target.value)} />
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
        {/* The host refuses the network to every attempt until an outward-only network is built: the box is drawn off, never a working switch. */}
        <CheckRow
          className="-mt-2"
          disabled
          checked={false}
          onCheckedChange={() => undefined}
          label={
            <>
              <span className="block">Allow network</span>
              <span className="block text-xs text-muted-foreground">Not yet: every test runs with no network.</span>
            </>
          }
        />
        {task ? null : (
          <div className="flex flex-col">
            <span className="text-xs font-medium text-muted-foreground">Models</span>
            <div className="mt-1 grid grid-cols-2 gap-x-6 max-sm:grid-cols-1">
              {offered.map((seat) => (
                <CheckRow
                  key={seatKey(seat)}
                  checked={lineup.some((s) => seatKey(s) === seatKey(seat))}
                  onCheckedChange={(on) => pick(seat, on)}
                  label={<ModelName provider={seat.provider} model={seat.model} />}
                />
              ))}
            </div>
          </div>
        )}
      </ModalBody>
      <DialogFooter
        onCancel={onClose}
        note={error || problem || (!task && lineup.length < 2 ? "Pick two models or more." : undefined)}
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
