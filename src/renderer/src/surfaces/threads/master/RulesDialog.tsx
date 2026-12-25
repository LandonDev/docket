import { dialogErrorWords } from "../../../lib/dialogErrorWords";
import { useId, useRef, useState, type RefObject } from "react";
import { DEFAULT_BATCH_RULES, type BatchStepSpec } from "@server/shared/contract-batch";
import { pickLabel, sameStanding, type EffectiveRules, type RolePick, type RuleRole } from "@server/shared/standingRules";
import { WORK_PROVIDERS } from "@server/shared/work/providers";
import { DialogFooter, ErrorLine } from "../../../chrome/ConfirmDialog";
import { Field, FieldRow } from "../../../chrome/DialogField";
import { HarnessIcon } from "../../../chrome/HarnessIcon";
import { ModelPicker } from "../../../chrome/ModelPicker";
import { Tip, TruncateTip } from "../../../components/tip";
import { X } from "../../../chrome/icons";
import { Modal, useModalClose } from "../../../chrome/Modal";
import { Region } from "../../../components/bones";
import { ChoiceToggle } from "../../../components/choice-toggle";
import { Button } from "../../../components/ui/button";
import { Input } from "../../../components/ui/input";
import { Item, ItemActions, ItemContent, ItemTitle } from "../../../components/ui/item";
import { Tabs, TabsIndicator, TabsList, TabsTrigger, TABS_PILL_TRIGGER } from "../../../components/ui/tabs";
import { Textarea } from "../../../components/ui/textarea";
import { cn } from "../../../lib/cn";
import type { HarnessId } from "../../../lib/session";
import type { SessionMeta } from "../../../lib/tcserver/types";
import { normalizeSteps, stepsValid, type ShellDraft } from "./rulesEdit";
import { pickOf, pickerOf } from "./recipePick";
import { StepList } from "./StepList";
import { ROLE_ROWS, formOf, linesProblem, roundChoices, rulesOfForm, scoreOf, type StandingForm } from "./standingEdit";
import { stepsOf } from "./steps";
import type { Rules } from "./useMasterModel";

/**
 * The batch's rules as a form, in two parts under one Save.
 *
 * Threads: the master's standing rules, which every thread of the batch
 * obeys (docs/agents/master-threads.md "Standing rules"): a model for each
 * role, how many review rounds and the scores a review passes at, the test
 * scope, whether threads may ask him, and his own lines. The form opens on
 * the rules the threads obey now; Save hands back those and the edited
 * ones, and the caller lays only the fields he changed on the master's own
 * rules (`ownAfterEdit`, through `session.setThreadRules`).
 *
 * When done: how branches land, the steps in order (each with its name,
 * its kind or command, and Up, Down and Remove; land is pinned first with
 * none of them), a picker to add a step (a built-in kind lands at once with
 * its name; a shell command asks for a name, the command and where it
 * runs), what happens then, and the summary line. Save is `batch.setRules`;
 * the board takes the change from the `batch` push.
 *
 * With both parts the two sit under a segmented control and share one
 * box, so the dialog keeps its height from one to the other, and each part
 * is written only when he changed it: the steps as they opened are never
 * sent again, since the host runs the batch's end again on every write. A
 * caller with the steps alone (a host from before the standing rules) gets
 * the second part as the whole dialog, which sends its list on every Save
 * as it always has; one with the standing rules alone (a host that does
 * not answer for the steps) the first.
 */

export type RulesTab = "threads" | "done";

