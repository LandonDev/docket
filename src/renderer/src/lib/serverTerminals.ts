import { Turns } from "@shared/servers/turns";
import { LOCAL_ENVIRONMENT_ID, registry } from "./connection/registry";
import { TerminalStream, type StreamSocket, type TerminalStreamDeps } from "./serverStream";

/**
 * The window's open terminals, one stream each however many places show or speak of it: the terminal itself and the bar
 * that holds its Take over (surfaces/servers/ServerTerminal.tsx). `env` is home, whose host answers for
 * every server, those another computer reaches too.
 */

/** A terminal moved to another split is let go and taken up in one breath: its stream is kept that long. */
export const LINGER_MS = 1_500;

interface Entry {
  stream: TerminalStream;
  users: number;
  linger: ReturnType<typeof setTimeout> | null;
}

export class ServerTerminals {
  private readonly open = new Map<string, Entry>();
  private readonly listeners = new Set<() => void>();

  constructor(private readonly deps: (env: string) => TerminalStreamDeps) {}

  /** The terminal's stream, opened when there is none. `release` lets go of it once. */
  take(env: string, terminalId: string, drive: boolean): { stream: TerminalStream; release(): void } {
    const key = `${env}\n${terminalId}`;
    let entry = this.open.get(key);
    if (!entry) {
      entry = { stream: new TerminalStream({ terminalId, drive }, this.deps(env)), users: 0, linger: null };
      this.open.set(key, entry);
      this.told();
    }
    const mine = entry;
    if (mine.linger) clearTimeout(mine.linger);
    mine.linger = null;
    mine.users++;
    let held = true;
    return {
      stream: mine.stream,
      release: () => {
        if (!held) return;
        held = false;
        if (--mine.users) return;
        mine.linger = setTimeout(() => {
          this.open.delete(key);
          mine.stream.close();
          this.told();
        }, LINGER_MS);
      },
    };
  }

  /** The stream of a terminal this window shows, for a control beside it; null when it shows none. */
  of(env: string, terminalId: string): TerminalStream | null {
    return this.open.get(`${env}\n${terminalId}`)?.stream ?? null;
  }
  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  };
  private told(): void {
    for (const fn of [...this.listeners]) fn();
  }
}

/** Find in a terminal on screen, by its id, for the app's own Find key: the menu has ⌘F before the terminal hears it. */
const finders = new Map<string, () => void>();
export const terminalFinders = {
  add(terminalId: string, find: () => void): () => void {
    finders.set(terminalId, find);
    return () => void (finders.get(terminalId) === find && finders.delete(terminalId));
  },
  run(terminalId: string | null | undefined): boolean {
    const find = terminalId ? finders.get(terminalId) : undefined;
    find?.();
    return !!find;
  },
};

/** One line for every terminal of the window: what they print keeps out of the way of his keys. */
const turns = new Turns(2, (then) => {
  const frame = requestAnimationFrame(() => {
    clearTimeout(late);
    setTimeout(then);
  });
  // a window nobody sees paints nothing
  const late = setTimeout(() => {
    cancelAnimationFrame(frame);
    then();
  }, 100);
});

export const serverTerminals = new ServerTerminals((env) => ({
  turns,
  link: () => registry.link(env) ?? null,
  near: () => {
    const here = registry.statusOf(LOCAL_ENVIRONMENT_ID).lastHello?.environmentId;
    const url = registry.link(LOCAL_ENVIRONMENT_ID)?.transport?.url;
    return here && url ? { env: here, url } : null;
  },
  // the frames it sends are never over shared memory, which is all its type leaves open
  socket: (url, protocols) => new WebSocket(url, protocols) as StreamSocket,
}));
