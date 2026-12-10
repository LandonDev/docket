// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { memo } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { TurnStateProvider, useTurnState, type TurnSession } from "./turnState";

afterEach(cleanup);

const turn = (status: string) => ({ status, busy: status === "running", blocks: [] }) as unknown as TurnSession;

describe("the turn state below a transcript", () => {
  it("reaches a reader behind a memoized row on the first paint and on each push, and leaves the rows between alone", () => {
    let between = 0;
    function Reader() {
      return <span data-testid="status">{useTurnState()?.status ?? "none"}</span>;
    }
    // A transcript row: memoized, its own props never move on a push.
    const Row = memo(function Row() {
      between++;
      return <Reader />;
    });
    const view = (value: TurnSession | null) => (
      <TurnStateProvider value={value}>
        <Row />
      </TurnStateProvider>
    );
    const { getByTestId, rerender } = render(view(turn("running")));
    expect(getByTestId("status").textContent).toBe("running");
    rerender(view(turn("running")));
    rerender(view(turn("paused")));
    expect(getByTestId("status").textContent).toBe("paused");
    rerender(view(null));
    expect(getByTestId("status").textContent).toBe("none");
    expect(between).toBe(1);
  });

  it("reads as no turn outside a transcript", () => {
    function Reader() {
      return <span data-testid="status">{useTurnState()?.status ?? "none"}</span>;
    }
    expect(render(<Reader />).getByTestId("status").textContent).toBe("none");
  });
});
