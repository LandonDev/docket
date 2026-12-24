import { repoOfRow } from "../../../lib/projectLabel";
import { useState, type ReactNode } from "react";
import { TABLED_KINDS, addRecipe, ownTables, recipeFor, tableOf, withDefault, type BookPlace, type ReviewBook } from "@server/shared/reviewBook";
import { DialogFooter, ErrorLine } from "../../../chrome/ConfirmDialog";
import { Modal, ModalBody, useModalClose } from "../../../chrome/Modal";
import { ChoiceCombobox } from "../../../components/choice-combobox";
import { ChoiceSelect } from "../../../components/choice-select";
import { PageEmpty, PageRow, PageRowsSkeleton } from "../../../components/page";
import { Button } from "../../../components/ui/button";
import { settingEntry } from "../../../lib/settings/map";
import { useWorkspaceCatalog } from "../../../lib/tcserver/workspaces";
import { OpenCue, SettingRow, SettingSection } from "../parts/SettingRow";
import { ReadFailure } from "../parts/ReadFailure";
import { ValueWords } from "../parts/ValueWords";
import { useDraft } from "../parts/useDraft";
import { useHeldLook } from "../parts/useHeldLook";
import { useSaved, type Saved } from "../parts/useSaved";
import { NOT_YOUR_WINDOW, bookWords, useReviewBook } from "../../../lib/reviewBook";
import { useLinkMay } from "../../../lib/linkMay";
import { homeNote } from "../../../lib/settingsHome";
import { RecipeDialog, seatsLine } from "./RecipeDialog";

/** Each kind of work's row, in the order they are drawn. */
type Tabled = (typeof TABLED_KINDS)[number];
const WORK_ROW: Record<Tabled, string> = { screens: "reviews.work.screens", plumbing: "reviews.work.plumbing", security: "reviews.work.security", plan: "reviews.work.plan", docs: "reviews.work.docs" };
const WORK_LINE: Record<Tabled, string> = {
  screens: "A change to the app's windows or the phone",
  plumbing: "Any other change",
  security: "When a thread or master asks for one",
  plan: "A plan file",
  docs: "A change to docs alone",
};

/**
 * Settings → Reviews' kinds of review (docs/agents/settings.md "Reviews"; shared/reviewBook.ts): his kinds, Council
 * first, each opening its dialog; which kind each kind of work gets everywhere, saved as it changes; and the
 * workspaces and projects that give a kind of work another kind. One book, kept on the box: `blocked` holds every
 * control while the box is out of reach, and `readOnly` shows words to a key that may not write.
 */
