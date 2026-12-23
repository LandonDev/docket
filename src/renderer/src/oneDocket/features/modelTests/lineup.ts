import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { clampReasoning, type ProviderInfo } from "@shared/catalog";
import { SEAT_PROVIDERS, fenceable, seatKey, type Seat } from "@shared/modelTests";
import { registry } from "../../../lib/connection";
import { ask, madeUp } from "./store";

/** A computer's `catalog.get`: the providers it serves, each with its models. */
export type SeatCatalog = Partial<Record<string, ProviderInfo>>;
/** His rules' models (Settings, Orchestration: `rules.models`), by `provider:model`. */
export type Allowed = Readonly<Record<string, { approved?: boolean | "orchestrators" }>>;

/**
 * The models a run may seat: every model he can start a thread on. They are the rows of the catalogs (this window's
 * host first, then each computer it reaches: `catalog.get`, the read the thread model picker draws from) that his
 * rules have not turned off. A model several harnesses serve is seated once, on the first computer that lists it
 * and there on the first in the catalog's own order of providers, so on Claude Code or Codex where one serves it. Each runs at high effort or the nearest its
 * model has.
 */
export function offeredSeats(catalogs: readonly SeatCatalog[], allowed: Allowed): Seat[] {
  const seen = new Set<string>();
  const seats: Seat[] = [];
  // Catalog by catalog, in the order they are given (this window's host, then each other as it answered): a catalog
  // that lands later adds its new models after the ones already drawn, so no row moves under his pointer.
  for (const catalog of catalogs) {
    for (const provider of SEAT_PROVIDERS) {
      for (const model of catalog[provider]?.models ?? []) {
        if (seen.has(model.id) || (allowed[`${provider}:${model.id}`]?.approved ?? false) === false) continue;
        seen.add(model.id);
        seats.push({ provider, model: model.id, reasoning: clampReasoning(provider, model.id, "high", model) });
      }
    }
  }
  return seats;
}

/**
 * What the dialog's fence switch shows, and whether that is known: his own press; else the saved test's own; else on
 * for a brief he pasted in; else his default once it is read. `known` false: his default has not been read and he has
 * said nothing, so the dialog draws no switch and holds Save until it is (never "off" by guess).
 */
export function fenceChoice(o: { chosen: boolean | null; saved: boolean | null; pasted: boolean; his: boolean | null }): { fenced: boolean; known: boolean } {
  if (o.chosen !== null) return { fenced: o.chosen, known: true };
  if (o.saved !== null) return { fenced: o.saved, known: true };
  if (o.pasted) return { fenced: true, known: true };
  return { fenced: o.his ?? false, known: o.his !== null };
}

/** The seats a test may take: all of them, or for a fenced test those the fence is proven on (`fenceable`). */
export const seatsFor = (offered: readonly Seat[], fenced: boolean): Seat[] => offered.filter((s) => !fenced || fenceable(s.provider));

// ── names: a model another computer serves has its label in that computer's catalog alone ──

const names = new Map<string, string>();
const nameListeners = new Set<() => void>();
let namesVersion = 0;
let namesAsked = false;

function learn(catalog: SeatCatalog): void {
  let changed = false;
  for (const provider of Object.values(catalog)) {
    for (const model of provider?.models ?? []) {
      const key = `${provider!.id}:${model.id}`;
      if (names.get(key) === model.label) continue;
      names.set(key, model.label);
      changed = true;
    }
  }
  if (!changed) return;
  namesVersion++;
  for (const listener of nameListeners) listener();
}

const subscribeNames = (listener: () => void) => {
  nameListeners.add(listener);
  return () => void nameListeners.delete(listener);
};

/** A model's label as a catalog gave it, for a name this window does not know by itself; asks the catalogs once. */
export function useCatalogName(provider: string, model: string, wanted: boolean): string | undefined {
  useSyncExternalStore(subscribeNames, () => namesVersion);
  useEffect(() => {
    if (!wanted || namesAsked) return;
    namesAsked = true;
    readCatalogs(() => undefined);
  }, [wanted]);
  return names.get(`${provider}:${model}`);
}

/** The names read so far, for a line that names several models; it asks nothing itself. */
export function useCatalogNames(): (provider: string, model: string) => string | undefined {
  const version = useSyncExternalStore(subscribeNames, () => namesVersion);
  // A new function per version: the compiler would hold an answer read through a fixed one.
  return useMemo(() => {
    void version;
    return (provider, model) => names.get(`${provider}:${model}`);
  }, [version]);
}

/** For a test: forget every name read. */
export function forgetNames(): void {
  names.clear();
  namesAsked = false;
  namesVersion++;
}

// ── the read ──

