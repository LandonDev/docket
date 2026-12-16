import { useEffect, useState } from "react";
import { initial, loadFeatures, readSnapshot, visibleThreads } from "./features";

const entries = import.meta.glob("../features/*/entry.ts");

export function useFeatures() {
  const [features, publish] = useState(initial);
  const [visible] = useState(visibleThreads);
  useEffect(() => loadFeatures(entries, publish), []);
  const { catalog, activity, catalogSync } = features;
  const shared = readSnapshot(catalogSync) ?? null;
  useEffect(() => {
    try {
      catalog?.setShared?.(shared);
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
