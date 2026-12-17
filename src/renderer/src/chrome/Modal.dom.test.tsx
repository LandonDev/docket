// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ConfirmDialog, ConfirmHost, DialogFooter, confirmAction } from "./ConfirmDialog";
import { Modal, ModalBody } from "./Modal";
import { Button } from "../components/ui/button";

afterEach(cleanup);

describe("Modal", () => {
  it("names the dialog, its description and the close action", () => {
    render(
      <Modal title="Example" description="A reusable shell" onClose={vi.fn()}>
        Body
      </Modal>,
    );
    const dialog = screen.getByRole("dialog");
    expect(dialog.getAttribute("data-slot")).toBe("dialog-content");
    expect(dialog.textContent).toContain("Example");
    expect(dialog.textContent).toContain("A reusable shell");
    expect(dialog.textContent).toContain("Body");
    expect(screen.getByRole("button", { name: "Close" })).toBeTruthy();
  });

  it("opens keyboard pickers immediately and names their close action", async () => {
    const close = vi.fn();
    render(
      <Modal title="Chats" instant closeLabel="Close search" onClose={close}>
        <ModalBody>Results</ModalBody>
      </Modal>,
    );
    const dialog = screen.getByRole("dialog", { name: "Chats" });
    expect(dialog.classList.contains("starting:opacity-100")).toBe(true);
    expect(dialog.classList.contains("starting:scale-100")).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Close search" }));
    await waitFor(() => expect(close).toHaveBeenCalledOnce());
  });

  it("keeps a subtitle on one line: the merge drops the base's text-pretty, which would set wrapping back over truncate (END-SWEEP E2)", () => {
    render(
      <Modal title="Design system" description="What prototype threads in a workspace with a long name build from" onClose={vi.fn()}>
        Body
      </Modal>,
    );
    const line = screen.getByText("What prototype threads in a workspace with a long name build from");
    const classes = line.className.split(/\s+/);
    expect(line.getAttribute("data-slot")).toBe("dialog-description");
    expect(classes).toEqual(expect.arrayContaining(["truncate", "text-nowrap", "text-xs"]));
    expect(classes).not.toContain("text-pretty");
  });

  it("puts Cancel and the verb in one group that wraps whole, so a full row never leaves the verb alone under Cancel", () => {
    render(
      <Modal title="Example" onClose={vi.fn()}>
        <DialogFooter onCancel={vi.fn()} confirmLabel="Save" start={<Button variant="ghost" size="sm">Clear</Button>} note="Saved on the box" />
      </Modal>,
    );
    const footer = screen.getByRole("button", { name: "Save" }).closest<HTMLElement>("[data-slot=dialog-footer]")!;
    const verbs = footer.querySelector<HTMLElement>(":scope > [data-footer-verbs]")!;
    expect([...verbs.querySelectorAll(":scope > button")].map((b) => b.textContent)).toEqual(["Cancel", "Save"]);
    expect(verbs.className.split(/\s+/)).toEqual(expect.arrayContaining(["ms-auto", "flex", "flex-wrap", "justify-end"]));
    // The start keeps the first line; its leading ghost sits on the body's text edge, its 10px padding hung outside.
    const start = footer.querySelector<HTMLElement>(":scope > [data-footer-start]")!;
    expect(start.contains(screen.getByRole("button", { name: "Clear" }))).toBe(true);
    expect(start.className).toContain("[&>[data-variant=ghost]:first-child]:-ms-2.5");
  });

  it("insets its header, body and footer 20px from the dialog's edge", () => {
    render(
      <Modal title="Example" onClose={vi.fn()}>
        <ModalBody data-testid="body">Body</ModalBody>
        <DialogFooter onCancel={vi.fn()} confirmLabel="Save" />
      </Modal>,
    );
    const dialog = screen.getByRole("dialog");
    const header = dialog.querySelector("header")!;
    expect(header.className).toContain("px-5");
    expect(header.className).toContain("pt-5");
    expect(screen.getByTestId("body").className).toContain("px-5");
    const footer = screen.getByRole("button", { name: "Save" }).closest<HTMLElement>("[data-slot=dialog-footer]")!;
    expect(footer.className).toContain("px-5");
    // 20px under the buttons, as ui/dialog's own footer sits.
    expect(footer.className).toContain("pb-5");
    expect(footer.className).toContain("pt-4");
    // The close's centre sits on the 24px title line: 20px inset, 2px back up.
    expect(screen.getByRole("button", { name: "Close" }).className).toContain("-mt-0.5");
  });

  it("enters on the dialog's motion: 240ms in, 120ms out", () => {
    render(
      <Modal title="Example" onClose={vi.fn()}>
        Body
      </Modal>,
    );
    const classes = screen.getByRole("dialog").className;
    expect(classes).toContain("duration-(--dur-slow)");
    expect(classes).toContain("data-ending-style:duration-(--dur-fast)");
    expect(classes).toContain("starting:translate-y-[calc(-50%+4px)]");
  });

  it("closes from the close button and from Escape, after its exit", async () => {
    const onClose = vi.fn();
    render(
      <Modal title="Example" onClose={onClose}>
        Body
      </Modal>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));

    cleanup();
    const onEscape = vi.fn();
    render(
      <Modal title="Example" onClose={onEscape}>
        Body
      </Modal>,
    );
    fireEvent.keyDown(document.body, { key: "Escape" });
    await waitFor(() => expect(onEscape).toHaveBeenCalledTimes(1));
  });

  it("hands initialFocus to the popup", async () => {
    function WithField() {
      const field = useRef<HTMLInputElement>(null);
      return (
        <Modal title="Rename" onClose={vi.fn()} initialFocus={field}>
          <input ref={field} aria-label="Name" />
        </Modal>
      );
    }
    render(<WithField />);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText("Name")));
  });

  it("opens on its confirm when it has no field, never on its close", async () => {
    render(
      <Modal title="Add workspace" onClose={vi.fn()}>
        <ModalBody>Body</ModalBody>
        <DialogFooter onCancel={vi.fn()} confirmLabel="Add" onConfirm={vi.fn()} />
      </Modal>,
    );
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Add" })));
  });

  it("opens on Cancel when the confirm is destructive or disabled", async () => {
    render(
      <Modal title="Delete" onClose={vi.fn()}>
        <DialogFooter onCancel={vi.fn()} confirmLabel="Delete" danger onConfirm={vi.fn()} />
      </Modal>,
    );
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Cancel" })));
    cleanup();
    render(
      <Modal title="Save" onClose={vi.fn()}>
        <DialogFooter onCancel={vi.fn()} confirmLabel="Save" disabled onConfirm={vi.fn()} />
      </Modal>,
    );
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Cancel" })));
  });

  it("opens on its first text field ahead of the footer", async () => {
    render(
      <Modal title="Rename" onClose={vi.fn()}>
        <ModalBody>
          <input type="checkbox" aria-label="Also" />
          <input aria-label="Title" />
        </ModalBody>
        <DialogFooter onCancel={vi.fn()} confirmLabel="Save" onConfirm={vi.fn()} />
      </Modal>,
    );
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText("Title")));
  });

  it("waits while busy", async () => {
    const onClose = vi.fn();
    render(
      <Modal title="Example" busy onClose={onClose}>
        Body
      </Modal>,
    );
    expect((screen.getByRole("button", { name: "Close" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.keyDown(document.body, { key: "Escape" });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("runs a footer's Cancel after the exit", async () => {
    const onClose = vi.fn();
    const onCancel = vi.fn();
    render(
      <Modal title="Example" onClose={onClose}>
        <DialogFooter onCancel={onCancel} confirmLabel="Save" onConfirm={vi.fn()} />
      </Modal>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(onCancel).toHaveBeenCalledTimes(1));
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("ConfirmDialog", () => {
  it("is an alert dialog with the verb in the button kit", () => {
    render(<ConfirmDialog title="Delete it?" body="Gone for good." confirmLabel="Delete" danger onCancel={vi.fn()} onConfirm={vi.fn()} onDone={vi.fn()} />);
    const dialog = screen.getByRole("alertdialog");
    expect(dialog.textContent).toContain("Gone for good.");
    expect(screen.getByRole("button", { name: "Delete" }).getAttribute("data-variant")).toBe("destructive");
  });

  it("shows a rejected confirm inline and stays open", async () => {
    render(
      <ConfirmDialog
        title="Delete it?"
        body="Gone for good."
        confirmLabel="Delete"
        onCancel={vi.fn()}
        onConfirm={() => Promise.reject(new Error("disk full"))}
        onDone={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    // The dialog's one red-line wording (lib/dialogErrorWords.ts): a plain first word is raised.
    expect(await screen.findByText("Disk full")).toBeTruthy();
    expect(screen.getByRole("alertdialog")).toBeTruthy();
  });
});

describe("confirmAction", () => {
  it("resolves true on the verb and false on Cancel, one request at a time", async () => {
    render(<ConfirmHost />);
    let first!: Promise<boolean>;
    let second!: Promise<boolean>;
    act(() => {
      first = confirmAction({ title: "Close this tab?", action: "Close", danger: true });
      second = confirmAction({ title: "Delete “notes.md”?", action: "Delete", danger: true });
    });
    expect(screen.getByRole("alertdialog").textContent).toContain("Close this tab?");
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await expect(first).resolves.toBe(true);

    // The first leaves after its exit; then the next request shows.
    await waitFor(() => expect(screen.getByRole("alertdialog").textContent).toContain("Delete “notes.md”?"));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await expect(second).resolves.toBe(false);
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  });
});