/** Every catalog in reach: this window's host, then each other computer whose link is open, each as it answers. */
function readCatalogs(onCatalog: (at: number, catalog: SeatCatalog) => void, onFail: () => void = () => undefined): void {
  const took = (at: number) => (catalog: SeatCatalog) => {
    learn(catalog);
    onCatalog(at, catalog);
  };
  ask<SeatCatalog>("catalog.get").then(took(0), onFail);
  // A made-up host (a test, a preview) is the only computer there is.
  if (madeUp()) return;
  const home = registry.primaryEnvironmentId;
  registry
    .links()
    .filter((link) => link.environmentId !== home && registry.statusOf(link.environmentId).transport === "open")
    .forEach((link, i) => void link.request<SeatCatalog>("catalog.get").then(took(i + 1), () => undefined));
}

/**
 * `offeredSeats`, read when a dialog opens: null until his rules and this host's catalog have answered; another
 * computer's models join as its catalog lands. `failed` when either read did not answer, with `retry`.
 */
export function useOfferedSeats(): { seats: Seat[] | null; failed: boolean; retry: () => void } {
  const [allowed, setAllowed] = useState<Allowed | null>(null);
  /** This host's catalog, and the others in the order they answered. */
  const [home, setHome] = useState<SeatCatalog | null>(null);
  const [others, setOthers] = useState<readonly SeatCatalog[]>([]);
  const [failed, setFailed] = useState(false);
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    let live = true;
    setFailed(false);
    setOthers([]);
    ask<{ rules: { models: Allowed } }>("rules.get", { workspaceId: null }).then(
      (answer) => live && setAllowed(answer.rules.models),
      () => live && setFailed(true),
    );
    readCatalogs(
      (at, catalog) => {
        if (!live) return;
        if (at === 0) setHome(catalog);
        else setOthers((was) => [...was, catalog]);
      },
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [turn]);
  const seats = useMemo(() => (allowed && home ? offeredSeats([home, ...others], allowed) : null), [allowed, home, others]);
  return { seats, failed: failed && seats === null, retry: () => setTurn((n) => n + 1) };
}

/**
 * The first time, before he has picked: the current model of each of three families, where offered. A family's
 * current model is the first of it the catalog lists (it lists the newest first), so a new Opus takes the old one's
 * place with no id named here.
 */
const FIRST_FAMILIES = ["claude-fable-", "claude-opus-", "gpt-"];
export function firstPicks(offered: readonly Seat[]): Seat[] {
  return FIRST_FAMILIES.flatMap((family) => offered.find((s) => s.model.startsWith(family)) ?? []);
}
const KEY = "modelTests.lineup";

/** His picks as he last left them, by seat; null when he has made none (the first three stand in). */
export function savedPicks(): string[] | null {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "null");
    return Array.isArray(raw) ? raw.filter((k): k is string => typeof k === "string") : null;
  } catch {
    return null;
  }
}

/** The offered seats he picked last time; the first three when none of his picks is offered. */
export function savedLineup(offered: readonly Seat[], picks: readonly string[] | null = savedPicks()): Seat[] {
  const kept = offered.filter((s) => picks?.includes(seatKey(s)));
  return kept.length ? kept : firstPicks(offered);
}

/**
 * Keeps his picks. `offered`: the seats on offer when he made them; a pick he saved before that is not offered now
 * (its computer is out of reach) is kept as it was, so a run started meanwhile does not forget it.
 */
export function keepLineup(lineup: readonly Seat[], offered: readonly Seat[] = lineup): void {
  try {
    const here = new Set(offered.map(seatKey));
    const away = (savedPicks() ?? []).filter((key) => !here.has(key));
    localStorage.setItem(KEY, JSON.stringify([...away, ...lineup.map(seatKey)]));
  } catch {
    // A window that cannot keep it starts from the first three next time.
  }
}

/**
 * His picks in a dialog, over seats that arrive after it opens: until he ticks one himself they are `savedLineup`
 * of what is offered; from his first tick, the seats he ticked (`picks`). The lineup is those a test may take
 * (`seatsFor`): a seat his rules drop, or one a fenced test cannot take, leaves the lineup and comes back with it.
 * A fenced run keeps `picks`, never its narrowed lineup, so starting one does not untick his other models for good.
 */
export function usePicks(offered: readonly Seat[], fenced: boolean): { lineup: Seat[]; picks: Seat[]; pick: (seat: Seat, on: boolean) => void } {
  const [picked, setPicked] = useState<ReadonlySet<string> | null>(null);
  /** Every seat he has ticked, a fenced test's unseated ones too: what is kept for next time (`keepLineup`). */
  const picks = useMemo(() => (picked ? offered.filter((s) => picked.has(seatKey(s))) : savedLineup(offered)), [offered, picked]);
  const lineup = useMemo(() => seatsFor(picks, fenced), [picks, fenced]);
  const pick = (seat: Seat, on: boolean) => {
    // From his saved picks too, offered now or not: a seat that lands after his first tick is still ticked.
    const next = new Set(picked ?? [...(savedPicks() ?? []), ...savedLineup(offered).map(seatKey)]);
    if (on) next.add(seatKey(seat));
    else next.delete(seatKey(seat));
    setPicked(next);
  };
  return { lineup, picks, pick };
}
