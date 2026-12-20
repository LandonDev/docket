/** What he typed, as one of the thread's servers and a path: `localhost:5173/checkout`, `5173/checkout`, `/checkout` (the only server). */
export function parseAddress(text: string, servers: readonly number[]): { port: number; path: string } | null {
  const t = text.trim();
  if (!t) return null;
  if (t.startsWith("/")) return servers.length === 1 ? { port: servers[0]!, path: t } : null;
  const m = /^(?:https?:\/\/)?(?:localhost|127\.0\.0\.1|\[::1\])?:?(\d{2,5})(\/.*)?$/i.exec(t);
  if (!m) return null;
  const port = Number(m[1]);
  return servers.includes(port) ? { port, path: m[2] ?? "/" } : null;
}
