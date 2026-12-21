import { createElement, lazy, useLayoutEffect, type ComponentType } from "react";
import { sisterCache } from "./cache";
import { registerSisterPreload, warmSister } from "./client";
import { SisterMark, SisterUnseen } from "./mark";
import type { SisterFaceProps } from "./SisterFace";

// Hydrate persisted sister views in the background as soon as One Docket boots (never loaded by Classic).
void sisterCache.hydrate();

type WrappedFace = { default: ComponentType<SisterFaceProps> };

/** A settled thenable (matching `lib/lazyChunk.tsx`) so React.lazy resolves synchronously after preload with zero Suspense skeleton flash. */
function settled<T>(value: T): PromiseLike<T> {
  return {
    then(onFulfilled) {
      const next = onFulfilled ? onFulfilled(value) : value;
      return settled(next as never);
    }
  } as PromiseLike<T>;
}

let loadedFace: WrappedFace | null = null;
let loadingFace: Promise<WrappedFace> | null = null;

function loadFace(): Promise<WrappedFace> {
  if (loadedFace) return Promise.resolve(loadedFace);
  loadingFace ??= import("./SisterFace").then(
    (mod) => {
      const Face = mod.default;
      function WarmSisterFace(props: SisterFaceProps) {
        useLayoutEffect(() => {
          warmSister(props.masterId, props.environmentId);
        }, [props.masterId, props.environmentId]);
        return createElement(Face, props);
      }
      loadedFace = { default: WarmSisterFace };
      return loadedFace;
    },
    (err) => {
      loadingFace = null;
      throw err;
    }
  );
  return loadingFace;
}

registerSisterPreload(() => void loadFace().catch(() => {}));

/**
 * The sister's face for the master page's side pane (docs/agents/sister.md): the page's `bindSideFace("sister", …)`
 * takes this once at load (oneDocket/root/OneApp.tsx). The body loads lazily and preloads on idle when a master opens;
 * once preloaded, React.lazy resolves synchronously without flashing Suspense bones, and mounting it warms her idle
 * harness and TLS on the host.
 */
export const sisterFace = {
  Body: lazy(() => (loadedFace ? settled(loadedFace) : loadFace()) as Promise<WrappedFace>),
  Mark: SisterMark,
  Unseen: SisterUnseen
};
