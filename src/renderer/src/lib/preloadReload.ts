/** The sessionStorage key that marks a chunk as already reloaded for. */
const KEY = "tc:preload-reload:";

/**
 * A lazy chunk that fails to load (its hashed file gone under an open page: a box deploy under `/ui`, a
 * connection lost mid-fetch) reloads the window once for that chunk, which then reads the current index. A
 * second failure of the same chunk in this window's session is a real one: it goes on to the error boundary.
 */
export function installPreloadReload(win: Window = window, store: Storage = win.sessionStorage): void {
  win.addEventListener("vite:preloadError", (event) => {
    const key = KEY + chunkOf((event as Event & { payload?: unknown }).payload);
    if (store.getItem(key)) return;
    store.setItem(key, "1");
    event.preventDefault();
    win.location.reload();
  });
}

/** The failed file's address, from vite's error ("Failed to fetch dynamically imported module: <url>"). */
export function chunkOf(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.match(/\S+\.(?:m?js|css)\b/)?.[0] ?? message;
}
