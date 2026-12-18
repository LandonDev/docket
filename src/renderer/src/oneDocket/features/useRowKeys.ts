import { useLayoutEffect, type KeyboardEvent, type RefObject } from "react";
import { bareKey } from "../../lib/keys";

// A list may reorder, fold or gain children without a keyboard event.
// Keep its current stop if it survived, otherwise start at the selected row.
export function useRowKeys(container: RefObject<HTMLElement | null>, selector: string, groups?: string) {
  function buttons(group: Element) {
    return Array.from(group.querySelectorAll<HTMLButtonElement>(selector));
  }
  function settle(group: Element) {
    const rows = buttons(group);
    const stop =
      rows.find((row) => row === document.activeElement) ??
      rows.find((row) => row.dataset.stop) ??
      rows.find((row) => row.getAttribute("aria-current") === "true") ??
      rows[0];
    for (const row of rows) {
      const active = row === stop;
      if (row.tabIndex !== (active ? 0 : -1)) row.tabIndex = active ? 0 : -1;
      if (active) row.dataset.stop = "true";
      else delete row.dataset.stop;
    }
  }
  useLayoutEffect(() => {
    const el = container.current;
    if (!el) return;
    if (groups) el.querySelectorAll(groups).forEach(settle);
    else settle(el);
  });
  function groupOf(target: EventTarget) {
    if (target instanceof HTMLElement && target.matches(selector)) return groups ? target.closest(groups) : container.current;
    return null;
  }
  function onFocus(event: React.FocusEvent) {
    const group = groupOf(event.target);
    if (group) settle(group);
  }
  function onKeyDown(event: KeyboardEvent) {
    if (!bareKey(event) || event.nativeEvent.isComposing || event.defaultPrevented) return;
    const group = groupOf(event.target);
    if (!group) return;
    const row = event.target as HTMLButtonElement;
    const rows = buttons(group);
    const index = rows.indexOf(row);
    const next = { Home: 0, End: rows.length - 1, ArrowDown: index + 1, ArrowUp: index - 1 };
    if (event.key in next) {
      event.preventDefault();
      const to = rows[next[event.key as keyof typeof next]];
      if (to || !groups || event.key === "Home" || event.key === "End") return to?.focus();
      // Past a group's last or first row, step into the nearest group that shows rows.
      const down = event.key === "ArrowDown";
      const all = Array.from(container.current?.querySelectorAll(groups) ?? []);
      const beyond = down ? all.slice(all.indexOf(group) + 1) : all.slice(0, all.indexOf(group)).reverse();
      for (const other of beyond) {
        const stops = buttons(other);
        if (stops.length) return stops[down ? 0 : stops.length - 1].focus();
      }
    } else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      const batch = row.matches("[aria-expanded]")
        ? row
        : row.closest("[data-thread-row]")?.querySelector<HTMLButtonElement>(":scope > [aria-expanded]");
      const right = event.key === "ArrowRight";
      if (batch && (batch.getAttribute("aria-expanded") === "true") !== right) {
        event.preventDefault();
        batch.click();
      } else if (!right) {
        const container = row.closest("[data-children]")?.parentElement ?? row.closest("[data-thread-row]")?.parentElement;
        const toggle = container?.querySelector<HTMLButtonElement>(
          ":scope > [data-thread-row] > [aria-expanded], :scope > [aria-expanded]",
        );
        if (toggle) {
          event.preventDefault();
          toggle.focus();
        }
      }
    }
  }
  return { onFocus, onKeyDown };
}
