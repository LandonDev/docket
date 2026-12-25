import { dialogErrorWords } from "../../../lib/dialogErrorWords";
import { modOrCtrl } from "../../../lib/keys";
import { nameInLine } from "../../../lib/hostWords";
import { useEffect, useMemo, useState } from "react";
import type { Reasoning } from "@server/shared/catalog";
import { DialogFooter, ErrorLine } from "../../../chrome/ConfirmDialog";
import { Modal, useModalClose } from "../../../chrome/Modal";
import { Field, FieldBones, FieldRow } from "../../../chrome/DialogField";
import { ModelPicker } from "../../../chrome/ModelPicker";
import { useEnvironments, useEnvironmentStatuses } from "../../../lib/connection/status";
import { mergeModelSettings, nativeModelId, resolveModel } from "../../../lib/models";
import { pairOf, pairWorkspaces, partnersOf } from "../../../lib/projectPairs";
import type { HarnessId } from "../../../lib/session";
import { startThread } from "../../../lib/tcserver/commands";
import type { ProjectMeta, SessionMeta, ThreadType, WorkspaceMeta } from "../../../lib/tcserver/types";
import type { EnsureLinkedArgs } from "@server/shared/projectLinks";
import { copiesOf, ensureLinkedArgs, ensureLinkedOn, probeOf, type CopyProbe } from "../../../lib/projectHostChoice";
import { useProjects, useWorkspaces } from "../../../lib/tcserver/workspaces";
import { ChoiceSelect } from "../../../components/choice-select";
import { ChoiceToggle } from "../../../components/choice-toggle";
import { Textarea } from "../../../components/ui/textarea";
import { THREAD_LABELS, WORK_THREAD_TYPES } from "../threadTypes";
import { isWorkThread } from "../../../lib/workRow";
import { everyTypeAt } from "../../../lib/workspacePolicy";
import { linkedHosts } from "./boardActions";
import { pickerOf } from "./recipePick";
import { effectiveOf, pickForType } from "./standingEdit";
import { sessionStore } from "../../../lib/tcserver/store";

/**
 * "Add a thread to <batch>" (docs/LAYOUT.md "Master"): the brief first,
 * then one FieldRow per choice (type, model, effort, context, host, after),
 * the label at the row's start and the control at its end.
 * One column at the dialog's medium width, nothing scrolls. Every catalog
 * model is offered with its own effort ladder and context choices. Add
 * creates the thread on the chosen host with the master's id and sends
 * the brief as its first message; the row then arrives from the push.
 */

const TYPES: ThreadType[] = ["chat", "implementation", "planning", "research", "prototype", "project-plan"];
const NO_AFTER = "";

export type AddThreadMaster = Pick<
  SessionMeta,
  "id" | "environmentId" | "title" | "cwd" | "projectId" | "workspaceId" | "provider" | "model" | "reasoning" | "context1m" | "scope"
> &
  Partial<Pick<SessionMeta, "parentId" | "masterId" | "threadRules">>;

type ModelChoice = { choice: { harness: HarnessId; model: string }; settings: Record<string, string> };

/**
 * The model the sheet opens on for a type: the row of the master's recipe
 * for that type's role when it has one this host lists (the same row
 * app_start_thread fills from), else the master's own model, as before.
 */
export function firstChoice(master: AddThreadMaster, type: ThreadType, metaOf: (id: string) => SessionMeta | null | undefined, host = master.environmentId): ModelChoice {
  const row = pickForType(effectiveOf({ parentId: null, ...master }, metaOf), type);
  // Against the host the thread will run on: a row that host does not list falls back, one it lists is taken.
  const picked = row ? pickerOf(row, host, master.provider as HarnessId) : null;
  if (picked?.listed) return { choice: { harness: picked.harness, model: picked.model.id }, settings: picked.settings };
  return {
    choice: { harness: master.provider as HarnessId, model: master.model },
    settings: mergeModelSettings(resolveModel(master.provider as HarnessId, master.model, host), { effort: master.reasoning, context: master.context1m ? "1m" : "200k" }),
  };
}

