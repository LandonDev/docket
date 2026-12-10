// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { m, useIsPresent } from "motion/react";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { memo, Profiler, useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { AnimatePresence, MotionRoot, motion } from "./lite";

afterEach(cleanup);

describe("motion's contexts hold while a parent renders", () => {
  it("an element below the root hands no new features, so a motion element under a kept row renders once", () => {
    let commits = 0;
    // A kept row with a motion element in it: it reads the features' context.
    const Row = memo(function Row() {
      return (
        <Profiler id="row" onRender={() => commits++}>
          <m.span />
        </Profiler>
      );
    });
    let tickTo: (tick: number) => void = () => {};
    // The root renders once, as in main.tsx; a parent below it renders on each push.
    function Parent() {
      const [tick, setTick] = useState(0);
      tickTo = setTick;
      return (
        <motion.div data-tick={tick}>
          <Row />
        </motion.div>
      );
    }
    const { container } = render(
      <MotionRoot>
        <Parent />
      </MotionRoot>,
    );
    for (let tick = 1; tick <= 5; tick++) act(() => tickTo(tick));
    expect(container.querySelector("div")?.dataset.tick).toBe("5");
    expect(commits).toBe(1);
  });

  it("a present child renders once while its parent renders, and hears when it leaves", () => {
    const seen: boolean[] = [];
    const Child = memo(function Child() {
      seen.push(useIsPresent());
      return <m.span />;
    });
    const view = (tick: number, shown = true) => (
      <div data-tick={tick}>
        <AnimatePresence>{shown ? <Child key="child" /> : null}</AnimatePresence>
      </div>
    );
    const { rerender } = render(view(0));
    for (let tick = 1; tick <= 5; tick++) rerender(view(tick));
    expect(seen).toEqual([true]);
    rerender(view(6, false));
    expect(seen.at(-1)).toBe(false);
  });
});

// motion's own presence and features hand a new context on every render (lite.tsx), so nothing else imports them.
it("leaves motion's AnimatePresence and LazyMotion to lite.tsx", () => {
  const src = join(__dirname, "..");
  const OWN = /import\s*\{[^}]*\b(AnimatePresence|LazyMotion)\b[^}]*\}\s*from\s*['"](motion\/react|framer-motion)['"]/;
  const found = readdirSync(src, { recursive: true, encoding: "utf8" })
    .filter((file) => /\.tsx?$/.test(file) && !file.includes(".test.") && file !== join("motion", "lite.tsx"))
    .filter((file) => OWN.test(readFileSync(join(src, file), "utf8")));
  expect(found, "import { AnimatePresence } from '@renderer/motion/lite'").toEqual([]);
});
