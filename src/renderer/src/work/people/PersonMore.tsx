import { useState } from "react";
import { makeFunctionReference } from "convex/server";
import { MoreHorizontal } from "../../chrome/icons";
import { confirmAction, DialogFooter, ErrorLine } from "../../chrome/ConfirmDialog";
import { Modal, ModalBody } from "../../chrome/Modal";
import { RowsMenu, type MenuRow } from "../../chrome/menuRows";
import { ChoiceCombobox } from "../../components/choice-combobox";
import { Button } from "../../components/ui/button";
import { Field } from "../../chrome/DialogField";
import { loadToast } from "../../components/ui/toaster";
import { workErrorWords } from "../../lib/workErrorWords";
import type { LifeosSession } from "../shell/lifeos";
import type { DirectoryPerson } from "./model";

/**
 * A person's page's More (docs/agents/work-people.md "A person's page"): Merge into… folds them into another contact
 * of the job, and Remove… takes them out of People. Both are LifeOS's own (`people:merge`, `people:remove`), his
 * press on his session, and each toast has Undo (`people:unmerge`, `people:restore`). A contact a booking or a poll's
 * answer made is the one these are most often for; any contact has them.
 */

const ROWS: MenuRow[] = [
  { kind: "item", id: "merge", label: "Merge into…" },
  { kind: "item", id: "remove", label: "Remove…", danger: true },
];

/** What LifeOS hands back so Undo can put it back as it was: kept as it came. */
type Snapshot = Record<string, unknown>;

function write<T>(lifeos: LifeosSession, name: string, args: Record<string, unknown>): Promise<T> {
  if (!lifeos.client) return Promise.reject(new Error("LifeOS is not connected"));
  return lifeos.client.mutation(makeFunctionReference<"mutation">(name), args) as Promise<T>;
}

const wordsOf = (error: unknown, fallback: string): string => workErrorWords(error) || fallback;

export function PersonMore({ lifeos, person, people, onPlace }: { lifeos: LifeosSession; person: DirectoryPerson; people: readonly DirectoryPerson[]; onPlace: (person: string | null) => void }) {
  const [merging, setMerging] = useState(false);
  const remove = (): void => {
    let snapshot: Snapshot | null = null;
    void confirmAction({
      title: `Remove ${person.name}?`,
      body: "Their mail and tasks stay. Their addresses stop matching a contact.",
      action: "Remove",
      danger: true,
      run: async () => {
        snapshot = await write<Snapshot>(lifeos, "people:remove", { id: person._id });
      },
    }).then(async (done) => {
      if (!done || !snapshot) return;
      const kept = snapshot;
      onPlace(null);
      const toast = await loadToast();
      toast(`Removed ${person.name}`, {
        action: {
          label: "Undo",
          onClick: () =>
            void write<string>(lifeos, "people:restore", { snapshot: kept }).then(
              (id) => onPlace(id),
              (err: unknown) => toast.error(wordsOf(err, "Couldn't undo")),
            ),
        },
      });
    });
  };
  return (
    <>
      <RowsMenu
        label="Person"
        align="end"
        rows={ROWS}
        onPick={(id) => (id === "merge" ? setMerging(true) : remove())}
        tip={{ label: "More" }}
        trigger={
          <Button variant="ghost" size="icon-sm" aria-label="More">
            <MoreHorizontal />
          </Button>
        }
      />
      {merging ? <MergeDialog lifeos={lifeos} person={person} people={people} onPlace={onPlace} onClose={() => setMerging(false)} /> : null}
    </>
  );
}

/** Merge into…: the contact they fold into, from the job's People; their addresses, phones and tasks go with them. */
function MergeDialog({ lifeos, person, people, onPlace, onClose }: { lifeos: LifeosSession; person: DirectoryPerson; people: readonly DirectoryPerson[]; onPlace: (person: string | null) => void; onClose: () => void }) {
  const [into, setInto] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const others = people.filter((p) => p._id !== person._id).map((p) => ({ value: p._id, label: p.emails[0] ? `${p.name}, ${p.emails[0]}` : p.name }));
  const merge = (): void => {
    const target = people.find((p) => p._id === into);
    if (!target) return;
    setPending(true);
    setError(null);
    write<Snapshot>(lifeos, "people:merge", { into: target._id, from: person._id }).then(
      async (snapshot) => {
        setPending(false);
        onClose();
        onPlace(target._id);
        const toast = await loadToast();
        toast(`Merged ${person.name} into ${target.name}`, {
          action: {
            label: "Undo",
            onClick: () =>
              void write<string>(lifeos, "people:unmerge", { snapshot }).then(
                (id) => onPlace(id),
                (err: unknown) => toast.error(wordsOf(err, "Couldn't undo")),
              ),
          },
        });
      },
      (err: unknown) => {
        setPending(false);
        setError(wordsOf(err, "LifeOS did not merge them"));
      },
    );
  };
  return (
    <Modal onClose={onClose} title={`Merge ${person.name} into…`} size="sm" data-person-merge="">
      <ModalBody>
        <Field label="Into">
          {/* Before a pick the trigger says what it wants: a value no option has is shown as its own words. */}
          <ChoiceCombobox label="Into" className="w-full" value={into || "Pick a contact"} options={others} onChange={setInto} />
        </Field>
        <p className="text-xs text-muted-foreground">Their addresses, phones and tasks move to the contact you pick.</p>
        <ErrorLine error={error} />
      </ModalBody>
      <DialogFooter onCancel={onClose} confirmLabel="Merge" pending={pending} disabled={!into} onConfirm={merge} />
    </Modal>
  );
}
