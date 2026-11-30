// Runs before the guest page's stylesheet, whose default theme is dark: a
// viewer whose system is light starts light. GuestApp follows a later change.
if (!window.matchMedia("(prefers-color-scheme: dark)").matches) {
  document.documentElement.classList.add("theme-light");
}

// What the page's first paint draws (src/hosted/guest/bones.tsx `marksOf`, the
// same marks): the link's kind, role and download as this browser remembers
// them from its last visit (session.ts `Remembered`), and the phone's frame
// from the owner's address. GuestApp sets them again from the link's answer.
(function () {
  var root = document.documentElement;
  var at = window.location;
  var guest = /^\/g\/([A-Za-z0-9_-]{1,40})$/.exec(at.pathname);
  var kept = null;
  try {
    kept = guest ? JSON.parse(window.localStorage.getItem("tc-guest:" + guest[1]) || "null") : null;
  } catch (e) {
    // private browsing, or a value of another shape: nothing is known
  }
  if (kept && typeof kept === "object") {
    if (kept.kind === "doc" || kept.kind === "sheet" || kept.kind === "project") root.setAttribute("data-guest-kind", kept.kind);
    if (kept.role === "view" || kept.role === "comment" || kept.role === "edit") root.setAttribute("data-guest-role", kept.role);
    if (kept.download === true) root.setAttribute("data-guest-download", "");
    if (kept.role === "view") root.setAttribute("data-guest-margin", "none");
  }
  if (/^\/w\/open\/?$/.test(at.pathname) && new URLSearchParams(at.hash.replace(/^#/, "")).get("chrome") === "none") root.setAttribute("data-guest-chrome", "none");
})();
