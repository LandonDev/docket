// @vitest-environment jsdom
/**
 * A workspace's design system: the dialog opens on the workspace's value, or empty and filled once from the repo;
 * Save sends the cleaned value; a refusal stands under its part, marks and focuses the field it names and sends
 * nothing; a fill he asks for holds the fields read-only and leaves Cancel live; Remove asks, then sends null. On the
 * page, a key that may not write it reads the words with no button, and a computer out of reach holds the button.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { DesignSystem } from "@server/shared/designSystem";
import type { WorkspaceMeta } from "../lib/tcserver/types";
import { expectModalShape } from "./modalShape.testkit";

const h = vi.hoisted(() => ({ set: vi.fn(), detect: vi.fn(), may: true, held: null as string | null }));

vi.mock("../lib/tcserver/projects", async (real) => ({
  ...(await real<typeof import("../lib/tcserver/projects")>()),
  setWorkspaceDesignSystem: (...args: unknown[]) => h.set(...args),
  detectWorkspaceDesignSystem: (...args: unknown[]) => h.detect(...args),
}));
vi.mock("../lib/settings/computerName", async (real) => ({
  ...(await real<typeof import("../lib/settings/computerName")>()),
  useComputerName: () => ({ name: "the box" }),
}));
vi.mock("../lib/connection/degraded", async (real) => ({
  ...(await real<typeof import("../lib/connection/degraded")>()),
  useHostHeld: () => h.held,
}));
vi.mock("../lib/linkMay", async (real) => ({
  ...(await real<typeof import("../lib/linkMay")>()),
  useLinkMay: () => h.may,
}));

import { DesignSystemDialog, draftOf, problemField, readDraft } from "./DesignSystemDialog";
import { ConfirmHost } from "./ConfirmDialog";
import { DesignSystemSection, designSystemLine } from "../surfaces/settings/Workspace";

const KOBRA: DesignSystem = {
  name: "Kobra on Base UI",
  docs: ["docs/DESIGN.md"],
  addon: "kobra",
  preview: "bun run ui:preview",
  sizes: [
    { name: "Desktop", width: 1280, height: 800 },
    { name: "Phone", width: 390, height: 844 },
  ],
  themes: [
    { name: "Light", scheme: "light" },
    { name: "Dark", scheme: "dark" },
  ],
};
const WS = (designSystem: DesignSystem | null = null): WorkspaceMeta =>
  ({ id: "w", environmentId: "local", name: "temp-code", path: "/x", git: true, createdAt: 1, designSystem }) as WorkspaceMeta;

const flush = () => act(() => new Promise<void>((r) => setTimeout(r, 0)));
// By role: the bones drawn while the first fill reads are hidden from a reader, and may still be fading out.
const library = () => screen.getByRole("textbox", { name: "Library" }) as HTMLInputElement;
const save = () => screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;
const open = (ws: WorkspaceMeta, onClose = vi.fn()) => {
  render(
    <>
      <DesignSystemDialog workspace={ws} onClose={onClose} />
      <ConfirmHost />
    </>,
  );
  return onClose;
};

beforeEach(() => {
  h.set.mockReset().mockResolvedValue(undefined);
  h.detect.mockReset().mockResolvedValue(null);
  h.may = true;
  h.held = null;
});
afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

describe("DesignSystemDialog", () => {
  it("opens filled from the workspace's value, in the one dialog shape, and reads nothing", async () => {
    open(WS(KOBRA));
    await flush();
    expectModalShape(document.querySelector('[data-slot="dialog-content"]')!);
    // Read whole: the body's first line, never a subtitle that may be cut.
    expect(screen.getByText(/^What prototype threads in .+ build from$/).closest("header")).toBeNull();
    expect(library().value).toBe("Kobra on Base UI");
    expect((screen.getByLabelText("Docs") as HTMLTextAreaElement).value).toBe("docs/DESIGN.md");
    expect((screen.getByLabelText("Add-on") as HTMLInputElement).value).toBe("kobra");
    expect((screen.getByLabelText("Preview command") as HTMLInputElement).value).toBe("bun run ui:preview");
    expect(document.querySelectorAll("[data-size-row]")).toHaveLength(2);
    expect((screen.getByLabelText("Phone width") as HTMLInputElement).value).toBe("390");
    expect(document.querySelectorAll("[data-theme-row]")).toHaveLength(2);
    expect(h.detect).not.toHaveBeenCalled();
    expect(save().disabled).toBe(true);
    expect(screen.getByRole("button", { name: "Remove…" })).toBeTruthy();
  });

  it("opens empty, fills once from the repo by itself, and keeps nothing until Save", async () => {
    h.detect.mockResolvedValue({ ...KOBRA, name: "HeroUI", addon: "heroui" });
    open(WS());
    await waitFor(() => expect(library().value).toBe("HeroUI"));
    expect(h.detect).toHaveBeenCalledTimes(1);
    expect(h.detect).toHaveBeenCalledWith("w");
    expect(h.set).not.toHaveBeenCalled();
    expect(save().disabled).toBe(false);
    expect(screen.queryByRole("button", { name: "Remove…" })).toBeNull();
  });

  it("a repo that names none says so in one muted line; a failed read says why in red", async () => {
    open(WS());
    await waitFor(() => expect(document.querySelector("[data-fill-none]")?.textContent).toBe("Nothing in the repo names one"));
    expect(library().value).toBe("");
    h.detect.mockRejectedValue(new Error("no answer in 20s"));
    fireEvent.click(screen.getByRole("button", { name: "Fill from the repo" }));
    await waitFor(() => expect(document.querySelector("[data-fill-failed]")?.textContent).toBe("The box did not answer. Try again."));
  });

  it("Save sends the cleaned value and closes", async () => {
    const onClose = open(WS(KOBRA));
    await flush();
    fireEvent.change(library(), { target: { value: "  Kobra   on Base UI 2 " } });
    fireEvent.change(screen.getByLabelText("Docs"), { target: { value: "./docs/DESIGN.md\n\nsrc/components/README.md" } });
    await act(async () => {
      fireEvent.click(save());
    });
    expect(h.set).toHaveBeenCalledWith("w", { ...KOBRA, name: "Kobra on Base UI 2", docs: ["docs/DESIGN.md", "src/components/README.md"] });
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it("a size out of range is refused under the sizes and sends nothing", async () => {
    open(WS(KOBRA));
    await flush();
    fireEvent.change(screen.getByLabelText("Phone width"), { target: { value: "100" } });
    await act(async () => {
      fireEvent.click(save());
    });
    expect(h.set).not.toHaveBeenCalled();
    const width = screen.getByLabelText("Phone width") as HTMLInputElement;
    expect(screen.getByText("Phone’s width is 240 to 3840.").id).toBe("ds-sizes-problem");
    expect(width.getAttribute("aria-invalid")).toBe("true");
    expect(width.getAttribute("aria-describedby")).toBe("ds-sizes-problem");
    expect(screen.getByLabelText("Phone height").getAttribute("aria-invalid")).toBeNull();
    expect(document.activeElement).toBe(width);
    // Fixing it clears the mark.
    fireEvent.change(width, { target: { value: "390" } });
    expect(width.getAttribute("aria-invalid")).toBeNull();
  });

  it("a theme with no name is refused on that row's name, past a blank row and a repeated name", async () => {
    open(WS(KOBRA));
    await flush();
    const add = () => screen.getByRole("button", { name: /Add theme/ });
    fireEvent.click(add());
    fireEvent.click(add());
    const names = () => screen.getAllByRole("textbox", { name: /^Theme \d name$/ }) as HTMLInputElement[];
    // Row 3 stays blank (dropped); row 4 has a query and no name.
    fireEvent.change(screen.getByLabelText("theme 4 address query"), { target: { value: "theme=sepia" } });
    await act(async () => {
      fireEvent.click(save());
    });
    expect(h.set).not.toHaveBeenCalled();
    expect(screen.getByText("Each theme needs a name.").id).toBe("ds-themes-problem");
    expect(names()[3].getAttribute("aria-invalid")).toBe("true");
    expect(names()[2].getAttribute("aria-invalid")).toBeNull();
    expect(document.activeElement).toBe(names()[3]);
  });

  it("an add-on name past its cap is said under Add-on, which is marked and focused", async () => {
    open(WS(KOBRA));
    await flush();
    const addon = screen.getByLabelText("Add-on") as HTMLInputElement;
    // 30 letters of two bytes each: inside the field's 40 characters, past the 40 bytes kept.
    fireEvent.change(addon, { target: { value: "é".repeat(30) } });
    await act(async () => {
      fireEvent.click(save());
    });
    expect(h.set).not.toHaveBeenCalled();
    expect(screen.getByText("The add-on's name is 40 characters at most.")).toBeTruthy();
    expect(addon.getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe(addon);
  });

  it("shows no placeholder that reads as a value: only the docs path and the query's word", async () => {
    open(WS());
    await waitFor(() => expect(document.querySelector("[data-fill-none]")).not.toBeNull());
    expect(library().placeholder).toBe("");
    expect((screen.getByLabelText("Add-on") as HTMLInputElement).placeholder).toBe("");
    expect((screen.getByLabelText("Preview command") as HTMLInputElement).placeholder).toBe("");
    expect((screen.getByLabelText("Docs") as HTMLTextAreaElement).placeholder).toBe("docs/DESIGN.md");
    expect((screen.getByLabelText("Light address query") as HTMLInputElement).placeholder).toBe("Query");
    expect((screen.getByLabelText("Dark address query") as HTMLInputElement).placeholder).toBe("Query");
  });

  it("a fill he asks for holds the fields read-only, waits Save, and leaves Cancel live", async () => {
    let answer: (ds: DesignSystem | null) => void = () => {};
    h.detect.mockImplementation(() => new Promise((r) => (answer = r)));
    open(WS(KOBRA));
    await flush();
    library().focus();
    fireEvent.click(screen.getByRole("button", { name: "Fill from the repo" }));
    expect(library().readOnly).toBe(true);
    expect((screen.getByLabelText("Phone width") as HTMLInputElement).readOnly).toBe(true);
    fireEvent.change(library(), { target: { value: "Typed during the read" } });
    expect(library().value).toBe("Kobra on Base UI");
    expect(save().disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Cancel" }) as HTMLButtonElement).disabled).toBe(false);
    await act(async () => answer({ ...KOBRA, name: "HeroUI" }));
    expect(library().readOnly).toBe(false);
    expect(library().value).toBe("HeroUI");
    expect(save().disabled).toBe(false);
  });

  it("Cancel during a read closes at once and drops the answer", async () => {
    let answer: (ds: DesignSystem | null) => void = () => {};
    h.detect.mockImplementation(() => new Promise((r) => (answer = r)));
    const onClose = open(WS(KOBRA));
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "Fill from the repo" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    await act(async () => answer(KOBRA));
    expect(screen.queryByText("Discard your changes?")).toBeNull();
  });

  it("a refusal from the host stays in the dialog's red line", async () => {
    h.set.mockRejectedValue(new Error("forbidden: workspace.setDesignSystem needs admin"));
    const onClose = open(WS(KOBRA));
    await flush();
    fireEvent.change(library(), { target: { value: "Kobra" } });
    await act(async () => {
      fireEvent.click(save());
    });
    expect(screen.getByText("This computer's key may not do that on the box.")).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("Remove asks first, then sends null", async () => {
    const onClose = open(WS(KOBRA));
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "Remove…" }));
    const confirm = await screen.findByRole("button", { name: "Remove" });
    expect(screen.getByText("Prototype threads in temp-code stop reading Kobra on Base UI.")).toBeTruthy();
    expect(h.set).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(confirm);
    });
    expect(h.set).toHaveBeenCalledWith("w", null);
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it("Cancel drops an unchanged draft at once and asks before a changed one", async () => {
    const onClose = open(WS(KOBRA));
    await flush();
    fireEvent.change(library(), { target: { value: "Something else" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(await screen.findByText("Discard your changes?")).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    });
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByText("Discard your changes?")).toBeNull());
  });

  it("adds and removes sizes up to four, and a blank row is dropped rather than refused", async () => {
    open(WS(KOBRA));
    await flush();
    const add = () => screen.queryByRole("button", { name: /Add size/ });
    fireEvent.click(add()!);
    fireEvent.click(add()!);
    expect(document.querySelectorAll("[data-size-row]")).toHaveLength(4);
    expect(add()).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Remove Desktop" }));
    expect(document.querySelectorAll("[data-size-row]")).toHaveLength(3);
    await act(async () => {
      fireEvent.click(save());
    });
    expect(h.set).toHaveBeenCalledWith("w", { ...KOBRA, sizes: [{ name: "Phone", width: 390, height: 844 }] });
  });
});

describe("the form's parts", () => {
  it("a blank row is dropped, and a refusal names the draft's own row past a repeated name", () => {
    const draft = draftOf(KOBRA);
    draft.sizes.push({ key: 90, name: " ", width: "", height: "" }, { key: 91, name: "desktop", width: "1", height: "1" }, { key: 92, name: "Wall", width: "9999", height: "800" });
    const read = readDraft(draft);
    expect(read).toEqual({ part: "sizes", key: 92, field: "width", words: "Wall’s width is 240 to 3840." });
    expect(problemField(read as Exclude<typeof read, DesignSystem>)).toBe("sizes:92:width");
    expect(problemField({ part: "addon", words: "x" })).toBe("addon");
    expect(problemField({ part: "sizes", words: "4 sizes at most." })).toBeNull();
  });
});

describe("the workspace page's row", () => {
  it("says the library and what looks are shown at, or None", () => {
    expect(designSystemLine(KOBRA)).toBe("Kobra on Base UI, shown at Desktop and Phone in Light and Dark");
    expect(designSystemLine({ ...KOBRA, sizes: [], themes: [] })).toBe("Kobra on Base UI, shown at Desktop and Phone in Light and Dark");
    expect(designSystemLine(null)).toBe("None");
  });

  it("offers Edit… with one set, Set up… with none", () => {
    const { unmount } = render(<DesignSystemSection workspace={WS(KOBRA)} />);
    expect(screen.getByText("Component library")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Edit…" })).toBeTruthy();
    unmount();
    render(<DesignSystemSection workspace={WS()} />);
    expect(screen.getByText("None")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Set up…" })).toBeTruthy();
  });

  it("holds Edit… with the link's words while the workspace's computer is out of reach", () => {
    h.held = "The box is not connected.";
    render(<DesignSystemSection workspace={WS(KOBRA)} />);
    const edit = screen.getByRole("button", { name: "Edit…" }) as HTMLButtonElement;
    expect(edit.disabled).toBe(true);
    expect(edit.closest("[data-held]")).not.toBeNull();
  });

  it("a key that may not write it reads the words and gets no button", () => {
    h.may = false;
    render(<DesignSystemSection workspace={WS(KOBRA)} />);
    expect(screen.getByText("Kobra on Base UI, shown at Desktop and Phone in Light and Dark")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });
});
