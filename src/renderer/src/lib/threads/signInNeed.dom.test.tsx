// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { signInNeed, useSignInNeed } from "./signInNeed";

function Probe({ id }: { id: string }) {
  return <i data-testid="probe">{useSignInNeed(id) ? "waits" : "none"}</i>;
}

afterEach(() => {
  cleanup();
  signInNeed.set([]);
});

describe("a sign-in as a thread's need", () => {
  it("holds while his card waits for that thread, and goes when it ends", () => {
    const view = render(<Probe id="t1" />);
    expect(view.getByTestId("probe").textContent).toBe("none");
    act(() => signInNeed.set(["t1"]));
    expect(view.getByTestId("probe").textContent).toBe("waits");
    act(() => signInNeed.set(["t2"]));
    expect(view.getByTestId("probe").textContent).toBe("none");
  });
});
