import { useState, type ReactNode } from "react";
import { GATE_QUESTIONS_AT_MOST, KIND_WORDS, type Gate, type GateEmail, type GateQuestion, type GateQuestionKind } from "@shared/work/meet";
import { cn } from "../../lib/cn";
import { DialogFooter } from "../../chrome/ConfirmDialog";
import { Field, FieldRow } from "../../chrome/DialogField";
import { Modal, ModalBody, useModalClose } from "../../chrome/Modal";
import { Pencil, Plus, X } from "../../chrome/icons";
import { ChoiceSelect } from "../../components/choice-select";
import { Tip } from "../../components/tip";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Switch } from "../../components/ui/switch";
import { Textarea } from "../../components/ui/textarea";
import { optionLines } from "../forms/AddQuestion";
import { domainsOf } from "./model";

/**
 * What a visitor fills in before they see or paint anything (docs/agents/work-meet.md "The gate"): their name
 * always, their address as he rules (required, optional, off; held to his domains; confirmed by a code), then
 * his own questions, at most twelve, written in the forms pillar's Add question dialog with a phone number among
 * the kinds. Nothing here is saved by itself: the maker saves the poll.
 */

export { KIND_WORDS };
const KINDS = (Object.keys(KIND_WORDS) as GateQuestionKind[]).map((value) => ({ value, label: KIND_WORDS[value] }));
const MAPS: { value: "none" | "organisation" | "role"; label: string }[] = [
  { value: "none", label: "Nothing" },
  { value: "organisation", label: "Organization" },
  { value: "role", label: "Role" },
];
const MAPS_WORDS: Record<string, string> = { phone: "fills their phone", organisation: "fills their organization", role: "fills their role" };
const EMAIL: { value: GateEmail; label: string }[] = [
  { value: "required", label: "Required" },
  { value: "optional", label: "Optional" },
  { value: "off", label: "Not asked" },
];

/** A question's id: short, url-safe and never the form's own `name` or `email`. */
const questionId = (taken: readonly GateQuestion[]): string => {
  for (;;) {
    const id = `q${Math.random().toString(36).slice(2, 8)}`;
    if (!taken.some((q) => q.id === id)) return id;
  }
};

/** A row of the gate's list: what is asked, then how, then its presses. */
/**
 * One row of the gate's box. A fixed row (Name, Email) is one line, its fact at the end, inset 12px each side (a row
 * with a control at its end keeps 6px there, the control's own padding the rest). A question (`stacked`) is never cut:
 * its words wrap whole, its kind on a 12px muted line under them, Edit and Remove at the end.
 */
function Row({ label, detail, stacked = false, children }: { label: string; detail?: string | undefined; stacked?: boolean; children?: ReactNode }) {
  if (stacked)
    return (
      <div data-gate-row className="flex min-h-9 min-w-0 items-start gap-2 py-1.5 ps-3 pe-1.5 text-[13px] leading-5">
        <span className="flex min-w-0 flex-1 flex-col py-0.5">
          <span className="break-words text-foreground">{label}</span>
          {detail ? <span className="text-xs text-pretty text-muted-foreground">{detail}</span> : null}
        </span>
        {children}
      </div>
    );
  return (
    <div data-gate-row className={cn("flex min-h-9 min-w-0 items-center gap-2 py-1 ps-3 text-[13px] leading-5", children ? "pe-1.5" : "pe-3")}>
      <span className="min-w-0 flex-1 truncate text-foreground">{label}</span>
      {detail ? <span className="shrink-0 text-xs text-muted-foreground">{detail}</span> : null}
      {children}
    </div>
  );
}

