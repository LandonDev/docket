/** The main window's look, put on the child's document and kept in step: its stylesheets, and the theme on its root. */
export function mirrorDocument(from: Document, to: Document): () => void {
  const copied = new Map<Node, Node>();
  const copyStyles = (): void => {
    for (const node of from.head.querySelectorAll('style, link[rel="stylesheet"]')) {
      if (copied.has(node)) continue;
      const clone = node.cloneNode(true);
      copied.set(node, clone);
      to.head.appendChild(clone);
    }
  };
  const copyRoot = (): void => {
    to.documentElement.className = from.documentElement.className;
    const style = from.documentElement.getAttribute("style");
    if (style === null) to.documentElement.removeAttribute("style");
    else to.documentElement.setAttribute("style", style);
    to.body.className = from.body.className;
  };
  copyStyles();
  copyRoot();
  to.body.style.margin = "0";
  const view = from.defaultView;
  if (!view || typeof view.MutationObserver === "undefined") return () => undefined;
  // a lazy chunk adds its styles later, and a change of theme rewrites the root's class
  const heads = new view.MutationObserver(copyStyles);
  heads.observe(from.head, { childList: true });
  const roots = new view.MutationObserver(copyRoot);
  roots.observe(from.documentElement, { attributes: true, attributeFilter: ["class", "style"] });
  roots.observe(from.body, { attributes: true, attributeFilter: ["class"] });
  return () => {
    heads.disconnect();
    roots.disconnect();
  };
}
