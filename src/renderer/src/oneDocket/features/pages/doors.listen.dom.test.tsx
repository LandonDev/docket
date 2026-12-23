// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { onModelTestsDoor, useModelTestsMounted } from "../modelTests/door";
import { onAwayHistoryDoor, useAwayHistoryMounted } from "../awayHistory/door";
import { onAsksDoor, useAsksMounted } from "../asks/door";
import { onReviewsDoor, useReviewsMounted } from "../reviews/door";

afterEach(cleanup);

// Pages draws before any of these pages mounts. A row that read its door once, at Pages' first draw, never showed
// in the compiled build (Models was gone from Pages after release 562): each door tells Pages when its page comes.
const doors = [
  ["Models", useModelTestsMounted, onModelTestsDoor],
  ["Away history", useAwayHistoryMounted, onAwayHistoryDoor],
  ["Asks", useAsksMounted, onAsksDoor],
  ["Reviews", useReviewsMounted, onReviewsDoor],
] as const;

it.each(doors)("%s is listed once its page mounts after Pages drew, and leaves with it", (_name, useMounted, on) => {
  function Row() {
    return <span>{useMounted() ? "listed" : "absent"}</span>;
  }
  const { container } = render(<Row />);
  expect(container.textContent).toBe("absent");
  let off = () => {};
  act(() => {
    off = on(() => {});
  });
  expect(container.textContent).toBe("listed");
  act(() => off());
  expect(container.textContent).toBe("absent");
});
