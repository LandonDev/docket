import type { ReactElement } from "react";
import { RowsContextMenu, tidy, type MenuRow } from "../../../chrome/menuRows";
import { useThreadMenu } from "../../../chrome/useThreadMenu";
import { registry } from "../../../lib/connection";
import { sessionStore } from "../../../lib/tcserver/store";
import type { RailActions } from "../../ports";
import type { NeedTarget } from "../activity/activity";
import { CLEAR_ROW, clearNeeds, clearRow } from "../clearNeed";

// Moving to another computer belongs to the shared thread, never to navigation.
export function navigationRows(rows: MenuRow[]) {
  return tidy(rows.filter(row => !("id" in row) ||
    (row.id !== "open-on" && row.id !== "moving" && !row.id.startsWith("move:"))));
}

function reachable(id: string | null): id is string {
  const env = id && (sessionStore.environmentOf(id) ?? sessionStore.metaOf(id)?.environmentId);
  return !!env && registry.holds(env);
}

/** A thread's menu with Clear first, on its own above the thread's verbs, when its row has a need he may put away. */
export const withClear = (rows: MenuRow[], targets?: readonly NeedTarget[] | null): MenuRow[] =>
  targets ? [clearRow(targets), { kind: "sep" }, ...rows] : rows;

/** The needs a row's amber mark stands for that he may put away, by thread id: the list tells its menu. */
type Clear = (id: string) => readonly NeedTarget[] | null | undefined;

export function ThreadActions({ rail, clear, children }: { rail?: RailActions; clear?: Clear; children: ReactElement }) {
  return rail ? <Actions rail={rail} clear={clear}>{children}</Actions> : children;
}

function Actions({ rail, clear, children }: { rail: RailActions; clear?: Clear; children: ReactElement }) {
  const menu = useThreadMenu({
    onDelete: id => rail.onDeleteSession?.(id, { confirmed: true }),
  });
  return (
    <>
      <RowsContextMenu
        label="Thread actions"
        lazyMount
        rowsFor={id => {
          if (!reachable(id)) return null;
          return navigationRows(withClear(menu.rowsFor(id), clear?.(id)));
        }}
        onOpenChange={(open, id) => {
          if (!open || reachable(id)) menu.onOpenChange(id, open);
        }}
        onPick={(pick, id) => {
          if (!reachable(id)) return;
          const targets = pick === CLEAR_ROW ? clear?.(id) : null;
          if (targets) clearNeeds(targets);
          else if (pick !== CLEAR_ROW) menu.onPick(id, pick);
        }}
      >
        {children}
      </RowsContextMenu>
      {menu.dialogs}
    </>
  );
}