export type StandingProps = {
  /** What stands above this master: the defaults, or its own master's rules. */
  inherited: EffectiveRules;
  /** What its threads obey now. */
  effective: EffectiveRules;
  /** The master's host and own model: the pickers' catalog, and a row's first value. */
  master: Pick<SessionMeta, "environmentId" | "provider" | "model" | "reasoning" | "context1m">;
  /** A job's master that runs in no repo: its threads run on Work's providers alone. */
  work?: boolean;
  /** How this master's run plan begins, by the host's own answer; null while it is read, absent where the host keeps no such rule. */
  plans?: "starts" | "asks" | null;
  /** The masters above are still asked for: `inherited` and `effective` are not whole yet, and the form waits for them. */
  reading?: boolean;
  /** The rules as edited, and as the form opened on them: the caller writes the fields that differ. */
  onSave: (edited: EffectiveRules, opened: EffectiveRules) => Promise<void>;
};

type RulesProps = {
  /** The batch's steps; absent with `standing` alone. Null while they are read (`loading`). */
  rules?: Rules | null;
  loading?: boolean;
  /** With the standing rules beside them, only the fields he changed (`batch.setRules` keeps the rest); alone, the whole list as before. */
  onSave?: (rules: Partial<Rules>) => Promise<void>;
  standing?: StandingProps;
  /** The part the dialog opens on, with both. */
  tab?: RulesTab;
  onClose: () => void;
};

