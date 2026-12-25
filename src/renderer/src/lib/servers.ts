import { useEffect } from "react";
import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";
import type { ServersAnswer, ServersMethod, ServersParams, ServersPush, ServersState } from "@shared/contract-servers";
import { applyServers } from "@shared/servers/state";
import { serversErrorOf, type ServersErrorCode } from "@shared/servers/words";
import { LOCAL_ENVIRONMENT_ID, WEB_ENVIRONMENT_ID, registry } from "./connection/registry";
import type { Link } from "./connection/link";
import type { Environment } from "./connection/types";

/**
 * His servers, as home's service keeps them (docs/agents/servers.md "Home"): asked once with `servers.state {watch}` as
 * the link opens, then kept by its pushes. A missed push or a new socket asks again. Nothing here polls. One feed a
 * window, from the first reader on.
 */
export interface ServersKept {
  /** home: the box, or this computer with no box */
  env: string;
  /** null until home has answered once; kept while its link is down */
  state: ServersState | null;
  /** whether home answers now */
  linked: boolean;
  /** why there is no state: the ask was refused */
  refused: string | null;
}

/** A connection, a copy of a key or a command may take this long. */
const CALL_MS = 120_000;

/**
 * The host's own rule for home (server/index.ts `home`), told from here: a computer saved with its owner's key, not one
 * he gave or reaches through another. With none saved it is the computer this window is of.
 */
export function homeOf(environments: readonly Environment[], capsOf: (id: string) => readonly string[], primary: string): string {
  const saved = environments.filter((e) => !e.via && e.id !== LOCAL_ENVIRONMENT_ID && e.id !== WEB_ENVIRONMENT_ID && e.id !== primary);
  const his = saved.find((e) => capsOf(e.id).includes("admin") && !capsOf(e.id).includes("device"));
  return (his ?? saved[0])?.id ?? primary;
}

export interface ServersDeps {
  home(): string;
  link(env: string): Link | undefined;
  subscribe(fn: () => void): () => void;
}

export function createServers(deps: ServersDeps) {
  const store = createStore<ServersKept>(() => ({ env: deps.home(), state: null, linked: false, refused: null }));
  let off: (() => void) | null = null;
  let wired: Link | null = null;
  let asking = 0;
  /** pushes that came while an answer is on its way */
  let queue: ServersPush[] | null = null;

  const ask = (link: Link): void => {
    const mine = ++asking;
    const waiting: ServersPush[] = [];
    queue = waiting;
    link.request<ServersState>("servers.state", { watch: true }, { retry: true }).then(
      (state) => {
        if (mine !== asking) return;
        queue = null;
        let now: ServersState | null = state;
        for (const push of waiting) if (now && push.rev > now.rev) now = applyServers(now, push);
        if (now) store.setState({ state: now, linked: true, refused: null });
        else ask(link);
      },
      (err: unknown) => {
        if (mine !== asking) return;
        queue = null;
        store.setState({ refused: wordsOf(err) });
      },
    );
  };
  const wire = (): void => {
    const env = deps.home();
    const link = deps.link(env) ?? null;
    if (link === wired && store.getState().env === env) return;
    off?.();
    wired = link;
    asking++;
    queue = null;
    if (store.getState().env !== env) store.setState({ env, state: null, linked: false, refused: null });
    if (!link) return void (off = null);
    const offs = [
      link.onPush((push) => {
        if (push.push !== "servers") return;
        if (queue) return void queue.push(push);
        const { state } = store.getState();
        if (!state) return;
        const next = applyServers(state, push);
        if (next) store.setState({ state: next });
        else ask(link);
      }),
      link.onOpen(() => {
        store.setState({ linked: true });
        ask(link);
      }),
      link.onClose(() => {
        asking++;
        queue = null;
        store.setState({ linked: false });
      }),
    ];
    off = () => offs.forEach((fn) => fn());
    store.setState({ linked: link.connected });
    if (link.connected) ask(link);
  };

  let started: (() => void) | null = null;
  return {
    store,
    /** The window's one feed. Idempotent. */
    start(): void {
      if (started) return;
      started = deps.subscribe(wire);
      wire();
    },
    stop(): void {
      started?.();
      off?.();
      started = off = wired = null;
    },
    now: (): ServersState | null => store.getState().state,
    /** Asks home again, after a refusal. */
    again(): void {
      store.setState({ refused: null });
      if (wired?.connected) ask(wired);
    },
    /** One call to home. Rejects with the host's line; `serversErrorOf` reads it. */
    call<M extends ServersMethod>(method: M, params: ServersParams<M>): Promise<ServersAnswer<M>> {
      const link = deps.link(store.getState().env);
      return link ? link.request<ServersAnswer<M>>(method, params, { timeoutMs: CALL_MS }) : Promise.reject(new Error("not connected"));
    },
  };
}

export const servers = createServers({
  home: () => homeOf(registry.environmentsSnapshot(), (id) => registry.statusOf(id).lastHello?.caps ?? [], registry.primaryEnvironmentId),
  link: (env) => registry.link(env),
  subscribe: (fn) => registry.subscribe(fn),
});

export function useServers<T>(pick: (kept: ServersKept) => T): T {
  useEffect(servers.start, []);
  return useStore(servers.store, pick);
}

/** A failed call in words for him. */
export function wordsOf(err: unknown): string {
  const text = err instanceof Error ? err.message : String(err);
  return serversErrorOf(text)?.words ?? (text === "not connected" ? "The computer that keeps your servers is out of reach." : text.charAt(0).toUpperCase() + text.slice(1).replace(/([^.])$/, "$1."));
}
export const codeOf = (err: unknown): ServersErrorCode | null => serversErrorOf(err instanceof Error ? err.message : String(err))?.code ?? null;
