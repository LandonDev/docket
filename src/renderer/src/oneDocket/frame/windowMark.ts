/**
 * A ref that marks One Docket's window while its element is on the page, for a rule that hides one control because
 * another shows. A `:has()` on the window would ask the same, and check the whole window at every streamed word
 * (docs/agents/renderer-over-time.md). Make it once, outside the component. React sets it in the commit, before paint,
 * and takes it off when the element goes or is hidden. It counts, since a second element may come before the first
 * goes. With no mark both controls show: never none.
 */
export const windowMark = (name: string, inside: string) => {
  const held = new WeakMap<Element, number>();
  return (el: HTMLElement | null) => {
    const window = el?.closest(inside)?.closest(".one-window");
    if (!window) return undefined;
    const hold = (by: 1 | -1) => {
      const count = (held.get(window) ?? 0) + by;
      held.set(window, count);
      window.toggleAttribute(name, count > 0);
    };
    hold(1);
    return () => hold(-1);
  };
};
