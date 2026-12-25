/** Gives `el` the keyboard, unless he has it elsewhere: what he opened takes his keys, and what loads later never takes them off him. */
export function keysTo(el: HTMLElement | null | undefined): void {
  const on = document.activeElement;
  if (el && (!on || on === document.body || el.closest("[data-servers-file]")?.contains(on))) el.focus({ preventScroll: true });
}
