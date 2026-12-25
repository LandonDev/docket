import { useState } from "react";
import type { LineReach, PlaybookLine } from "@shared/playbook/page";
import { STANDING_LINE_CHARS } from "@shared/standingRules";
import { DialogFooter, ErrorLine } from "../../../chrome/ConfirmDialog";
import { Field, FieldRow } from "../../../chrome/DialogField";
import { Modal, ModalBody, useModalClose } from "../../../chrome/Modal";
import { ChoiceSelect } from "../../../components/choice-select";
import { ChoiceToggle } from "../../../components/choice-toggle";
import { Button } from "../../../components/ui/button";
import { Textarea } from "../../../components/ui/textarea";
import { dayShort } from "../../../lib/duration";
import { modOrCtrl } from "../../../lib/keys";
import { refusalWords } from "../../../lib/settingsHome";
import { useSessionMetaValue, useWanted } from "../../../lib/tcserver/store";
import { lineRefusal, type Level, type LineEdit, type Pages } from "./ways";

/** A line open in its dialog, or (with no line) a new one for a part. */
export type Editing = { level: string; line?: PlaybookLine };

/** The most parts a row of toggles holds before the choice becomes a select: a job with several repos has more. */
const TOGGLE_MOST = 3;

const REACH: { value: LineReach; label: string }[] = [
  { value: "batch", label: "Masters and threads" },
  { value: "master", label: "Masters" },
];

/**
 * A line's dialog, the one place a line is written: its words (500 characters), where it is read and by whom. Saved,
 * it closes; refused by the computer (the box out of reach, a second copy), it stays and says why. The footer names
 * when the line was kept and opens the message it came from.
 */
export function LineDialog(props: {
  levels: Level[];
  pages: Pages;
  editing: Editing;
  save: (edit: LineEdit, was?: { line: PlaybookLine; level: string }) => Promise<void>;
  onClose: () => void;
  onOpenMessage: (from: NonNullable<PlaybookLine["from"]>, level: Level) => void;
}) {
  const given = props.editing.line ?? null;
  return (
    <Modal title={given ? "Edit line" : "New line"} size="sm" onClose={props.onClose}>
      <LineForm {...props} />
    </Modal>
  );
}

function LineForm({ levels, pages, editing, save, onClose, onOpenMessage }: Parameters<typeof LineDialog>[0]) {
  const close = useModalClose();
  const was = editing.line ? { line: editing.line, level: editing.level } : undefined;
  const [text, setText] = useState(was?.line.text ?? "");
  const [level, setLevel] = useState(editing.level);
  const [reach, setReach] = useState<LineReach>(was?.line.reach ?? "batch");
  const [tried, setTried] = useState(false);
  const [pending, setPending] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const from = was?.line.from;
  useWanted([from?.sessionId]);
  const thread = useSessionMetaValue(from?.sessionId, (meta) => meta.title);

  const refusal = lineRefusal(pages[level], text, was && was.level === level ? was.line.id : undefined);
  const places = levels.map((one) => ({ value: one.id, label: one.title }));
  const submit = async (): Promise<void> => {
    setTried(true);
    if (refusal || pending) return;
    setPending(true);
    setRefused(null);
    // A promise, not try/catch: the React Compiler refuses a component whose try holds `?.` or `||`.
    const words = await save({ text, reach, level }, was).then(
      () => null,
      (err: unknown) => refusalWords(err) || "This did not save.",
    );
    if (words === null) {
      close?.(onClose);
      return;
    }
    setRefused(words);
    setPending(false);
  };
  return (
    <>
      <ModalBody>
        <Field label="Line" error={tried ? refusal : undefined} aside={<span className="text-xs text-muted-foreground tabular-nums">{text.length}/{STANDING_LINE_CHARS}</span>}>
          <Textarea
            value={text}
            maxLength={STANDING_LINE_CHARS}
            rows={3}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && modOrCtrl(event) && !event.nativeEvent.isComposing) void submit();
            }}
          />
        </Field>
        <div className="flex flex-col">
          {places.length > 1 ? (
            <FieldRow label="Read in">
              {places.length <= TOGGLE_MOST ? (
                <ChoiceToggle label="Read in" value={level} onChange={setLevel} options={places} />
              ) : (
                <ChoiceSelect label="Read in" value={level} onChange={setLevel} options={places} size="sm" />
              )}
            </FieldRow>
          ) : null}
          <FieldRow label="Read by">
            <ChoiceToggle label="Read by" value={reach} onChange={setReach} options={REACH} />
          </FieldRow>
        </div>
        <ErrorLine error={refused} />
      </ModalBody>
      <DialogFooter
        start={
          from && thread ? (
            <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => close?.(() => onOpenMessage(from, levels.find((one) => one.id === editing.level) ?? levels[0]))}>
              Open its message
            </Button>
          ) : undefined
        }
        note={was && !(from && thread) ? `Kept ${dayShort(was.line.addedAt)}` : undefined}
        onCancel={() => close?.(onClose)}
        confirmLabel={was ? "Save" : "Add"}
        pending={pending}
        disabled={!text.trim() || (tried && !!refusal)}
        onConfirm={() => void submit()}
      />
    </>
  );
}
