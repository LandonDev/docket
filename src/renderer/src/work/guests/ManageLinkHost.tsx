import { lazy, Suspense } from "react";
import { useShared } from "../tasks/store";
import { manageAsk } from "./chipActs";

const ShareSheet = lazy(() => import("./ShareSheet"));

/** The Share sheet a draft's chip asked for with Manage… (chipActs.ts), wherever Work is on screen; one at a time. */
export function ManageLinkHost() {
  const ask = useShared(manageAsk);
  if (!ask) return null;
  return (
    <Suspense fallback={null}>
      <ShareSheet key={ask.n} env={ask.env} target={{ source: ask.source }} title={ask.title} focus={ask.linkId} purdue={ask.purdue} onClose={() => manageAsk.set(null)} />
    </Suspense>
  );
}
