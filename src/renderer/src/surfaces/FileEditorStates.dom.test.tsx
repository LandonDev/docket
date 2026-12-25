import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { EditorOpenError } from "./FileEditor";

describe("the editor's waiting states", () => {
  afterEach(cleanup);

  it("fails as one Empty: the name, why, and Retry", () => {
    const onRetry = vi.fn();
    const { container, getByRole } = render(
      <EditorOpenError name="App.tsx" line="No such file on box." onRetry={onRetry} />,
    );
    expect(container.querySelector('[data-slot="empty-title"]')!.textContent).toBe("Couldn't open App.tsx");
    expect(container.querySelector('[data-slot="empty-description"]')!.textContent).toBe("No such file on box.");
    fireEvent.click(getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledOnce();
  });
});
