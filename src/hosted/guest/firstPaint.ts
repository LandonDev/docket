import { bonesReady } from "@renderer/components/bones";
import { DUR, EASE_OUT_CSS } from "@renderer/lib/ease";
import { reducedMotion } from "@renderer/lib/motion";

/**
 * The HTML's own first paint ([data-guest-first], index.html: the page's bones, drawn by Skullet's script before the
 * app's code is in) gives way to the app's, which are the same drawing in the same places (bones.tsx). Still in its
 * hold, it is seen by no one and goes at once: the app's bones keep the same hold, counted from the page's start.
 * Shown, it waits for the bones' engine and two frames, so the app's bones stand under it, then fades over
 * `--dur-fast`, or goes at once with motion reduced. A page whose engine never comes still loses it.
 */
export function handOver(first: HTMLElement | null, frame: (step: () => void) => void = requestAnimationFrame): void {
  if (!first) return;
  frame(() => {
    if (getComputedStyle(first).opacity === "0") return first.remove();
    void bonesReady().then(() =>
      frame(() =>
        frame(() => {
          if (reducedMotion() || typeof first.animate !== "function") return first.remove();
          first.style.animation = "none";
          first.animate([{ opacity: 1 }, { opacity: 0 }], { duration: DUR.fast * 1000, easing: EASE_OUT_CSS, fill: "forwards" }).finished.then(
            () => first.remove(),
            () => first.remove(),
          );
        }),
      ),
    );
  });
}
