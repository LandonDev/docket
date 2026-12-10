import { createContext, useContext, type ComponentProps, type ComponentType, type ReactNode } from "react";
import { AnimatePresence as MotionPresence, LazyMotion, domAnimation, m } from "motion/react";

/** True below a `MotionRoot`: its features reach every element there. */
const Rooted = createContext(false);

/**
 * The window's one `LazyMotion`, around its root (main.tsx). `LazyMotion`
 * hands its context a new value each time it renders, and React then walks
 * the whole tree under it for readers: an element's own, rendered with the
 * element, did that on every push that touched the element's parent.
 */
export function MotionRoot({ children }: { children: ReactNode }) {
  return (
    <LazyMotion features={domAnimation}>
      <Rooted value>{children}</Rooted>
    </LazyMotion>
  );
}

/**
 * motion's elements with animation, exit and the hover, tap and focus
 * gestures, but not drag or layout projection: no element of ours uses
 * either, and `motion.*` from motion/react carried both into the first
 * paint (some 150 kB). Below a `MotionRoot` an element uses the root's
 * features; elsewhere (a preview, a test, another root) it brings its own
 * `LazyMotion`, so it animates with nothing wrapped around it.
 */
function lite<C extends ComponentType<any>>(Element: C) {
  return function LiteMotion(props: ComponentProps<C>) {
    if (useContext(Rooted)) return <Element {...props} />;
    return (
      <LazyMotion features={domAnimation}>
        <Element {...props} />
      </LazyMotion>
    );
  };
}

export const motion = { div: lite(m.div), span: lite(m.span), img: lite(m.img) };

/**
 * motion's `AnimatePresence`, its children's context kept while they stay.
 * With `presenceAffectsLayout` on (motion's default) each child hands a new
 * context on every render, for layout animations, which no element of ours
 * has (`lite` leaves layout projection out).
 */
export function AnimatePresence(props: ComponentProps<typeof MotionPresence>) {
  return <MotionPresence presenceAffectsLayout={false} {...props} />;
}
