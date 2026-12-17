import { layoutLaunch, restartApp } from "../lib/native";

const preference = "docket.oneDocket.enabled.v2";
const retiredPreference = "docket.oneDocket.enabled.v1";
const stamp = "docket.layout.launch";
const launch = layoutLaunch();
export const layoutAvailable = !!launch;

let current = false;
const listeners = new Set<() => void>();

// A reload or another window after a Settings change needs both the running
// value and the pending one. Only the first window reads the preference.
function readStamp(): { current: boolean; next: boolean } | null {
  try {
    const saved = JSON.parse(localStorage.getItem(stamp) ?? "null");
    if (saved?.launch === launch && typeof saved.current === "boolean" && typeof saved.next === "boolean") return saved;
  } catch { /* No usable stamp. */ }
  return null;
}

function writeStamp(next: boolean) {
  localStorage.setItem(stamp, JSON.stringify({ launch, current, next }));
}

export function bootChoice(): boolean {
  if (!layoutAvailable) return false;
  const saved = readStamp();
  if (saved) {
    current = saved.current;
    return current;
  }
  // A 1.0.524 opt-in never selects this layout. Cleanup cannot block a fresh choice.
  try { localStorage.removeItem(retiredPreference); } catch { /* Storage may be read-only. */ }
  try {
    current = localStorage.getItem(preference) === "true";
    writeStamp(current);
  } catch {
    current = false;
  }
  return current;
}

export const runningLayout = () => current;
export const nextLayout = () => layoutAvailable ? readStamp()?.next ?? current : false;

function notify() {
  for (const listener of listeners) listener();
}

function changed(event: StorageEvent) {
  if (event.key === stamp || event.key === null) notify();
}

export function subscribeNext(listener: () => void) {
  if (!listeners.size) window.addEventListener("storage", changed);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) window.removeEventListener("storage", changed);
  };
}

export function setNext(next: boolean): boolean {
  if (!layoutAvailable) return false;
  try {
    localStorage.setItem(preference, String(next));
    writeStamp(next);
  } catch {
    return false;
  }
  notify();
  return true;
}

export async function restart(): Promise<boolean> {
  return restartApp().catch(() => false);
}

export async function restartClassic(): Promise<boolean> {
  return setNext(false) && restart();
}
