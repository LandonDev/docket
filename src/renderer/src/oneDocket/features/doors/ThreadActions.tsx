import type { ReactElement } from "react";
import { RowsContextMenu, tidy, type MenuRow } from "../../../chrome/menuRows";
import { useThreadMenu } from "../../../chrome/useThreadMenu";
import { registry } from "../../../lib/connection";
import { sessionStore } from "../../../lib/tcserver/store";
import type { RailActions } from "../../ports";

// Moving to another computer belongs to the shared thread, never to navigation.
export function navigationRows(rows: MenuRow[]) {
  return tidy(rows.filter(row => !("id" in row) ||
    (row.id !== "open-on" && row.id !== "moving" && !row.id.startsWith("move:"))));
}

function reachable(id: string | null): id is string {
  const env = id && (sessionStore.environmentOf(id) ?? sessionStore.metaOf(id)?.environmentId);
  return !!env && registry.holds(env);
}

export function ThreadActions({ rail, children }: { rail?: RailActions; children: ReactElement }) {
  return rail ? <Actions rail={rail}>{children}</Actions> : children;
}

function Actions({ rail, children }: { rail: RailActions; children: ReactElement }) {
  const menu = useThreadMenu({
    onDelete: id => rail.onDeleteSession?.(id, { confirmed: true }),
  });
  return (
    <>
      <RowsContextMenu
        label="Thread actions"
        lazyMount
        rowsFor={id => reachable(id) ? navigationRows(menu.rowsFor(id)) : null}
        onOpenChange={(open, id) => {
          if (!open || reachable(id)) menu.onOpenChange(id, open);
        }}
        onPick={(pick, id) => {
          if (reachable(id)) menu.onPick(id, pick);
        }}
      >
        {children}
      </RowsContextMenu>
      {menu.dialogs}
    </>
  );
}