export type HostChoice = {
  id: string;
  name: string;
  /** The project to create under on that host, the cwd when only the folder
   *  is paired, or the link facts `project.ensureLinked` makes the host's
   *  copy from; null when the host can have no copy. */
  target: { projectId: string } | { cwd: string } | { ensure: Omit<EnsureLinkedArgs, "dryRun"> } | null;
};

/** The hosts the add sheet offers (`environments` is the linked set,
 *  `linkedHosts`), this host first: the master's own project at home, and
 *  on every other host its linked copy (CLAUDE.md "One project across
 *  hosts"), or, when that host has none yet, the facts to make one. A
 *  project the linker has not stamped yet falls back to the paired folder
 *  (the same GitHub repo, else the same folder name; lib/projectPairs.ts). */
export function hostChoices(
  master: Pick<AddThreadMaster, "environmentId" | "cwd" | "projectId">,
  environments: readonly { id: string; name: string }[],
  workspaces: readonly WorkspaceMeta[],
  projects: readonly ProjectMeta[],
): HostChoice[] {
  const own = master.projectId ? projects.find((p) => p.id === master.projectId && p.environmentId === master.environmentId) : undefined;
  const linkId = own?.linkId;
  const ensure = own ? ensureLinkedArgs(own, workspaces.find((w) => w.id === own.workspaceId && w.environmentId === own.environmentId)) : null;
  const pairs = pairWorkspaces(workspaces);
  const home = pairOf(pairs, master.environmentId, master.cwd);
  const partners = home ? partnersOf(pairs, master.environmentId, master.cwd) : [];
  const ordered = [...environments].sort((a, b) =>
    a.id === master.environmentId ? -1 : b.id === master.environmentId ? 1 : 0,
  );
  return ordered
    .filter((env) => env.id !== "web")
    .map((env) => {
      if (env.id === master.environmentId) {
        return { id: env.id, name: env.name, target: master.projectId ? { projectId: master.projectId } : { cwd: master.cwd } };
      }
      if (linkId) {
        const copy = copiesOf(projects, linkId).find((p) => p.environmentId === env.id);
        return { id: env.id, name: env.name, target: copy ? { projectId: copy.id } : ensure ? { ensure } : null };
      }
      const partner = partners.find((p) => p.environmentId === env.id);
      if (!partner) return { id: env.id, name: env.name, target: null };
      const project = projects.find((p) => p.environmentId === env.id && p.cwd.replace(/\/+$/, "") === partner.cwd);
      return { id: env.id, name: env.name, target: project ? { projectId: project.id } : { cwd: partner.cwd } };
    });
}

/** The model's own effort ladder, whole: no policy cuts it for a thread. */
export function effortChoices(harness: HarnessId, model: string, environmentId: string): { value: Reasoning; label: string }[] {
  return (
    (resolveModel(harness, model, environmentId).settings ?? [])
      .find((s) => s.id === "effort")
      ?.options.map((o) => ({ value: o.value as Reasoning, label: o.label })) ?? []
  );
}

type AddThreadProps = {
  master: AddThreadMaster;
  /** The batch's other children, for After. */
  siblings: readonly Pick<SessionMeta, "id" | "title">[];
  /** The masters above are still asked for: their rules may name the model, so its rows wait, and so does Add. */
  reading?: boolean;
  onClose: () => void;
  onAdded?: (meta: SessionMeta) => void;
};

export function AddThreadDialog(props: AddThreadProps) {
  const [pending, setPending] = useState(false);
  return (
    <Modal onClose={props.onClose} busy={pending} title={`Add a thread to ${props.master.title || "the batch"}`} size="md">
      <AddThreadForm {...props} pending={pending} setPending={setPending} />
    </Modal>
  );
}

