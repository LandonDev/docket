import type { ComponentProps, ComponentType } from "react";
import { LazyMotion, domAnimation, m } from "motion/react";

/**
 * motion's elements with animation, exit and the hover, tap and focus
 * gestures, but not drag or layout projection: no element of ours uses
 * either, and `motion.*` from motion/react carried both into the first
 * paint (some 150 kB). Each element brings its own `LazyMotion`, so it
 * animates in any root, preview or test with nothing wrapped around it.
 */
function lite<C extends ComponentType<any>>(Element: C) {
  return function LiteMotion(props: ComponentProps<C>) {
    return (
      <LazyMotion features={domAnimation}>
        <Element {...props} />
      </LazyMotion>
    );
  };
}

export const motion = { div: lite(m.div), span: lite(m.span), img: lite(m.img) };
