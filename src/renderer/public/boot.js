// Runs before the bundle and before the splash paints: the class of the
// theme this window will wear, so the first paint matches it. Externalized
// (was inline in the donor's index.html) so the CSP can stay
// `script-src 'self'`.
//
// A window wears the theme of the workspace it shows (lib/workspaceScheme.ts).
// The theme it last wore is in its own address, where main put it
// (windowFrame.ts `withScheme`); else the last any window wore, which serves
// the web /ui; else Dark.
(function () {
  // Copy once per origin before the splash or the bundle reads preferences.
  // Leave the old keys for older builds. The marker keeps a later reset or
  // consumed notice from restoring an old value on the next load.
  try {
    var marker = "docket.preferencesMigrated";
    var legacy = "monocode";
    if (localStorage.getItem(marker) === null) {
      var keys = Object.keys(localStorage).filter(function (key) {
        return key.startsWith(legacy + ".") || key.startsWith(legacy + ":");
      });
      keys.forEach(function (key) {
        var next = "docket" + key.slice(legacy.length);
        var value = localStorage.getItem(key);
        if (value !== null && localStorage.getItem(next) === null) localStorage.setItem(next, value);
      });
      if (keys.length) localStorage.setItem(marker, "1");
    }
  } catch (_) {}

  try {
    var root = document.documentElement;
    var scheme = new URLSearchParams(window.location.search).get("scheme") || localStorage.getItem("docket.placeScheme");
    if (scheme === "light") {
      root.classList.add("theme-light");
    }
    if (typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform)) {
      root.classList.add("is-mac");
    }
  } catch (_) {}
})();
