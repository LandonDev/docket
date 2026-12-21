import { useEffect, useState } from "react";
import { initial, loadFeatures, readSnapshot, visibleThreads, type Features } from "./features";

const entries = import.meta.glob("../features/*/entry.ts");

function sameFeatures(a: Features, b: Features): boolean {
  return (
    a.catalog === b.catalog &&
    a.activity === b.activity &&
    a.catalogSync === b.catalogSync &&
    a.results === b.results &&
    a.slots === b.slots
  );
}

// Keep `Frame` subscribed only to feature registration and catalogSync changes —
// NOT every 32 ms activity snapshot tick. Components that read activity snapshots
// subscribe directly via `useSyncExternalStore` (or narrow tab-count selectors).
function capture(features: Features) {
  return {
    features,
    shared: readSnapshot(features.catalogSync) ?? null,
  };
}

export function useFeatures() {
  const [{ features, shared }, publish] = useState(() => capture(initial()));
  const [visible] = useState(visibleThreads);
  useEffect(() => {
    // Coalesce bursty initial feature chunk registrations in the same microtask into one Frame re-render.
    let pending: Features | null = null;
    let alive = true;
    const flush = () => {
      const next = pending;
      pending = null;
      if (!alive || !next) return;
      const nextShared = readSnapshot(next.catalogSync) ?? null;
      publish((prev) =>
        sameFeatures(prev.features, next) && prev.shared === nextShared
          ? prev
          : { features: next, shared: nextShared },
      );
    };
    const stop = loadFeatures(entries, (next) => {
      const schedule = pending === null;
      pending = next;
      if (schedule) queueMicrotask(flush);
    });
    return () => {
      alive = false;
      pending = null;
      stop();
    };
  }, []);
  const { catalog, activity } = features;
  useEffect(() => {
    if (!catalog?.setShared) return;
    try {
      catalog.setShared(shared);
    } catch {
      /* Keep the native list. */
    }
  }, [catalog, shared]);
  useEffect(() => {
    visible.use(activity);
    return () => visible.use(null);
  }, [visible, activity]);
  return { ...features, interest: visible.interest };
}
