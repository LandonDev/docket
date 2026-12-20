import { useEffect, useRef, useState, type ReactNode, type Ref } from "react";
import { addSeat, bookProblem, moveSeat, onSeats, removeRecipe, seatKey, withRecipe, withSeat, withoutSeat, type ReviewBook, type SavedRecipe } from "@server/shared/reviewBook";
import { DialogFooter, ErrorLine } from "../../../chrome/ConfirmDialog";
import { ConfirmDialog } from "../../../chrome/ConfirmDialog";
import { GripVertical, Plus, X } from "../../../chrome/icons";
import { Modal, ModalBody, useModalClose } from "../../../chrome/Modal";
import { ChoiceSelect } from "../../../components/choice-select";
import { ChoiceToggle } from "../../../components/choice-toggle";
import { PageRow, PageSection } from "../../../components/page";
import { SettingSwitch } from "../../../components/setting-switch";
import { Button } from "../../../components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "../../../components/ui/dropdown-menu";
import { Input } from "../../../components/ui/input";
import { reveal, yields } from "../../../components/ui/reveal";
import { useSortable } from "../../../hooks/useSortable";
import { cn } from "../../../lib/cn";
import { altOnly, bareKey } from "../../../lib/keys";
import { bookWords, limitedUntil, seatLine, seatName } from "../../../lib/reviewBook";
import { useComputerName } from "../../../lib/settings/computerName";
import { reviewEfforts } from "../../../lib/reviewScope";
import { resolveModel } from "../../../lib/models";
import { effortLadder } from "../../../lib/tcserver/defaults";
import { effortAllowed } from "@server/shared/reviewRecipe";
import { seatLabel } from "@server/shared/reviewRecipe";
import { reviewerModelOptions } from "../../../lib/reviewScope";
import { HARNESS_LABEL, type HarnessId } from "../../../lib/session";
import { EFFORT_LABELS, type Reasoning } from "../../../lib/tcserver/defaults";
import { useRulesScope } from "../../../lib/tcserver/rules";
import { useAccounts } from "../../../stores/accounts";
import { ValueWords } from "../parts/ValueWords";

/** The apps a reviewer can sit in: the four of today's council. */
const REVIEWER_APPS: HarnessId[] = ["claude", "codex", "muse", "antigravity"];

const SCORES = Array.from({ length: 10 }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }));
const PASS_RULE = [
  { value: "ran", label: "Any that ran pass" },
  { value: "all", label: "All pass" },
] as const;
const SILENT = [{ value: "never", label: "Never" }, ...[10, 20, 30, 60].map((n) => ({ value: String(n), label: `${n} min` }))];
const ROUNDS = [{ value: "none", label: "No limit" }, ...[2, 3, 5, 10, 20].map((n) => ({ value: String(n), label: `${n} rounds` }))];

type Props = {
  /** The book as saved, with this kind in it (a new kind is in it, unsaved, until Save). */
  book: ReviewBook;
  recipeId: string;
  /** A kind made by New kind…: Cancel drops it, and it has no Remove. */
  fresh?: boolean;
  environmentId: string;
  /** A key that may read the book but not change it: the kind as it stands, as words, and Done. */
  readOnly?: boolean;
  /** Why it reads only, said once under the title. */
  why?: string;
  onSave: (book: ReviewBook) => Promise<void>;
  onClose: () => void;
};

/**
 * One kind of review (docs/agents/settings.md "Reviews"): its reviewers in order, each with the score it must reach
 * and a switch that takes it out, then when the kind passes and when it stops. A reviewer is dragged, or moved by ⌥↑
 * and ⌥↓ with the keyboard kept on it. Nothing saves until Save, and a refusal stays in the dialog.
 */
export function RecipeDialog(props: Props): ReactNode {
  const [pending, setPending] = useState(false);
  const recipe = props.book.recipes.find((r) => r.id === props.recipeId);
  if (!recipe) return null;
  return (
    <Modal onClose={props.onClose} busy={pending} title={props.fresh ? "New kind of review" : recipe.name} description={props.readOnly ? props.why : undefined} size="md">
      <Body {...props} start={recipe} pending={pending} setPending={setPending} />
    </Modal>
  );
}

