import { useLayoutEffect, useRef, useState } from "react";
import { VIEW_NAME_MAX, useMailKit, type MailAccount, type MailView, type ViewActions } from "work-kit/mail";
import { DialogFooter, ErrorLine } from "../../chrome/ConfirmDialog";
import { CheckRow, Field } from "../../chrome/DialogField";
import { ChevronDown, ChevronUp } from "../../chrome/icons";
import { Modal, ModalBody, useModalClose } from "../../chrome/Modal";
import { PageEmpty, PageRow } from "../../components/page";
import { Tip } from "../../components/tip";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { SettingSection } from "../../surfaces/settings/parts/SettingRow";
import { lifeosWords } from "./MailHostSettings";

/**
 * Settings → Mail's Views (docs/agents/work-mail.md "Settings"): a view is a name over some of his mailboxes, kept in
 * LifeOS, which LifeOS's mail shows beside All mail. Each opens in its dialog; where there is more than one, each moves
 * up and down the list, and the keys' focus moves with it.
 */

/** A view's row line: its mailboxes, in the accounts' order. */
export function viewLine(view: Pick<MailView, "accountIds">, accounts: readonly Pick<MailAccount, "id" | "label">[]): string {
  return (
    accounts
      .filter((a) => view.accountIds.includes(a.id))
      .map((a) => a.label)
      .join(", ") || "No mailboxes"
  );
}

/** The ids with the one at `at` swapped with its neighbour, or null at an end of the list. */
export function movedIds(ids: readonly string[], at: number, way: "up" | "down"): string[] | null {
  const to = way === "up" ? at - 1 : at + 1;
  const [id, other] = [ids[at], ids[to]];
  if (id === undefined || other === undefined) return null;
  const next = [...ids];
  next[at] = other;
  next[to] = id;
  return next;
}

export function ViewsSection({ views, accounts, actions }: { views: MailView[]; accounts: MailAccount[]; actions: ViewActions }) {
  const { toast } = useMailKit();
  const [open, setOpen] = useState<string | "new" | null>(null);
  const list = useRef<HTMLDivElement>(null);
  // The row a move sent, and which way: once the list redraws, the focus follows it (or its other arrow at an end).
  const moved = useRef<{ id: string; way: "up" | "down" } | null>(null);
  const order = views.map((v) => v.id).join(" ");
  useLayoutEffect(() => {
    const was = moved.current;
    if (!was || !list.current) return;
    const row = list.current.querySelector(`[data-view="${CSS.escape(was.id)}"]`);
    const arrow = row?.querySelector<HTMLButtonElement>(`[data-move="${was.way}"]:not(:disabled)`) ?? row?.querySelector<HTMLButtonElement>("[data-move]:not(:disabled)");
    if (arrow) {
      moved.current = null;
      arrow.focus();
    }
  }, [order]);
  const move = (at: number, way: "up" | "down") => {
    const ids = movedIds(views.map((v) => v.id), at, way);
    const id = views[at]?.id;
    if (!ids || !id) return;
    moved.current = { id, way };
    actions.reorder(ids).catch((err: unknown) => {
      moved.current = null;
      toast({ message: lifeosWords(err, "LifeOS did not move the view."), state: "error" });
    });
  };
  const opened = views.find((v) => v.id === open);
  return (
    <SettingSection
      of="mail.views"
      action={
        <Button variant="ghost" size="sm" disabled={!accounts.length} onClick={() => setOpen("new")}>
          New view…
        </Button>
      }
    >
      <div ref={list} className="contents">
        {views.length ? (
          views.map((v, i) => (
            <PageRow key={v.id} data-view={v.id} title={v.name} description={viewLine(v, accounts)} onOpen={() => setOpen(v.id)} openLabel={`View ${v.name}`}>
              {views.length > 1
                ? (["up", "down"] as const).map((way) => (
                    <Tip key={way} label={way === "up" ? "Move up" : "Move down"}>
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        data-move={way}
                        aria-label={`Move ${v.name} ${way}`}
                        disabled={way === "up" ? i === 0 : i === views.length - 1}
                        onClick={() => move(i, way)}
                      >
                        {way === "up" ? <ChevronUp /> : <ChevronDown />}
                      </Button>
                    </Tip>
                  ))
                : null}
            </PageRow>
          ))
        ) : (
          <PageEmpty>No views yet</PageEmpty>
        )}
      </div>
      {open === "new" || opened ? <ViewDialog view={opened ?? null} accounts={accounts} actions={actions} onClose={() => setOpen(null)} /> : null}
    </SettingSection>
  );
}

/** A view's name and its mailboxes; Delete takes it away at once (the mail in it stays where it is). */
function ViewDialog({ view, accounts, actions, onClose }: { view: MailView | null; accounts: MailAccount[]; actions: ViewActions; onClose: () => void }) {
  const [pending, setPending] = useState(false);
  return (
    <Modal onClose={onClose} title={view ? view.name : "New view"} size="sm" busy={pending}>
      <ViewForm view={view} accounts={accounts} actions={actions} onClose={onClose} pending={pending} setPending={setPending} />
    </Modal>
  );
}

function ViewForm({
  view,
  accounts,
  actions,
  onClose,
  pending,
  setPending,
}: {
  view: MailView | null;
  accounts: MailAccount[];
  actions: ViewActions;
  onClose: () => void;
  pending: boolean;
  setPending: (pending: boolean) => void;
}) {
  const close = useModalClose();
  const [name, setName] = useState(view?.name ?? "");
  const [picked, setPicked] = useState<readonly string[]>(view?.accountIds ?? []);
  const [error, setError] = useState<string | null>(null);
  // In the accounts' own order, and never a mailbox that is gone.
  const accountIds = accounts.filter((a) => picked.includes(a.id)).map((a) => a.id);
  const ready = Boolean(name.trim()) && accountIds.length > 0;
  const run = async (write: () => Promise<unknown>, fallback: string): Promise<void> => {
    setPending(true);
    setError(null);
    try {
      await write();
      if (close) close(onClose);
      else onClose();
    } catch (err) {
      setError(lifeosWords(err, fallback));
    }
    setPending(false);
  };
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (ready && !pending) void run(() => actions.save({ id: view?.id, name: name.trim(), accountIds }), "LifeOS did not save the view.");
      }}
    >
      <ModalBody>
        <Field label="Name">
          <Input value={name} maxLength={VIEW_NAME_MAX} disabled={pending} onChange={(event) => setName(event.target.value)} />
        </Field>
        <fieldset className="flex min-w-0 flex-col">
          <legend className="mb-1 text-xs font-medium text-muted-foreground">Mailboxes</legend>
          <div className="flex max-h-64 flex-col overflow-y-auto overflow-x-hidden">
            {accounts.map((a) => (
              <CheckRow
                key={a.id}
                label={a.label.trim() || a.address}
                checked={picked.includes(a.id)}
                disabled={pending}
                onCheckedChange={(on) => setPicked((list) => (on ? [...list, a.id] : list.filter((id) => id !== a.id)))}
              />
            ))}
          </div>
        </fieldset>
        <ErrorLine error={error} />
      </ModalBody>
      <DialogFooter
        start={
          view ? (
            <Button type="button" variant="ghost" className="text-muted-foreground hover:text-destructive" disabled={pending} onClick={() => void run(() => actions.remove(view.id), "LifeOS did not delete the view.")}>
              Delete
            </Button>
          ) : undefined
        }
        onCancel={() => (close ? close(onClose) : onClose())}
        confirmLabel="Save"
        pending={pending}
        disabled={!ready}
      />
    </form>
  );
}