function AddThreadForm({
  master,
  siblings,
  reading = false,
  onClose,
  onAdded,
  pending,
  setPending,
}: AddThreadProps & { pending: boolean; setPending: (pending: boolean) => void }) {
  // A Work master's batch holds Work threads: chats and research, or every type where its job takes them all.
  const work = isWorkThread(master);
  const types = work && !everyTypeAt(master) ? WORK_THREAD_TYPES : TYPES;
  const [type, setType] = useState<ThreadType>(work ? "chat" : "implementation");
  const metaOf = (id: string) => sessionStore.metaOf(id);
  const [first] = useState(() => firstChoice(master, type, metaOf));
  const [choice, setChoice] = useState(first.choice);
  const [host, setHost] = useState(master.environmentId);
  const [settings, setSettings] = useState(first.settings);
  // Until he picks a model himself, the choice follows the type and the host: each type has its row in the
  // master's recipe, and a host lists its own models.
  const [picked, setPicked] = useState(false);
  const follow = (nextType: ThreadType, nextHost: string) => {
    if (picked) return;
    const next = firstChoice(master, nextType, metaOf, nextHost);
    setChoice(next.choice);
    setSettings(next.settings);
  };
  const [waited, setWaited] = useState(reading);
  if (waited && !reading) {
    setWaited(false);
    follow(type, host);
  }
  const changeType = (next: ThreadType) => {
    setType(next);
    follow(next, host);
  };
  const changeHost = (next: string) => {
    setHost(next);
    follow(type, next);
  };
  const [after, setAfter] = useState(NO_AFTER);
  const [brief, setBrief] = useState("");
  const [error, setError] = useState<string | null>(null);
  const close = useModalClose();

  const environments = useEnvironments();
  const statuses = useEnvironmentStatuses();
  const workspaces = useWorkspaces();
  const projects = useProjects();
  const hosts = useMemo(
    () => hostChoices(master, linkedHosts(environments, (id) => statuses.get(id), master), workspaces, projects),
    [master, environments, statuses, workspaces, projects],
  );
  const efforts = effortChoices(choice.harness, choice.model, host);
  const contexts = (resolveModel(choice.harness, choice.model, host).settings ?? []).find((s) => s.id === "context")?.options;
  const effort = efforts.some((e) => e.value === settings.effort) ? (settings.effort as Reasoning) : efforts[0]?.value;

  // A host with no copy yet is asked once whether it can take one (a dry run);
  // one with no checkout stays disabled with its note.
  const [probes, setProbes] = useState<ReadonlyMap<string, CopyProbe>>(new Map());
  const ensureKey = hosts.flatMap((h) => (h.target && "ensure" in h.target ? [h.id] : [])).join(",");
  useEffect(() => {
    let live = true;
    for (const h of hosts) {
      if (!h.target || !("ensure" in h.target)) continue;
      ensureLinkedOn(h.id, h.target.ensure, true).then(
        (result) => live && setProbes((prev) => new Map(prev).set(h.id, probeOf(result))),
        (err: unknown) => live && setProbes((prev) => new Map(prev).set(h.id, { state: "none", note: dialogErrorWords(err) })),
      );
    }
    return () => {
      live = false;
    };
    // The hosts list is rebuilt with every catalog push; the set needing a dry run is what matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ensureKey]);
  const usable = (h: HostChoice) => !!h.target && (!("ensure" in h.target) || probes.get(h.id)?.state === "ready");
  const noteOf = (h: HostChoice): string | undefined => {
    if (!h.target) return `No copy of the project on ${nameInLine(h.name)}`;
    const probe = probes.get(h.id);
    return "ensure" in h.target && probe?.state === "none" ? probe.note : undefined;
  };

  const chosen = hosts.find((h) => h.id === host);
  const target = chosen && usable(chosen) ? chosen.target : null;
  const canAdd = brief.trim().length > 0 && !!target && !pending && !reading;

  const add = async () => {
    if (!canAdd || !target) return;
    setPending(true);
    setError(null);
    try {
      // A host with no copy yet gets one first, then the thread starts in it.
      let place: { projectId: string } | { cwd: string };
      if ("ensure" in target) {
        const made = await ensureLinkedOn(host, target.ensure);
        if (!made.project) throw new Error(made.note ?? `No copy of the project on ${nameInLine(chosen?.name ?? host)}`);
        place = { projectId: made.project.id };
      } else place = target;
      const meta = await startThread(
        {
          environmentId: host,
          threadType: type,
          provider: choice.harness,
          model: nativeModelId(choice.model),
          reasoning: effort,
          context1m: contexts ? settings.context === "1m" : undefined,
          ...place,
          masterId: master.id,
          // On another host the master's standing rules go with the create: that host holds no row to read them from.
          ...(host === master.environmentId ? {} : { masterRules: effectiveOf({ parentId: null, ...master }, metaOf) }),
          startedBy: master.id,
          ...(after ? { after } : {}),
          queue: true,
        },
        brief.trim(),
      );
      onAdded?.(meta);
      if (close) close(onClose);
      else onClose();
    } catch (err) {
      setError(dialogErrorWords(err));
      setPending(false);
    }
  };

  const hostOptions = hosts.map((h) => ({ value: h.id, label: h.name, disabled: !usable(h), note: noteOf(h) }));

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void add();
      }}
    >
      {/* The rows carry their own 8px, so the brief and the rows sit 16px apart. */}
      <div className="flex flex-col gap-2 px-5 pt-4 pb-2">
        <Field label="Brief">
        <Textarea
          autoFocus
          value={brief}
          onChange={(e) => setBrief(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && modOrCtrl(e)) {
              e.preventDefault();
              void add();
            }
          }}
          disabled={pending}
          className="min-h-24 max-h-60 resize-none"
        />
        </Field>
        <div className="flex flex-col">
          <FieldRow label="Type">
            <ChoiceToggle label="Type" wrap value={type} options={types.map((t) => ({ value: t, label: THREAD_LABELS[t] }))} onChange={changeType} />
          </FieldRow>
          {reading ? (
            <FieldBones className="gap-0" rows={[{ control: "select", label: "Model" }, { control: "select", label: "Effort" }]} />
          ) : (
            <FieldRow label="Model">
              <span className="flex items-center" data-model-picker>
                <ModelPicker
                  harness={choice.harness}
                  model={choice.model}
                  environmentId={host}
                  onChange={(h, m) => {
                    setPicked(true);
                    setChoice({ harness: h, model: m });
                    setSettings(mergeModelSettings(resolveModel(h, m, host), settings));
                  }}
                />
              </span>
            </FieldRow>
          )}
          {!reading && efforts.length > 0 && effort ? (
            <FieldRow label="Effort">
              <ChoiceToggle
                label="Effort"
                value={effort}
                options={efforts}
                onChange={(r) => {
                  setPicked(true);
                  setSettings({ ...settings, effort: r });
                }}
              />
            </FieldRow>
          ) : null}
          {!reading && contexts ? (
            <FieldRow label="Context">
              <ChoiceToggle
                label="Context"
                value={settings.context === "1m" ? "1m" : "200k"}
                options={contexts.map((o) => ({ value: o.value, label: o.label }))}
                onChange={(c) => {
                  setPicked(true);
                  setSettings({ ...settings, context: c });
                }}
              />
            </FieldRow>
          ) : null}
          {hosts.length > 1 ? (
            <FieldRow label="Host">
              <ChoiceToggle label="Host" value={host} options={hostOptions} onChange={changeHost} />
            </FieldRow>
          ) : null}
          <FieldRow label="After">
            <ChoiceSelect
              label="After"
              size="sm"
              value={after}
              className="max-w-60"
              options={[{ value: NO_AFTER, label: "Nothing, start now" }, ...siblings.map((s) => ({ value: s.id, label: s.title || "Untitled" }))]}
              onChange={setAfter}
            />
          </FieldRow>
        </div>
        <ErrorLine error={error} />
      </div>
      <DialogFooter onCancel={onClose} confirmLabel="Add" pending={pending} disabled={!canAdd} />
    </form>
  );
}
