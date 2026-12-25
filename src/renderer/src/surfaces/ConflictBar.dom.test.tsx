import { afterEach, describe, expect, it, vi } from "vitest";
import { mountProbe } from "../test/renderProbe";
import { ConflictBar } from "./ConflictBar";

describe("ConflictBar", () => {
  let probe: ReturnType<typeof mountProbe> | null = null;
  afterEach(() => {
    probe?.unmount();
    probe = null;
  });

  const alert = () => probe!.container.querySelector<HTMLElement>('[data-slot="alert"]')!;
  const button = (name: string) =>
    [...probe!.container.querySelectorAll("button")].find((b) => b.textContent === name) ?? null;

  it("offers Restore alone for a deleted file", () => {
    const onReload = vi.fn();
    const onKeep = vi.fn();
    probe = mountProbe(<ConflictBar kind="deleted" onReload={onReload} onKeep={onKeep} />);
    expect(alert().getAttribute("role")).toBe("alert");
    expect(probe.container.textContent).toContain("Deleted on disk");
    expect(probe.container.querySelectorAll("button")).toHaveLength(1);
    expect(button("Reload")).toBeNull();
    button("Restore")!.click();
    expect(onKeep).toHaveBeenCalledTimes(1);
    expect(onReload).not.toHaveBeenCalled();
  });

});