export function ReviewKinds({ environmentId, blocked: pageBlocked, readOnly: pageReadOnly }: { environmentId: string; blocked: boolean; readOnly: boolean }): ReactNode {
  const { state, error, retry, save } = useReviewBook(environmentId);
  // The book's own home and its own verb: the box out of reach holds it; a key that may not write it reads words.
  const blocked = pageBlocked || homeNote(state?.home).blocked;
  const mayWrite = useLinkMay(environmentId, "reviewRecipes.set", { book: null });
  // A window whose press the host does not take (the box's own, a key that may not approve) opens it to read, and says so.
  const notHis = state?.mayChange === false;
  const readOnly = pageReadOnly || !mayWrite || notHis;
  const draft = useDraft(state?.book);
  const saved: Record<Tabled, Saved> = { screens: useSaved(), plumbing: useSaved(), security: useSaved(), plan: useSaved(), docs: useSaved() };
  const [open, setOpen] = useState<{ book: ReviewBook; id: string; fresh: boolean } | null>(null);
  const [places, setPlaces] = useState(false);
  const slow = useHeldLook(draft.busy);
  const held = blocked || slow;
  const book = draft.value;

  if (!book) {
    if (error) return <ReadFailure computer={environmentId} error={error} retry={retry} />;
    return (
      <>
        <SettingSection of="reviews.kinds">
          <PageRowsSkeleton rows={[{ description: true, control: "none" }, { description: true, control: "none" }]} />
        </SettingSection>
        <SettingSection of="reviews.work.screens">
          <PageRowsSkeleton rows={[{ description: true }, { description: true }, { description: true }, { description: true }, { description: true }, { description: true, control: "none" }]} />
        </SettingSection>
      </>
    );
  }
  const options = book.recipes.map((r) => ({ value: r.id, label: r.name }));
  const differ = ownTables(book);
  return (
    <>
      <SettingSection
        of="reviews.kinds"
        description={notHis ? "These change only from your own window." : undefined}
        action={
          readOnly ? undefined : (
            <Button type="button" variant="ghost" size="sm" disabled={blocked} onClick={() => {
              const made = addRecipe(book, "New kind");
              setOpen({ book: made.book, id: made.id, fresh: true });
            }}>
              New kind…
            </Button>
          )
        }
      >
        {book.recipes.map((recipe) => (
          <PageRow key={recipe.id} data-recipe={recipe.id} title={recipe.name} description={seatsLine(recipe)} openLabel={recipe.name} onOpen={() => setOpen({ book, id: recipe.id, fresh: false })}>
            <OpenCue />
          </PageRow>
        ))}
      </SettingSection>
      <SettingSection of="reviews.work.screens">
        {TABLED_KINDS.map((kind) => {
          const value = recipeFor(book, { kind }).recipe.id;
          return (
            <SettingRow key={kind} id={WORK_ROW[kind]} saved={saved[kind]} description={WORK_LINE[kind]}>
              {readOnly ? (
                <ValueWords>{options.find((o) => o.value === value)?.label ?? value}</ValueWords>
              ) : (
                <ChoiceSelect
                  label={settingEntry(WORK_ROW[kind]).title}
                  disabled={held}
                  value={value}
                  options={options}
                  onChange={(id) => !blocked && void draft.change(saved[kind], withDefault(book, { scope: "all" }, kind, id), save)}
                />
              )}
            </SettingRow>
          );
        })}
        <PlacesRow book={book} differ={differ.length} onOpen={() => setPlaces(true)} />
      </SettingSection>
      {open ? (
        <RecipeDialog
          book={open.book}
          recipeId={open.id}
          fresh={open.fresh}
          environmentId={environmentId}
          readOnly={readOnly || blocked}
          why={notHis ? NOT_YOUR_WINDOW : undefined}
          onSave={save}
          onClose={() => setOpen(null)}
        />
      ) : null}
      {places ? <PlacesDialog book={book} readOnly={readOnly || blocked} onSave={save} onClose={() => setPlaces(false)} /> : null}
    </>
  );
}

type Place = { place: Exclude<BookPlace, { scope: "all" }>; name: string; group: string; workspace?: string };

/** The places a kind of work can differ in: each code workspace and project his computers share (by linkId). */
function usePlaces(): Place[] {
  const { workspaces, projects } = useWorkspaceCatalog();
  const out: Place[] = [];
  const seen = new Set<string>();
  for (const w of workspaces) {
    if (!w.linkId || w.kind === "work" || seen.has(w.linkId)) continue;
    seen.add(w.linkId);
    out.push({ place: { scope: "workspace", linkId: w.linkId }, name: w.name, group: "Workspaces" });
  }
  for (const p of projects) {
    if (!p.linkId || seen.has(p.linkId) || repoOfRow(p, workspaces)) continue;
    const workspace = workspaces.find((w) => w.id === p.workspaceId && w.environmentId === p.environmentId);
    if (workspace?.kind === "work") continue;
    seen.add(p.linkId);
    out.push({ place: { scope: "project", linkId: p.linkId }, name: p.name, group: "Projects", workspace: workspace?.linkId ?? undefined });
  }
  return out;
}

const placeKey = (p: Place["place"]): string => `${p.scope}:${p.linkId}`;

/** "Workspaces and projects": which differ, by name; one he cannot see here is counted, never left out. */
function PlacesRow({ book, differ, onOpen }: { book: ReviewBook; differ: number; onOpen: () => void }) {
  const places = usePlaces();
  const names = ownTables(book).map((t) => places.find((p) => placeKey(p.place) === placeKey(t.place))?.name ?? null);
  const known = names.filter((n): n is string => n !== null);
  const unknown = names.length - known.length;
  const line = differ === 0 ? "The same everywhere" : `Different in ${[...known, ...(unknown ? [`${unknown} other${unknown === 1 ? "" : "s"}`] : [])].join(", ")}`;
  return <SettingRow id="reviews.places" description={line} onOpen={onOpen} openLabel={settingEntry("reviews.places").title} />;
}

const FOLLOW = "follow";