function Body({ book, start, fresh, environmentId, readOnly, onSave, onClose, pending, setPending }: Props & { start: SavedRecipe; pending: boolean; setPending: (on: boolean) => void }) {
  const close = useModalClose();
  const [draft, setDraft] = useState(start);
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  const next = withRecipe(book, { ...draft, name: draft.name.trim() });
  const problem = draft.name.trim() ? bookProblem(next) : "A kind of review needs a name";
  const changed = fresh || JSON.stringify(draft) !== JSON.stringify(start);
  const { snapshot } = useAccounts(environmentId);
  const { scope } = useRulesScope(environmentId, null);
  const computer = useComputerName(environmentId);
  const now = Date.now();
  // What a move by key or a Remove did, said once to a screen reader.
  const [said, setSaid] = useState("");

  const finish = (): void => {
    setPending(false);
    if (close) close(onClose);
    else onClose();
  };
  const write = async (book: ReviewBook): Promise<void> => {
    setPending(true);
    setError(null);
    try {
      await onSave(book);
      finish();
    } catch (err) {
      setError(bookWords(err));
      setPending(false);
    }
  };

  const seats = draft.seats.map((seat, i) => ({ seat, key: seatKey(seat), i }));
  const order = seats.map((s) => s.key);
  const sortable = useSortable(order, (keys) => setDraft((d) => ({ ...d, seats: keys.map((k) => d.seats.find((s) => seatKey(s) === k)!) })), "y");
  const rows = useRef(new Map<string, HTMLElement>());
  const [focusOn, setFocusOn] = useState<string | null>(null);
  useEffect(() => {
    if (focusOn === null) return;
    rows.current.get(focusOn)?.focus();
    setFocusOn(null);
  }, [focusOn, draft]);
  const held = readOnly || pending;
  const addRef = useRef<HTMLButtonElement>(null);
  // A new kind's name is there to be typed over.
  const nameRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (fresh) nameRef.current?.select();
  }, [fresh]);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!readOnly && changed && !problem && !pending) void write(next);
      }}
    >
      <ModalBody className="gap-6">
        <PageSection>
          <PageRow title="Name">
            {readOnly ? <ValueWords>{draft.name}</ValueWords> : <Input ref={nameRef} aria-label="Name" value={draft.name} disabled={held} maxLength={40} autoFocus={fresh} onChange={(e) => setDraft({ ...draft, name: e.target.value })} className="w-48" />}
          </PageRow>
        </PageSection>
        <PageSection title="Reviewers">
          {/* The scores' column is named once, over its own edge; the switch and Remove keep their places beside it. */}
          {seats.length ? (
            <div aria-hidden className="-mx-2 -mt-1 flex items-center gap-3 px-2 text-xs text-muted-foreground">
              <span className="w-4 shrink-0" />
              <span className="flex-1" />
              <span className="w-28 shrink-0">Effort</span>
              {draft.scored ? <span className="w-16 shrink-0">Passes at</span> : null}
              <span className="w-8 shrink-0" />
              {readOnly ? null : <span className="size-6 shrink-0" />}
            </div>
          ) : null}
          <ol aria-label="Reviewers" className="-mx-2 flex flex-col">
            {seats.map(({ seat, key, i }) => {
              const name = seatName(seat, environmentId);
              const line = seat.off ? null : seatLine(seat, { environmentId, rules: scope?.rules, limit: limitedUntil(seat, snapshot, now), where: computer, now });
              const efforts = effortsFor(seat, environmentId);
              const dropping = sortable.toIndex === i && sortable.fromIndex !== null && sortable.toIndex !== sortable.fromIndex;
              return (
                <li
                  key={key}
                  ref={(el) => {
                    sortable.setItemRef(key, el);
                    if (el) rows.current.set(key, el);
                    else rows.current.delete(key);
                  }}
                  data-seat={key}
                  tabIndex={0}
                  aria-label={`${i + 1}. ${name}${seat.off ? ", off" : ""}`}
                  aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
                  onPointerDown={(e) => {
                    // A control in the row keeps its own press, and so does a menu it opened: a portal's press bubbles here
                    // through React but is not inside the row. The row drags from anywhere else.
                    const target = e.target as HTMLElement;
                    if (held || !e.currentTarget.contains(target) || target.closest("button,input,[role=combobox],[role=switch]")) return;
                    sortable.onItemPointerDown(key, e);
                  }}
                  onKeyDown={(e) => {
                    if (e.target !== e.currentTarget || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
                    const to = i + (e.key === "ArrowUp" ? -1 : 1);
                    if (altOnly(e)) {
                      e.preventDefault();
                      if (held || to < 0 || to >= seats.length) return;
                      setDraft(moveSeat(draft, i, to));
                      setFocusOn(key);
                      setSaid(`${name}, ${to + 1} of ${seats.length}`);
                    } else if (bareKey(e)) {
                      e.preventDefault();
                      rows.current.get(order[to] ?? "")?.focus();
                    }
                  }}
                  className={cn(
                    "group/row relative flex min-h-12 touch-none items-center gap-3 rounded-md px-2 py-1.5 select-none",
                    !held && "cursor-grab active:cursor-grabbing",
                    sortable.draggingId === key && "z-10 bg-muted",
                  )}
                >
                  {dropping ? <span aria-hidden className={cn("pointer-events-none absolute inset-x-2 z-20 h-0.5 rounded-full bg-accent", sortable.toIndex! < sortable.fromIndex! ? "-top-px" : "-bottom-px")} /> : null}
                  <span aria-hidden className="relative flex w-4 shrink-0 items-center justify-center">
                    <span className={cn("text-xs text-muted-foreground tabular-nums", yields("row"))}>{i + 1}</span>
                    <GripVertical className={cn("absolute size-3.5 text-muted-foreground", reveal("row", { row: true }))} />
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className={cn("truncate text-sm", seat.off && "text-muted-foreground")}>{name}</span>
                    {line ? <span className="text-xs text-pretty text-muted-foreground">{line}</span> : null}
                  </span>
                  {readOnly ? (
                    <span className="w-28 shrink-0 text-sm">{EFFORT_LABELS[seat.effort as Reasoning] ?? seat.effort}</span>
                  ) : (
                    <ChoiceSelect
                      label={`${name} effort`}
                      size="sm"
                      disabled={held}
                      value={seat.effort}
                      options={efforts.map((e) => ({ value: e, label: EFFORT_LABELS[e] ?? e }))}
                      onChange={(v) => setDraft(withSeat(draft, i, { effort: v as Reasoning }))}
                      className="w-28"
                    />
                  )}
                  {draft.scored && readOnly ? <span className="w-16 shrink-0 text-sm tabular-nums">{seat.passAt ?? "Any"}</span> : null}
                  {draft.scored && !readOnly ? (
                    <ChoiceSelect
                      label={`${name} passes at`}
                      size="sm"
                      disabled={held}
                      value={String(seat.passAt ?? 8)}
                      options={SCORES}
                      onChange={(v) => setDraft(withSeat(draft, i, { passAt: Number(v) }))}
                      className="w-16"
                    />
                  ) : null}
                  {readOnly ? (
                    <span className="w-8 shrink-0 text-xs text-muted-foreground">{seat.off ? "Off" : ""}</span>
                  ) : (
                    <SettingSwitch label={`${name} reviews`} disabled={held} on={!seat.off} onChange={(on) => setDraft(withSeat(draft, i, { off: !on }))} />
                  )}
                  {readOnly ? null : (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      aria-label={`Remove ${name}`}
                      disabled={held}
                      onClick={() => {
                        // The keyboard stays in the list: on the row that takes this one's place, else the one above, else Add.
                        const stay = order[i + 1] ?? order[i - 1] ?? null;
                        setDraft(withoutSeat(draft, i));
                        setSaid(`${name} removed`);
                        if (stay) setFocusOn(stay);
                        else requestAnimationFrame(() => addRef.current?.focus());
                      }}
                    >
                      <X />
                    </Button>
                  )}
                </li>
              );
            })}
          </ol>
          <p aria-live="polite" className="sr-only">
            {said}
          </p>
          {readOnly ? null : <AddReviewer ref={addRef} recipe={draft} environmentId={environmentId} disabled={held} onAdd={(provider, model) => setDraft(addSeat(draft, { provider, model }))} />}
        </PageSection>
        <PageSection title="Rules">
          <PageRow title="It passes when">
            {readOnly ? (
              <ValueWords>{draft.all ? "All pass" : "Any that ran pass"}</ValueWords>
            ) : (
              <ChoiceToggle label="It passes when" disabled={held} value={draft.all ? "all" : "ran"} options={PASS_RULE} onChange={(v) => setDraft({ ...draft, all: v === "all" })} />
            )}
          </PageRow>
          <PageRow title="Skip a silent reviewer after">
            {readOnly ? <ValueWords>{draft.seatMinutes === null ? "Never" : `${draft.seatMinutes} min`}</ValueWords> : <ChoiceSelect
              label="Skip a silent reviewer after"
              disabled={held}
              value={draft.seatMinutes === null ? "never" : String(draft.seatMinutes)}
              options={draft.seatMinutes === null || SILENT.some((o) => o.value === String(draft.seatMinutes)) ? SILENT : [...SILENT, { value: String(draft.seatMinutes), label: `${draft.seatMinutes} min` }]}
              onChange={(v) => setDraft({ ...draft, seatMinutes: v === "never" ? null : Number(v) })}
            />}
          </PageRow>
          <PageRow title="Stop after" description="Then it asks you to waive it or keep going">
            {readOnly ? <ValueWords>{draft.rounds === null ? "No limit" : `${draft.rounds} rounds`}</ValueWords> : <ChoiceSelect
              label="Stop after"
              disabled={held}
              value={draft.rounds === null ? "none" : String(draft.rounds)}
              options={draft.rounds === null || ROUNDS.some((r) => r.value === String(draft.rounds)) ? ROUNDS : [...ROUNDS, { value: String(draft.rounds), label: `${draft.rounds} rounds` }]}
              onChange={(v) => setDraft({ ...draft, rounds: v === "none" ? null : Number(v) })}
            />}
          </PageRow>
        </PageSection>
        <ErrorLine error={error ?? (changed && !readOnly ? problem : null)} />
      </ModalBody>
      {readOnly ? (
        <DialogFooter confirmLabel="Done" closeOnConfirm onConfirm={onClose} />
      ) : (
        <DialogFooter
          onCancel={onClose}
          confirmLabel="Save"
          pending={pending}
          disabled={!changed || problem !== null}
          start={
            !fresh && book.recipes.length > 1 ? (
              <Button type="button" variant="ghost" disabled={pending} onClick={() => setRemoving(true)}>
                Remove kind…
              </Button>
            ) : undefined
          }
        />
      )}
      {removing ? (
        <ConfirmDialog
          title={`Remove ${start.name}?`}
          body="A kind of work that uses it takes the kind above it again."
          confirmLabel="Remove"
          danger
          onCancel={() => setRemoving(false)}
          onConfirm={() => onSave(removeRecipe(book, start.id))}
          onDone={() => {
            setRemoving(false);
            finish();
          }}
        />
      ) : null}
    </form>
  );
}

