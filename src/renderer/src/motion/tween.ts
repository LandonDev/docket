import { animateValue, type ValueAnimationOptions } from "motion/react";

/** The options a tween takes: motion's own, with `duration` in seconds as `animate` reads it. */
export type TweenOptions = Omit<ValueAnimationOptions<number>, "keyframes">;

/**
 * A number from `from` to `to` on motion's frame loop, for `animate(from, to, …)`'s uses here: a spring that
 * carries a release's velocity, or a timed ease, each frame handed to `onUpdate`. `animate` is motion's scoped
 * animate, which brings sequences and element subjects into the first paint; this is the value animation it
 * ends in, with nothing around it.
 */
export function tween(from: number, to: number, { duration, ...options }: TweenOptions): { stop: () => void } {
  return animateValue<number>({ ...options, keyframes: [from, to], ...(duration === undefined ? {} : { duration: duration * 1000 }) });
}
