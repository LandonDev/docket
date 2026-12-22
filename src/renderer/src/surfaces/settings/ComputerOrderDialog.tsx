import { useEffect, useRef, useState, type ReactNode } from "react";
import type { OrderComputer } from "@shared/hostOrder";
import { GripVertical } from "../../chrome/icons";
import { DialogFooter, ErrorLine, errorText } from "../../chrome/ConfirmDialog";
import { Modal, ModalBody, useModalClose } from "../../chrome/Modal";
import { reveal, yields } from "../../components/ui/reveal";
import { useSortable } from "../../hooks/useSortable";
import { cn } from "../../lib/cn";
import { altOnly, bareKey } from "../../lib/keys";
import { moveItem } from "../../lib/reorder";
import { useComputerNames } from "../../lib/settings/computerName";

type Props = {
  /** In his order (`inOrder`): the placed first, then the rest. */
  computers: readonly OrderComputer[];
  onClose: () => void;
  /** Writes the order; the dialog closes once it resolves, and a refusal stays in it. */
  onSave: (order: string[]) => Promise<void>;
};

/**
 * New threads → Order of computers (docs/agents/settings.md): his own computers in the order a thread meant for a Mac
 * takes them, the first online first (`defaultMac`, shared/hostOrder.ts). A row is dragged, or moved by ⌥↑ and ⌥↓
 * with the keyboard kept on it; ↑ and ↓ move between rows. One away keeps its place, its name dimmed.
 */
export function ComputerOrderDialog(props: Props): ReactNode {
  const [pending, setPending] = useState(false);
  return (
    <Modal onClose={props.onClose} busy={pending} title="Order of computers" description="A batch's builds go to the first with room, a Mac thread to the first Mac online." size="sm">
      <Body {...props} pending={pending} setPending={setPending} />
    </Modal>
  );
}

function Body({ computers, onClose, onSave, pending, setPending }: Props & { pending: boolean; setPending: (on: boolean) => void }) {
  const close = useModalClose();
  const nameOf = useComputerNames();
  const [order, setOrder] = useState(() => computers.map((c) => c.id));
  const [error, setError] = useState<string | null>(null);
  const rows = useRef(new Map<string, HTMLElement>());
  // The row moved by key keeps the keyboard once the list draws in its new order.
  const [focusOn, setFocusOn] = useState<string | null>(null);
  useEffect(() => {
    if (focusOn === null) return;
    rows.current.get(focusOn)?.focus();
    setFocusOn(null);
  }, [focusOn, order]);
  const sortable = useSortable(order, setOrder, "y");
  const byId = new Map(computers.map((c) => [c.id, c]));
  const changed = order.join("\u0000") !== computers.map((c) => c.id).join("\u0000");

  const save = async (): Promise<void> => {
    setPending(true);
    setError(null);
    try {
      await onSave(order);
      setPending(false);
      if (close) close(onClose);
      else onClose();
    } catch (err) {
      setError(errorText(err));
      setPending(false);
    }
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (changed && !pending) void save();
      }}
    >
      <ModalBody>
        <ol aria-label="Order of computers" className="-mx-2 flex flex-col">
          {order.map((id, i) => {
            const computer = byId.get(id)!;
            const name = nameOf(id, computer.name).name;
            const dropping = sortable.toIndex === i && sortable.fromIndex !== null && sortable.toIndex !== sortable.fromIndex;
            return (
              <li
                key={id}
                ref={(el) => {
                  sortable.setItemRef(id, el);
                  if (el) rows.current.set(id, el);
                  else rows.current.delete(id);
                }}
                data-computer={id}
                tabIndex={0}
                aria-label={`${i + 1}. ${name}${computer.online ? "" : ", offline"}`}
                aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
                onPointerDown={(e) => !pending && sortable.onItemPointerDown(id, e)}
                onKeyDown={(e) => {
                  if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
                  const to = i + (e.key === "ArrowUp" ? -1 : 1);
                  if (altOnly(e)) {
                    e.preventDefault();
                    if (pending || to < 0 || to >= order.length) return;
                    setOrder(moveItem(order, i, to));
                    setFocusOn(id);
                  } else if (bareKey(e)) {
                    e.preventDefault();
                    rows.current.get(order[to] ?? "")?.focus();
                  }
                }}
                className={cn(
                  "group/row relative flex h-9 cursor-grab touch-none items-center gap-2 rounded-md px-2 select-none active:cursor-grabbing",
                  sortable.draggingId === id && "z-10 bg-muted",
                )}
              >
                {dropping ? <span aria-hidden className={cn("pointer-events-none absolute inset-x-2 z-20 h-0.5 rounded-full bg-accent", sortable.toIndex! < sortable.fromIndex! ? "-top-px" : "-bottom-px")} /> : null}
                <span aria-hidden className="relative flex w-4 shrink-0 items-center justify-center">
                  <span className={cn("text-xs text-muted-foreground tabular-nums", yields("row"))}>{i + 1}</span>
                  <GripVertical className={cn("absolute size-3.5 text-muted-foreground", reveal("row", { row: true }))} />
                </span>
                <span className={cn("min-w-0 flex-1 truncate text-sm", !computer.online && "text-muted-foreground")}>{name}</span>
                {computer.online ? null : <span className="shrink-0 text-xs text-muted-foreground">Offline</span>}
              </li>
            );
          })}
        </ol>
        <ErrorLine error={error} />
      </ModalBody>
      <DialogFooter onCancel={onClose} confirmLabel="Save" pending={pending} disabled={!changed} />
    </form>
  );
}