/** "Add a reviewer": the approved models of the four reviewer apps not in the kind yet, by app. */
function AddReviewer({ ref, recipe, environmentId, disabled, onAdd }: { ref?: Ref<HTMLButtonElement>; recipe: SavedRecipe; environmentId: string; disabled: boolean; onAdd: (provider: HarnessId, model: string) => void }) {
  const { scope } = useRulesScope(environmentId, null);
  const seated = new Set(recipe.seats.map(seatKey));
  const apps = REVIEWER_APPS.map((provider) => ({ provider, models: reviewerModelOptions(provider, environmentId, scope?.rules).filter((o) => !seated.has(`${provider}:${o.value}`)) })).filter((a) => a.models.length);
  if (!apps.length) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button ref={ref} type="button" variant="ghost" size="sm" disabled={disabled} className="mt-1 -ms-2 self-start" />}>
        <Plus />
        Add a reviewer
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        {apps.map(({ provider, models }, n) => (
          <DropdownMenuGroup key={provider}>
            {n > 0 ? <DropdownMenuSeparator /> : null}
            <DropdownMenuLabel>{HARNESS_LABEL[provider]}</DropdownMenuLabel>
            {models.map((m) => (
              <DropdownMenuItem key={m.value} onClick={() => onAdd(provider, m.value)}>
                {m.label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The efforts a reviewer may read at: its model's steps from High up, else High, Extra high and Max. */
function effortsFor(seat: SavedRecipe["seats"][number], environmentId: string): Reasoning[] {
  const model = resolveModel(seat.provider as HarnessId, seat.model, environmentId);
  const steps = model.harness === seat.provider ? reviewEfforts(effortLadder(model)).filter((e) => effortAllowed(e)) : [];
  const list: Reasoning[] = steps.length ? steps : ["high", "xhigh", "max"];
  return list.includes(seat.effort as Reasoning) ? list : [...list, seat.effort as Reasoning];
}

/** A kind's reviewers in one line, for its row: "Opus 9, Astra 8"; a reviewer that is off is left out. */
export function seatsLine(recipe: SavedRecipe): string {
  const on = onSeats(recipe).map((s) => `${seatLabel(s.model)}${recipe.scored && s.passAt !== null ? ` ${s.passAt}` : ""}`);
  return [on.join(", "), recipe.all ? "all pass" : null].filter(Boolean).join("; ");
}
