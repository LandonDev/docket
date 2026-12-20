import { useSyncExternalStore } from "react";
import type { BrowserPage } from "@server/shared/browserPane";
import type { KeyAsk } from "@server/shared/keys";

/**
 * The browser pane's state in this window: each thread's pages as main last pushed them, and how he left each
 * thread's pane (open, folded to its float, the page in view, the split). The pages are main's (they outlive the pane);
 * the seat is this window's, kept across launches in localStorage.
 */

export type Seat = {
  /** the pane is beside the thread */
  open: boolean;
  /** folded to the float in the thread's corner */
  float: boolean;
  /** the page in view */
  page: string | null;
  /** the page's share of the row, in percent */
  split: number;
};

const KEY = "docket.browserPane";
const CLOSED: Seat = { open: false, float: false, page: null, split: 62 };

type State = { pages: Record<string, BrowserPage[]>; servers: Record<string, number[]>; refusal: string | null; seats: Record<string, Seat>; stills: Record<string, string>; /** the page that holds the keyboard, as main says */ focused: string | null; /** sign-ins waiting on his card on this computer */ asks: KeyAsk[] };

const readSeats = (): Record<string, Seat> => {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, Partial<Seat>>;
    return Object.fromEntries(Object.entries(raw).map(([id, s]) => [id, { ...CLOSED, ...s }]));
  } catch {
    return {};
  }
};

let state: State = { pages: {}, servers: {}, refusal: null, seats: typeof localStorage === "undefined" ? {} : readSeats(), stills: {}, focused: null, asks: [] };
const listeners = new Set<() => void>();
const set = (next: Partial<State>): void => {
  state = { ...state, ...next };
  for (const fn of listeners) fn();
};

export const browserStore = {
  get: (): State => state,
  subscribe(fn: () => void): () => void {
    listeners.add(fn);
    return () => void listeners.delete(fn);
  },
  setPages(threadId: string, pages: BrowserPage[]): void {
    set({ pages: { ...state.pages, [threadId]: pages } });
    const seat = state.seats[threadId];
    // the page in view closed: the next one, else the pane shuts
    if (seat?.page && !pages.some((p) => p.id === seat.page)) this.seat(threadId, pages.length ? { page: pages[pages.length - 1]!.id } : { open: false, float: false, page: null });
  },
  setServers(threadId: string, servers: number[], refusal: string | null): void {
    set({ servers: { ...state.servers, [threadId]: servers }, refusal });
  },
  setAsks(asks: KeyAsk[]): void {
    set({ asks });
  },
  focus(pageId: string, on: boolean): void {
    if (on ? state.focused !== pageId : state.focused === pageId) set({ focused: on ? pageId : null });
  },
  seatOf: (threadId: string): Seat => state.seats[threadId] ?? CLOSED,
  /** The page as it was when the pane folded: the float's picture (a hidden page gives no still). */
  still(pageId: string, url: string): void {
    set({ stills: { ...state.stills, [pageId]: url } });
  },
  seat(threadId: string, patch: Partial<Seat>): void {
    const seats = { ...state.seats, [threadId]: { ...(state.seats[threadId] ?? CLOSED), ...patch } };
    set({ seats });
    try {
      localStorage.setItem(KEY, JSON.stringify(seats));
    } catch {
      // full or off: the seat lives for this launch
    }
  },
};

export function useBrowser<T>(pick: (s: State) => T): T {
  return useSyncExternalStore(browserStore.subscribe, () => pick(state), () => pick(state));
}

const NONE: BrowserPage[] = [];
export const usePages = (threadId: string): BrowserPage[] => useBrowser((s) => s.pages[threadId] ?? NONE);
export const useSeat = (threadId: string): Seat => useBrowser((s) => s.seats[threadId] ?? CLOSED);
/** The oldest sign-in waiting on his card for this page, if any. */
export const usePageAsk = (pageId: string): KeyAsk | null => useBrowser((s) => s.asks.find((a) => a.pageId === pageId) ?? null);

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** The address of a search from his words: these words, as he typed them. */
const SEARCH = { host: "duckduckgo.com", param: "q" };

/** A part of an address as a person reads it: its escapes undone, unless that would not read back. */
const readable = (text: string): string => {
  try {
    return decodeURI(text);
  } catch {
    return text;
  }
};

/**
 * A page's address as the bar draws it: the host in foreground, the path muted and decoded, a loopback server always
 * `localhost:<port>`; a search from his words is those words, `search` set; `http` marks a plain-http address.
 */
export function addressParts(url: string): { host: string; path: string; search?: string; http: boolean } {
  try {
    const u = new URL(url);
    const words = u.hostname === SEARCH.host && u.pathname === "/" ? u.searchParams.get(SEARCH.param)?.trim() : undefined;
    if (words) return { host: words, path: "", search: words, http: false };
    // a loopback server goes by one name everywhere: localhost, as the servers list says it
    const host = LOOPBACK.has(u.hostname) ? `localhost${u.port ? `:${u.port}` : ""}` : u.host;
    return { host, path: readable(`${u.pathname === "/" ? "" : u.pathname}${u.search}`), http: u.protocol === "http:" };
  } catch {
    return { host: url, path: "", http: false };
  }
}
