import { useState } from "react";
import type { GateQuestion } from "@shared/work/meet";
import { DialogFooter } from "../../chrome/ConfirmDialog";
import { Field, FieldRow } from "../../chrome/DialogField";
import { Modal, ModalBody, useModalClose } from "../../chrome/Modal";
import { Pencil, Plus, X } from "../../chrome/icons";
import { ChoiceSelect } from "../../components/choice-select";
import { ChoiceToggle } from "../../components/choice-toggle";
import { Tip } from "../../components/tip";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Switch } from "../../components/ui/switch";
import { KIND_WORDS, QuestionDialog } from "./GateBuilder";
import { fitWhere, type Where } from "./model";
import { LENGTH_MINUTES, lengthId, minutesWords, type LengthForm } from "./pageModel";

/**
 * One length of a booking page (docs/agents/work-meet.md "The page maker"): how long, where it meets (the same
 * choices as a poll's), and the questions asked of this length alone, after the page's own. An in-person length
 * leaves time to drive by default.
 */

export function LengthDialog({ length, taken, video, onSave, onClose }: { length: LengthForm | null; taken: readonly string[]; video: readonly string[]; onSave: (length: LengthForm) => void; onClose: () => void }) {
  return (
    <Modal onClose={onClose} title={length ? "Edit length" : "Add a length"} size="sm" data-meet-length="">
      <Body length={length} taken={taken} video={video} onSave={onSave} onClose={onClose} />
    </Modal>
  );
}

function Body({ length, taken, video, onSave, onClose }: { length: LengthForm | null; taken: readonly string[]; video: readonly string[]; onSave: (length: LengthForm) => void; onClose: () => void }) {
  const close = useModalClose();
  const [minutes, setMinutes] = useState(length?.minutes ?? 30);
  // A length's link the calendar cannot make is offered as the one it can (`fitWhere`): no choice it lacks is shown.
  const [where, setWhere] = useState<Where>(fitWhere(length?.where ?? "meet", video));
  const [placeText, setPlaceText] = useState(length?.placeText ?? "");
  const [calls, setCalls] = useState<"me" | "them">(length?.calls ?? "me");
  const [drive, setDrive] = useState(length?.drive ?? true);
  const [questions, setQuestions] = useState<GateQuestion[]>(length?.questions ?? []);
  const [editing, setEditing] = useState<GateQuestion | "new" | null>(null);
  const [tried, setTried] = useState(false);
  const minutesList = LENGTH_MINUTES.includes(minutes) ? LENGTH_MINUTES : [...LENGTH_MINUTES, minutes].sort((a, b) => a - b);
  const places: { value: Where; label: string }[] = [
    ...(video.includes("meet") ? [{ value: "meet" as const, label: "Google Meet" }] : []),
    ...(video.includes("teams") ? [{ value: "teams" as const, label: "Teams meeting" }] : []),
    { value: "place", label: "In person" },
    { value: "phone", label: "Phone call" },
    { value: "later", label: "I will say later" },
  ];
  const placeError = tried && where === "place" && !placeText.trim() ? "Say where" : undefined;
  const submit = (): void => {
    setTried(true);
    if (where === "place" && !placeText.trim()) return;
    const others = taken.filter((id) => id !== length?.id);
    const id = length && length.minutes === minutes ? length.id : lengthId(minutes, others);
    onSave({ id, minutes, where, placeText, calls, drive, questions });
    if (close) close(onClose);
    else onClose();
  };
  return (
    <>
    <form
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <ModalBody>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Length">
            <ChoiceSelect label="Length" className="w-full" value={String(minutes)} options={minutesList.map((m) => ({ value: String(m), label: minutesWords(m) }))} onChange={(m) => setMinutes(Number(m))} />
          </Field>
          <Field label="Where">
            <ChoiceSelect label="Where" className="w-full" value={where} options={places} onChange={setWhere} />
          </Field>
        </div>
        {where === "place" ? (
          <>
            <Field label="Place" error={placeError}>
              <Input value={placeText} maxLength={300} placeholder="A room or an address" onChange={(e) => setPlaceText(e.target.value)} />
            </Field>
            <FieldRow label="Leave time to drive" description="Before and after, from where you will be">
              <Switch checked={drive} onCheckedChange={setDrive} />
            </FieldRow>
          </>
        ) : where === "phone" ? (
          <FieldRow label="Who calls">
            <ChoiceToggle
              label="Who calls"
              value={calls}
              options={[
                { value: "me", label: "I call them" },
                { value: "them", label: "They call me" },
              ]}
              onChange={setCalls}
            />
          </FieldRow>
        ) : null}
        <section aria-labelledby="length-questions" className="flex flex-col gap-2">
          <h3 id="length-questions" className="text-xs font-medium text-muted-foreground">
            Asked for this length
          </h3>
          {questions.length ? (
            <div className="divide-y divide-border rounded-lg border border-border">
              {questions.map((q) => (
                <div key={q.id} className="flex min-h-9 min-w-0 items-center gap-2 py-1 ps-3 pe-1.5 text-[13px]">
                  <span className="min-w-0 flex-1 truncate text-foreground">{q.label}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">{KIND_WORDS[q.type]}</span>
                  <Tip label="Edit">
                    <Button type="button" variant="ghost" size="icon-xs" aria-label={`Edit ${q.label}`} onClick={() => setEditing(q)}>
                      <Pencil />
                    </Button>
                  </Tip>
                  <Tip label="Remove">
                    <Button type="button" variant="ghost" size="icon-xs" aria-label={`Remove ${q.label}`} className="text-muted-foreground hover:text-destructive" onClick={() => setQuestions(questions.filter((x) => x.id !== q.id))}>
                      <X />
                    </Button>
                  </Tip>
                </div>
              ))}
            </div>
          ) : null}
          <div>
            <Button type="button" variant="ghost" size="sm" className="-ms-2.5" onClick={() => setEditing("new")}>
              <Plus />
              Add question
            </Button>
          </div>
        </section>
      </ModalBody>
      <DialogFooter onCancel={onClose} confirmLabel={length ? "Save" : "Add"} />
    </form>
      {editing ? (
        <QuestionDialog
          question={editing === "new" ? null : editing}
          onSave={(q) =>
            setQuestions(editing === "new" ? [...questions, { ...q, id: `q${Math.random().toString(36).slice(2, 8)}` }] : questions.map((x) => (x.id === editing.id ? { ...q, id: x.id } : x)))
          }
          onClose={() => setEditing(null)}
        />
      ) : null}
    </>
  );
}