export function GateBuilder({
  gate,
  onChange,
  confirm,
  onConfirm,
  domainError,
  emailError,
  readOnly,
}: {
  gate: Gate;
  onChange: (gate: Gate) => void;
  /** whether the address is confirmed by a code */
  confirm: boolean;
  onConfirm: (on: boolean) => void;
  domainError?: string;
  /** what is wrong with asking no address (the people asked are known by it) */
  emailError?: string;
  /** an open poll's gate: shown, not changed (its answers were given against it) */
  readOnly?: boolean;
}) {
  const [editing, setEditing] = useState<GateQuestion | "new" | null>(null);
  const [domains, setDomains] = useState(gate.domains.join(", "));
  const full = gate.questions.length >= GATE_QUESTIONS_AT_MOST;
  const put = (q: GateQuestion): void => {
    const at = gate.questions.findIndex((x) => x.id === q.id);
    onChange({ ...gate, questions: at < 0 ? [...gate.questions, q] : gate.questions.map((x, i) => (i === at ? q : x)) });
  };
  const askedFor = gate.email !== "off";
  return (
    <div data-gate className="flex flex-col gap-4">
      <div className="divide-y divide-border rounded-lg border border-border">
        <Row label="Name" detail="Always" />
        <Row label="Email" detail={readOnly ? EMAIL.find((e) => e.value === gate.email)?.label : undefined}>
          {readOnly ? null : <ChoiceSelect label="Email" size="sm" value={gate.email} options={EMAIL} onChange={(email) => onChange({ ...gate, email })} aria-invalid={emailError ? true : undefined} aria-describedby={emailError ? "gate-email-error" : undefined} />}
        </Row>
        {gate.questions.map((q) => (
          <Row key={q.id} stacked label={q.label} detail={`${KIND_WORDS[q.type]}${q.required ? ", required" : ""}${q.maps ? `, ${MAPS_WORDS[q.maps]}` : ""}`}>
            {readOnly ? null : (
              <span className="flex shrink-0 items-center">
                <Tip label="Edit">
                  <Button variant="ghost" size="icon-xs" aria-label={`Edit ${q.label}`} onClick={() => setEditing(q)}>
                    <Pencil />
                  </Button>
                </Tip>
                <Tip label="Remove">
                  <Button variant="ghost" size="icon-xs" aria-label={`Remove ${q.label}`} className="text-muted-foreground hover:text-destructive" onClick={() => onChange({ ...gate, questions: gate.questions.filter((x) => x.id !== q.id) })}>
                    <X />
                  </Button>
                </Tip>
              </span>
            )}
          </Row>
        ))}
      </div>
      {emailError ? (
        <p id="gate-email-error" className="-mt-2 text-xs text-destructive">
          {emailError}
        </p>
      ) : null}
      {askedFor && !readOnly ? (
        <>
          <Field label="Only addresses at" error={domainError}>
            <Input
              value={domains}
              placeholder="Any address"
              spellCheck={false}
              autoComplete="off"
              onChange={(e) => {
                setDomains(e.target.value);
                onChange({ ...gate, domains: domainsOf(e.target.value) });
              }}
              onBlur={() => setDomains(gate.domains.join(", "))}
            />
          </Field>
          <FieldRow label="Confirm the address with a code">
            <Switch checked={confirm} onCheckedChange={onConfirm} />
          </FieldRow>
        </>
      ) : null}
      {askedFor && readOnly ? (
        <p className="text-xs text-balance text-muted-foreground">
          {gate.domains.length ? `Only addresses at ${gate.domains.join(", ")}, ${confirm ? "confirmed by a code" : "not confirmed"}` : confirm ? "Confirmed by a code" : "Not confirmed"}
        </p>
      ) : null}
      {readOnly ? null : full ? (
        <p data-gate-full className="text-xs text-muted-foreground">
          {GATE_QUESTIONS_AT_MOST} questions is the most a poll asks
        </p>
      ) : (
        <div>
          <Button variant="ghost" size="sm" className="-ms-2.5" onClick={() => setEditing("new")}>
            <Plus />
            Add question
          </Button>
        </div>
      )}
      {editing ? (
        <QuestionDialog
          question={editing === "new" ? null : editing}
          onSave={(q) => put(editing === "new" ? { ...q, id: questionId(gate.questions) } : { ...q, id: editing.id })}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </div>
  );
}

/**
 * One question, written in full before it joins the gate (the forms pillar's Add question, with a phone number among
 * the kinds): its words, its kind, its choices one to a line, and whether it must be answered.
 */
export function QuestionDialog({ question, onSave, onClose }: { question: GateQuestion | null; onSave: (q: Omit<GateQuestion, "id">) => void; onClose: () => void }) {
  return (
    <Modal onClose={onClose} title={question ? "Edit question" : "Add question"} size="sm">
      <QuestionBody question={question} onSave={onSave} onClose={onClose} />
    </Modal>
  );
}

function QuestionBody({ question, onSave, onClose }: { question: GateQuestion | null; onSave: (q: Omit<GateQuestion, "id">) => void; onClose: () => void }) {
  const close = useModalClose();
  const [label, setLabel] = useState(question?.label ?? "");
  const [type, setType] = useState<GateQuestionKind>(question?.type ?? "short");
  const [options, setOptions] = useState((question?.options ?? []).join("\n"));
  const [required, setRequired] = useState(question?.required ?? false);
  // What the answer fills on the contact a confirmed address makes or matches; a phone number fills their phone.
  const [maps, setMaps] = useState<"none" | "phone" | "organisation" | "role">(question?.maps ?? "none");
  const [tried, setTried] = useState(false);
  const listed = type === "choice" || type === "dropdown";
  const choices = [...new Set(optionLines(options))];
  const labelError = tried && !label.trim() ? "Write the question" : undefined;
  const optionsError = tried && listed && choices.length < 2 ? "Give at least two choices" : undefined;
  const submit = (): void => {
    setTried(true);
    if (!label.trim() || (listed && choices.length < 2)) return;
    const fills = type === "phone" ? "phone" : maps === "phone" ? "none" : maps;
    onSave({ label: label.trim(), type, required, ...(listed ? { options: choices } : {}), ...(fills !== "none" ? { maps: fills } : {}) });
    if (close) close(onClose);
    else onClose();
  };
  return (
    <form
      onSubmit={(e) => {
        // Its own submit alone: a form it opens over (a length's) hears nothing of it.
        e.preventDefault();
        e.stopPropagation();
        submit();
      }}
    >
      <ModalBody>
        <Field label="Question" error={labelError}>
          <Input value={label} maxLength={300} onChange={(e) => setLabel(e.target.value)} />
        </Field>
        <FieldRow label="Kind">
          <ChoiceSelect label="Kind" value={type} options={KINDS} onChange={setType} />
        </FieldRow>
        {listed ? (
          <Field label="Choices" hint={optionsError ? undefined : "One per line"} error={optionsError}>
            <Textarea rows={3} value={options} onChange={(e) => setOptions(e.target.value)} />
          </Field>
        ) : null}
        {type === "phone" ? null : (
          <FieldRow label="Save answer to contact" description={<span className="block text-balance">When the address is confirmed</span>}>
            <ChoiceSelect label="Save answer to contact" value={maps === "phone" ? "none" : maps} options={MAPS} onChange={setMaps} />
          </FieldRow>
        )}
        <FieldRow label="Required">
          <Switch checked={required} onCheckedChange={setRequired} />
        </FieldRow>
      </ModalBody>
      <DialogFooter onCancel={onClose} confirmLabel={question ? "Save" : "Add"} />
    </form>
  );
}