/**
 * One workspace's or project's kinds of review: each kind of work follows the place above it (the workspace, else
 * everywhere) or takes a kind of its own. A place is picked at the head; nothing saves until Save.
 */
function PlacesDialog({ book, readOnly, onSave, onClose }: { book: ReviewBook; readOnly: boolean; onSave: (book: ReviewBook) => Promise<void>; onClose: () => void }) {
  const places = usePlaces();
  const [pending, setPending] = useState(false);
  return (
    <Modal onClose={onClose} busy={pending} title={settingEntry("reviews.places").title} size="sm">
      {places.length ? <PlacesBody book={book} places={places} readOnly={readOnly} onSave={onSave} onClose={onClose} pending={pending} setPending={setPending} /> : <PlacesNone onClose={onClose} />}
    </Modal>
  );
}

function PlacesNone({ onClose }: { onClose: () => void }) {
  return (
    <>
      <ModalBody>
        <PageEmpty>No workspace or project is shared with the box yet.</PageEmpty>
      </ModalBody>
      <DialogFooter confirmLabel="Done" closeOnConfirm onConfirm={onClose} />
    </>
  );
}

function PlacesBody({ book, places, readOnly, onSave, onClose, pending, setPending }: { book: ReviewBook; places: Place[]; readOnly: boolean; onSave: (book: ReviewBook) => Promise<void>; onClose: () => void; pending: boolean; setPending: (on: boolean) => void }) {
  const close = useModalClose();
  const first = places.find((p) => ownTables(book).some((t) => placeKey(t.place) === placeKey(p.place))) ?? places[0]!;
  const [at, setAt] = useState(placeKey(first.place));
  const [draft, setDraft] = useState(book);
  const [error, setError] = useState<string | null>(null);
  const place = places.find((p) => placeKey(p.place) === at) ?? first;
  const own = tableOf(draft, place.place);
  const changed = JSON.stringify(draft) !== JSON.stringify(book);
  const recipes = draft.recipes.map((r) => ({ value: r.id, label: r.name }));
  // What a kind of work follows while this place sets none: its workspace's own kind for a project, else everywhere's.
  const follows = (kind: Tabled): string => {
    const { recipe, from } = recipeFor(withDefault(draft, place.place, kind, null), { kind, ...(place.place.scope === "project" ? { project: place.place.linkId, workspace: place.workspace } : { workspace: place.place.linkId }) });
    const whose = from === "workspace" ? (places.find((p) => p.place.scope === "workspace" && p.place.linkId === place.workspace)?.name ?? "its workspace") : "everywhere";
    return `Same as ${whose} (${recipe.name})`;
  };
  const save = async (): Promise<void> => {
    setPending(true);
    setError(null);
    try {
      await onSave(draft);
      setPending(false);
      if (close) close(onClose);
      else onClose();
    } catch (err) {
      setError(bookWords(err));
      setPending(false);
    }
  };
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (changed && !pending && !readOnly) void save();
      }}
    >
      <ModalBody className="gap-0">
        <PageRow title={place.place.scope === "project" ? "Project" : "Workspace"}>
          <ChoiceCombobox label="Place" value={at} options={places.map((p) => ({ value: placeKey(p.place), label: p.name, group: p.group }))} onChange={setAt} disabled={pending} />
        </PageRow>
        {TABLED_KINDS.map((kind) => (
          <PageRow key={kind} title={settingEntry(WORK_ROW[kind]).title}>
            {readOnly ? (
              <ValueWords>{own[kind] ? (recipes.find((r) => r.value === own[kind])?.label ?? own[kind]) : follows(kind)}</ValueWords>
            ) : <ChoiceSelect
              label={`${place.name}: ${settingEntry(WORK_ROW[kind]).title}`}
              disabled={readOnly || pending}
              value={own[kind] ?? FOLLOW}
              options={[{ value: FOLLOW, label: follows(kind) }, ...recipes]}
              onChange={(v) => setDraft(withDefault(draft, place.place, kind, v === FOLLOW ? null : v))}
            />}
          </PageRow>
        ))}
        <ErrorLine error={error} />
      </ModalBody>
      {readOnly ? <DialogFooter confirmLabel="Done" closeOnConfirm onConfirm={onClose} /> : <DialogFooter onCancel={onClose} confirmLabel="Save" pending={pending} disabled={!changed} />}
    </form>
  );
}
