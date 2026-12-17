import { useEffect, useState } from "react";
import { initial, loadFeatures, readSnapshot, visibleThreads, type Features } from "./features";

const entries = import.meta.glob("../features/*/entry.ts");

// A store keeps its identity across updates. Capture its value on each
// publication so memoized consumers see the new snapshot.
function capture(features: Features) {
  return {
    features,
    activitySnapshot: readSnapshot(features.activity),
    shared: readSnapshot(features.catalogSync) ?? null,
  };
}

export function useFeatures() {
  const [{ features, activitySnapshot, shared }, publish] = useState(() => capture(initial()));
  const [visible] = useState(visibleThreads);
  useEffect(() => loadFeatures(entries, next => publish(capture(next))), []);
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
  return { ...features, activitySnapshot, interest: visible.interest };
}