export function RulesDialog(props: RulesProps) {
  const [pending, setPending] = useState(false);
  const tabs = useRef<HTMLDivElement>(null);
  const both = !!props.standing && (props.rules !== undefined || !!props.loading);
  return (
    <Modal
      onClose={props.onClose}
      busy={pending}
      title={props.standing ? "Batch rules" : "When the threads are done"}
      size="md"
      // With two parts focus opens on the part's own tab: the first field in the markup may sit in the hidden one.
      {...(both ? { initialFocus: () => tabs.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]') ?? true } : {})}
    >
      <RulesForm {...props} pending={pending} setPending={setPending} tabs={tabs} />
    </Modal>
  );
}

const draftOf = (rules: Rules): Rules => ({ ...rules, steps: normalizeSteps(stepsOf(rules)) });

function RulesForm({
  rules: given,
  loading,
  onClose,
  onSave,
  standing,
  tab: first,
  pending,
  setPending,
  tabs,
}: RulesProps & { pending: boolean; setPending: (pending: boolean) => void; tabs: RefObject<HTMLDivElement | null> }) {
  const hasSteps = given !== undefined || !!loading;
  const both = hasSteps && !!standing;
  const [tab, setTab] = useState<RulesTab>(both ? (first ?? "threads") : standing ? "threads" : "done");
  // Both parts are edited against what they opened on, never against the live values: a change the master
  // makes while the dialog is open is not his edit, and Save must not write over it.
  // The steps, once they are read: a dialog opened ahead of them takes them as they land.
  const [openedRules, setOpenedRules] = useState<Rules | null>(() => (given ? draftOf(given) : null));
  const [rules, setRules] = useState<Rules | null>(openedRules);
  if (!openedRules && given) {
    setOpenedRules(draftOf(given));
    setRules(draftOf(given));
  }
  // The standing rules too, where the host starts keeping them under an open dialog, or a master above is still read.
  const known = standing && !standing.reading ? standing.effective : null;
  const [opened, setOpened] = useState<EffectiveRules | null>(known);
  const [form, setForm] = useState<StandingForm | null>(() => (opened ? formOf(opened) : null));
  if (!opened && known) {
    setOpened(known);
    setForm(formOf(known));
  }
  const [error, setError] = useState<string | null>(null);
  const [shell, setShell] = useState<ShellDraft | null>(null);
  // What the last Save wrote of the standing rules, when the steps after it failed: the next Save writes what changed since.
  const [savedAs, setSavedAs] = useState<EffectiveRules | null>(null);
  const close = useModalClose();
  const ids = useId();
  const panels = useRef<HTMLDivElement>(null);

  const steps = rules ? stepsOf(rules) : [];
  // The run plan's row opened on what the host says of this master, which its rules alone do not (a helper started it).
  const base = opened && standing?.plans ? { ...opened, askPlan: standing.plans === "asks" } : opened;
  const edited = form && base ? rulesOfForm(form, base) : null;
  // The part that holds Save: where it is the one on screen the button rests, else a press goes to it.
  const fault: RulesTab | null = rules && !stepsValid(steps) ? "done" : form && edited === null ? "threads" : null;
  const waiting = tab === "done" ? hasSteps && !rules : !form;
  // A shell step still being typed holds Save too: it is not in the steps yet.
  const held = pending || waiting || shell !== null || (fault !== null && (!both || fault === tab));

  const save = async () => {
    if (held) return;
    if (fault) {
      // The part that holds Save comes into sight, and focus goes to what is wrong in it.
      setTab(fault);
      requestAnimationFrame(() => panels.current?.querySelector<HTMLElement>(`[data-rules-part="${fault}"] [aria-invalid="true"]`)?.focus());
      return;
    }
    setPending(true);
    setError(null);
    let threads = savedAs !== null;
    try {
      const before = savedAs ?? base;
      if (standing && before && edited && !sameStanding(before, edited)) {
        await standing.onSave(edited, before);
        threads = true;
        setSavedAs(edited);
      }
      if (rules && openedRules && onSave) {
        const whole: Rules = { ...rules, steps: steps.map((s) => ({ ...s, name: s.name.trim() })), summary: rules.summary?.trim() || undefined };
        // With both parts only the fields he changed go, and nothing when none did: every write runs the batch's end
        // again on the host, and a list the master rewrote under the open dialog is not his to send back. A field is
        // his edit when the draft differs from what it opened on, before the tidying above.
        const changed = (["land", "steps", "then", "summary"] as const).filter((key) => JSON.stringify(rules[key] ?? null) !== JSON.stringify(openedRules[key] ?? null));
        // A summary he emptied goes as "", which the host reads as none: a key left out would keep the old one.
        const patch = Object.fromEntries(changed.map((key) => [key, key === "summary" ? (whole.summary ?? "") : whole[key]])) as Partial<Rules>;
        // A Save that changed nothing sends nothing, on either form; an older host (no standing rules) takes the whole list.
        if (changed.length) await onSave(standing ? patch : whole);
      }
      if (close) close(onClose);
      else onClose();
    } catch (err) {
      // One Save, two writes: when the first landed, the line says which did not.
      setError(threads ? `The threads' rules were saved. The steps were not: ${dialogErrorWords(err)}` : dialogErrorWords(err));
      setPending(false);
    }
  };

  const threads = standing ? (
    <Region loading={!form} label="Loading the rules" bones={() => <ThreadsFields form={formOf(standing.effective)} setForm={NOOP} standing={standing} />}>
      {form ? <ThreadsFields form={form} setForm={setForm} standing={standing} /> : null}
    </Region>
  ) : null;
  const done = hasSteps ? (
    <Region loading={!rules} label="Loading the steps" bones={() => <StepsFields rules={draftOf(DEFAULT_BATCH_RULES)} setRules={NOOP} shell={null} setShell={NOOP} />}>
      {rules ? <StepsFields rules={rules} setRules={setRules} shell={shell} setShell={setShell} /> : null}
    </Region>
  ) : null;

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <div className="flex flex-col gap-4 px-5 py-4">
        {both ? (
          <>
            <Tabs value={tab} onValueChange={(next) => setTab(next as RulesTab)}>
              <TabsList ref={tabs} aria-label="Rules" className="relative">
                <TabsIndicator />
                <TabsTrigger value="threads" id={`${ids}-tab-threads`} aria-controls={`${ids}-threads`} className={cn("px-3", TABS_PILL_TRIGGER)}>
                  Threads
                </TabsTrigger>
                <TabsTrigger value="done" id={`${ids}-tab-done`} aria-controls={`${ids}-done`} className={cn("px-3", TABS_PILL_TRIGGER)}>
                  When done
                </TabsTrigger>
              </TabsList>
            </Tabs>
            {/* Both parts share one box and the hidden one holds its room, so the dialog keeps its height from one to the other. */}
            <div ref={panels} className="grid">
              <div role="tabpanel" id={`${ids}-threads`} aria-labelledby={`${ids}-tab-threads`} className={cn("col-start-1 row-start-1 min-w-0", tab !== "threads" && "invisible")} inert={tab !== "threads"} data-rules-part="threads">
                {threads}
              </div>
              <div role="tabpanel" id={`${ids}-done`} aria-labelledby={`${ids}-tab-done`} className={cn("col-start-1 row-start-1 min-w-0", tab !== "done" && "invisible")} inert={tab !== "done"} data-rules-part="done">
                {done}
              </div>
            </div>
          </>
        ) : (
          (threads ?? done)
        )}
        <ErrorLine error={error} />
      </div>
      <DialogFooter onCancel={onClose} confirmLabel="Save" pending={pending} disabled={held} />
    </form>
  );
}

const NOOP = () => {};

// ── Threads: the master's standing rules ──────────────────────────────

function ThreadsFields({ form, setForm, standing }: { form: StandingForm; setForm: (form: StandingForm) => void; standing: StandingProps }) {
  const set = <K extends keyof StandingForm>(key: K, value: StandingForm[K]) => setForm({ ...form, [key]: value });
  // The row a press just asked for: its picker opens at once, so the first value is his own pick.
  const [fresh, setFresh] = useState<RuleRole | null>(null);
  // The row a Clear just emptied: focus goes to its Set a model, where the button he pressed stood.
  const [cleared, setCleared] = useState<RuleRole | null>(null);
  const setRow = (role: RuleRole, pick: RolePick | undefined) => {
    const recipe = { ...form.recipe };
    if (pick) recipe[role] = pick;
    else delete recipe[role];
    setCleared(pick ? null : role);
    set("recipe", recipe);
  };
  const reviews = form.rounds > 0;
  const lines = linesProblem(form.lines);
  return (
    <div className="flex flex-col gap-4">
      <section aria-labelledby="rules-models" className="flex flex-col gap-1">
        <h3 id="rules-models" className="text-xs font-medium text-muted-foreground">
          Model for each role
        </h3>
        {/* A short table, as the steps are: a role, then its model at the row's end. */}
        <ul className="flex flex-col" aria-labelledby="rules-models">
          {ROLE_ROWS.map(({ role, label }) => (
            <Item key={role} size="xs" render={<li />} className="flex-nowrap px-0" data-rule-role={role}>
              <ItemContent className="min-w-0">
                <ItemTitle>{label}</ItemTitle>
              </ItemContent>
              <ItemActions className="shrink-0">
                <RolePicker
                  label={label}
                  pick={form.recipe[role]}
                  master={standing.master}
                  // A row the master above sets cannot be cleared from here: clearing one this master changed puts that one back.
                  above={standing.inherited.recipe[role]}
                  work={!!standing.work}
                  open={fresh === role}
                  focus={cleared === role}
                  onSet={() => {
                    setFresh(role);
                    setRow(role, seedPick(standing.master));
                  }}
                  onChange={(pick) => setRow(role, pick)}
                />
              </ItemActions>
            </Item>
          ))}
        </ul>
      </section>

      <div className="flex flex-col">
        <FieldRow label="Review rounds">
          <ChoiceToggle label="Review rounds" value={String(form.rounds)} options={roundChoices(form.rounds)} onChange={(v) => set("rounds", Number(v))} />
        </FieldRow>
        <FieldRow label="Pass scores">
          <span role="group" className="flex items-center gap-3">
            <Score name="Opus" value={form.opus} disabled={!reviews} onChange={(v) => set("opus", v)} />
            <Score name="Sol" value={form.sol} disabled={!reviews} onChange={(v) => set("sol", v)} />
          </span>
        </FieldRow>
        <FieldRow label="Tests">
          <ChoiceToggle
            label="Tests"
            value={form.tests}
            options={[
              { value: "touched", label: "Touched" },
              { value: "suite", label: "Whole suite" },
            ]}
            onChange={(v) => set("tests", v)}
          />
        </FieldRow>
        {standing.plans !== undefined ? (
          <FieldRow label="Run plan">
            <ChoiceToggle
              label="Run plan"
              value={form.askPlan === null ? (standing.plans ?? "") : form.askPlan ? "asks" : "starts"}
              disabled={standing.plans === null}
              options={[
                { value: "starts", label: "Starts by itself" },
                { value: "asks", label: "Asks you first" },
              ]}
              onChange={(v) => set("askPlan", v === "asks")}
            />
          </FieldRow>
        ) : null}
        <FieldRow label="Questions to you">
          <ChoiceToggle
            label="Questions to you"
            value={form.ask}
            options={[
              { value: "never", label: "Never" },
              { value: "interview", label: "Allowed" },
            ]}
            onChange={(v) => set("ask", v)}
          />
        </FieldRow>
      </div>

      <Field label="Standing lines" hint="One per line" error={lines ?? undefined}>
        <Textarea value={form.lines} onChange={(e) => set("lines", e.target.value)} placeholder="Skip Muse in council" className="max-h-40 min-h-16 resize-none" />
      </Field>
    </div>
  );
}

/** A pass score: the reviewer's name, then its number. */
function Score({ name, value, disabled, onChange }: { name: string; value: string; disabled: boolean; onChange: (value: string) => void }) {
  return (
    // At rest the field dims itself; its name dims with it, once.
    <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
      <span className={disabled ? "opacity-50" : undefined}>{name}</span>
      <Input
        inputMode="decimal"
        aria-label={`${name} pass score`}
        value={value}
        disabled={disabled}
        aria-invalid={!disabled && scoreOf(value) === null ? true : undefined}
        onChange={(e) => onChange(e.target.value)}
        className="h-8 w-12 px-0 text-center tabular-nums"
      />
    </label>
  );
}

/** A row's first value: the master's own model, effort and window, until he picks. */
function seedPick(master: StandingProps["master"]): RolePick {
  return { provider: master.provider, model: master.model, reasoning: master.reasoning, ...(master.context1m ? { context1m: true } : {}) };
}

/**
 * One recipe row's control: the model picker with the effort and the window
 * at its foot, and Clear beside it; a row with no model is one quiet button
 * that sets it and opens the picker.
 */
function RolePicker({
  label,
  pick,
  master,
  above,
  work,
  open,
  focus,
  onSet,
  onChange,
}: {
  label: string;
  pick: RolePick | undefined;
  master: StandingProps["master"];
  above: RolePick | undefined;
  work: boolean;
  open: boolean;
  focus: boolean;
  onSet: () => void;
  onChange: (pick: RolePick | undefined) => void;
}) {
  if (!pick) {
    // Its words end on the edge the rows' controls keep: -me-2 takes the button's own 8px back.
    return (
      <Button type="button" variant="ghost" size="sm" className="-me-2 font-normal text-muted-foreground" aria-label={`Set the ${label.toLowerCase()} model`} autoFocus={focus} onClick={onSet}>
        Set a model
      </Button>
    );
  }
  // A row that is the master above's own cannot be cleared from here: Clear shows on one this master changed.
  const same = !!above && (above.provider ?? "") === (pick.provider ?? "") && above.model === pick.model && (above.reasoning ?? "") === (pick.reasoning ?? "") && !!above.context1m === !!pick.context1m;
  const clear = same ? null : (
    <Tip label="Clear">
      <Button type="button" variant="ghost" size="icon-xs" aria-label={`Clear the ${label.toLowerCase()} model`} onClick={() => onChange(above)}>
        <X />
      </Button>
    </Tip>
  );
  const host = master.environmentId;
  const { harness, model, settings, listed } = pickerOf(pick, host, master.provider as HarnessId);
  // A model the master's host does not list (one only another host serves): its name as the row holds it, never the
  // nearest model the picker would fall back to. Clear, then set, to change it.
  if (!listed) {
    const named = pickLabel({ provider: pick.provider, model: pick.model });
    const rest = pickLabel(pick).slice(named.length).trim();
    return (
      <span role="group" aria-label={label} className={cn("flex min-h-7 min-w-0 items-center gap-1", clear ? "-me-1.5" : null)} data-role-model="named">
        {/* The picker's own words: the name in ink, the effort and the window muted after it. A long id is cut, never the Clear. */}
        {/* Its provider's mark stays with its name, as on the rows beside it (the picker's recipe: 14px, 6px before the name); none for a row that names no provider. */}
        {pick.provider ? <HarnessIcon harness={harness} className="me-0.5 size-3.5 shrink-0" /> : null}
        <TruncateTip text={named}>
          {/* The mark takes its 20px from the name's cap, so the group is no wider with it and Clear stays where it was. */}
          <span className={cn("truncate text-[13px] text-foreground", pick.provider ? "max-w-51" : "max-w-56")}>{named}</span>
        </TruncateTip>
        {rest ? <span className="shrink-0 text-[13px] text-muted-foreground">{rest}</span> : null}
        {clear}
      </span>
    );
  }
  return (
    // The last glyph sits on the rows' edge: the clear's cross 6px inside its button, the picker's chevron 8px inside its own.
    // The group names the role: the picker's own button says the model alone.
    <span role="group" aria-label={label} className={cn("flex items-center", same ? "-me-2" : "-me-1.5")} data-role-model>
      <ModelPicker
        harness={harness}
        model={model.id}
        environmentId={host}
        defaultOpen={open}
        {...(work ? { providers: WORK_PROVIDERS as readonly HarnessId[] } : {})}
        onChange={(h, id) => onChange(pickOf(h, id, settings, host))}
        settings={{ values: settings, onChange: (values) => onChange(pickOf(harness, model.id, values, host)) }}
      />
      {clear}
    </span>
  );
}

// ── When done: the batch's steps ──────────────────────────────────────

function StepsFields({
  rules,
  setRules,
  shell,
  setShell,
}: {
  rules: Rules;
  setRules: (rules: Rules) => void;
  shell: ShellDraft | null;
  setShell: (shell: ShellDraft | null) => void;
}) {
  const steps = stepsOf(rules);
  const set = <K extends keyof Rules>(key: K, value: Rules[K]) => setRules({ ...rules, [key]: value });
  const setSteps = (next: BatchStepSpec[]) => set("steps", next);
  const merges = steps.some((s) => s.kind === "land");

  return (
    <div className="flex flex-col gap-4">
      {merges ? (
        <FieldRow label="Branches land" className="-my-2">
          <ChoiceToggle
            label="Branches land"
            value={rules.land}
            options={[
              { value: "as-they-finish", label: "As they finish" },
              { value: "all-at-once", label: "All at once" },
            ]}
            onChange={(v) => set("land", v)}
          />
        </FieldRow>
      ) : null}

      <StepList steps={steps} setSteps={setSteps} shell={shell} setShell={setShell} />

      <FieldRow label="Then" className="-my-2">
        <ChoiceToggle
          label="Then"
          value={rules.then}
          options={[
            { value: "notify", label: "Notify you" },
            { value: "archive-children", label: "Archive the threads" },
          ]}
          onChange={(v) => set("then", v)}
        />
      </FieldRow>
      <Field label="Summary">
        <Input value={rules.summary ?? ""} onChange={(e) => set("summary", e.target.value)} placeholder="One line on what this batch is for" />
      </Field>
    </div>
  );
}

