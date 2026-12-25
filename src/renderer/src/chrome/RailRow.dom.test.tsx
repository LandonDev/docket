// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Inbox, MoreHorizontal, Pin, Plus } from "./icons";
import { RailHeading, RailRow } from "./RailRow";

afterEach(cleanup);

describe("RailRow", () => {
  it("draws the glyph slot only for a row with an icon or a glyph", () => {
    render(<RailRow label="alpha" />);
    const bare = screen.getByRole("button", { name: "alpha" });
    expect(bare.querySelector("span[aria-hidden]")).toBeNull();
    cleanup();
    render(<RailRow icon={Inbox} label="Inbox" />);
    expect(screen.getByRole("button", { name: "Inbox" }).querySelector("span[aria-hidden]")).not.toBeNull();
  });

  it("shows two hover actions in order over the trailing slot, and their presses never reach the row", () => {
    const onRowDown = vi.fn();
    const onRowClick = vi.fn();
    const onPin = vi.fn();
    const onMenu = vi.fn();
    const { container } = render(
      <RailRow
        icon={Inbox}
        label="alpha"
        trailing={<span>mark</span>}
        onClick={onRowClick}
        onPointerDown={onRowDown}
        hoverActions={[
          { label: "Pin workspace", icon: Pin, onClick: onPin },
          { label: "Workspace options", icon: MoreHorizontal, onClick: onMenu, menu: true },
        ]}
      />,
    );
    const trailing = container.querySelector("[data-rail-trailing]")!;
    expect(trailing.className).toContain("group-hover/row:opacity-0");
    expect(trailing.className).toContain("min-w-11");
    // A pointer sweeping down the rail flashes nothing: hover waits, focus does not.
    expect(trailing.className).toContain("group-hover/row:delay-(--delay-hover)");
    // Keyboard focus shows them at once; a mouse click does not hold them.
    expect(trailing.className).toContain("group-has-focus-visible/row:delay-(--dur-instant)");
    expect(trailing.className).not.toContain("focus-within");
    const pin = screen.getByRole("button", { name: "Pin workspace" });
    const menu = screen.getByRole("button", { name: "Workspace options" });
    expect(pin.compareDocumentPosition(menu) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(menu.getAttribute("aria-haspopup")).toBe("menu");
    for (const action of [pin, menu]) {
      expect(action.hasAttribute("data-no-drag")).toBe(true);
      // The fade rides a wrapper, so the button keeps its own hover fill.
      const reveal = action.closest("[data-rail-reveal]")!;
      expect(reveal.className).toContain("group-hover/row:opacity-100");
      expect(reveal.className).toContain("group-has-focus-visible/row:opacity-100");
      expect(reveal.className).toContain("group-hover/row:delay-(--delay-hover)");
      expect(reveal.className).toContain("group-has-focus-visible/row:delay-(--dur-instant)");
      expect(action.className).not.toContain("transition-opacity");
      expect(action.className).toContain("size-6");
      fireEvent.pointerDown(action, { button: 0 });
      fireEvent.click(action);
    }
    expect(onPin).toHaveBeenCalledOnce();
    expect(onMenu).toHaveBeenCalledOnce();
    expect(onRowDown).not.toHaveBeenCalled();
    expect(onRowClick).not.toHaveBeenCalled();
    expect(container.querySelector("[title]")).toBeNull();
  });

  it("draws at most two hover actions", () => {
    render(
      <RailRow
        label="alpha"
        hoverActions={[
          { label: "One", icon: Pin, onClick: () => {} },
          { label: "Two", icon: Pin, onClick: () => {} },
          { label: "Three", icon: Pin, onClick: () => {} },
        ]}
      />,
    );
    expect(screen.queryByRole("button", { name: "Three" })).toBeNull();
  });

  it("an interactive trailing control stays shown, the hover actions over the button's end right before it", () => {
    const { container } = render(
      <RailRow
        surface="group"
        icon={Inbox}
        label="alpha"
        trailingInteractive
        trailing={<button type="button">chip</button>}
        hoverActions={[{ label: "Workspace options", icon: MoreHorizontal, onClick: () => {} }]}
      />,
    );
    const slot = container.querySelector("[data-rail-trailing]")!;
    expect(slot.className).not.toContain("group-hover/row:opacity-0");
    const action = screen.getByRole("button", { name: "Workspace options" });
    // Not in the line: over the row's button, anchored before the control.
    expect(slot.contains(action)).toBe(false);
    const overlay = action.closest("[data-rail-actions]")!;
    expect(overlay.className).toContain("absolute");
    // Inset by the focus ring's width (2px, inset 2px from the row's edge),
    // so a focused row's ring is never covered at its end.
    expect(overlay.className).toContain("inset-y-0.5");
    expect(overlay.className).toContain("right-0.5");
    expect(overlay.className).not.toMatch(/(^| )(right-0|inset-y-0)( |$)/);
    expect(overlay.parentElement!.hasAttribute("data-rail-anchor")).toBe(true);
    expect(overlay.parentElement!.nextElementSibling).toBe(slot);
    // One reveal for the pair: it waits, fades, and takes no pointer until it shows.
    expect(overlay.className).toMatch(/(^| )opacity-0( |$)/);
    expect(overlay.className).toContain("group-hover/row:opacity-100");
    expect(overlay.className).toContain("group-hover/row:delay-(--delay-hover)");
    expect(overlay.className).toContain("pointer-events-none");
    expect(overlay.className).toContain("group-hover/row:pointer-events-auto");
    // On the row's own fill, its first 12px fading the name out under it.
    expect(overlay.className).toContain("group-hover/row:bg-sidebar-group-hover");
    expect(overlay.className).toContain("[mask-image:linear-gradient(to_right,transparent,var(--foreground)_12px)]");
    expect(screen.getByRole("button", { name: "chip" }).compareDocumentPosition(action) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
  });

  it("a plain mark beside an interactive control stays in the name's line and fades as the actions cover it: nothing reflows", () => {
    const actions = [
      { label: "Pin workspace", icon: Pin, onClick: () => {} },
      { label: "Workspace options", icon: MoreHorizontal, onClick: () => {} },
    ];
    const { container } = render(
      <RailRow
        surface="group"
        selected
        label="a long workspace name"
        trailingInteractive
        trailing={<button type="button">chip</button>}
        trailingYield={<span>+212 −48</span>}
        hoverActions={actions}
      />,
    );
    const mark = container.querySelector("[data-rail-yield]")!;
    expect(mark.textContent).toBe("+212 −48");
    expect(screen.getByRole("button", { name: /^a long workspace name/ }).contains(mark)).toBe(true);
    expect(mark.className).toContain("group-hover/row:opacity-0");
    expect(mark.className).toContain("group-hover/row:delay-(--delay-hover)");
    expect(mark.className).toContain("group-has-[[data-rail-action][aria-expanded=true]]/row:opacity-0");
    // A selected row's overlay takes the selected fill on hover too.
    expect(container.querySelector("[data-rail-actions]")!.className).toContain("group-hover/row:bg-sidebar-group-selected");
    // Nothing in the row toggles its display on hover or focus, and no slot is reserved.
    expect(container.innerHTML).not.toMatch(/group-(hover|has-focus-visible)\/row:(hidden|inline-flex|flex|block)/);
    expect(container.querySelector("[data-rail-trailing]")!.className).not.toMatch(/min-w-/);
  });

  it("an open action menu keeps the mark under it hidden, so the two never draw over each other", () => {
    const { container } = render(
      <RailRow
        label="alpha"
        trailing={<span>mark</span>}
        hoverActions={[{ label: "Workspace options", icon: MoreHorizontal, onClick: () => {}, menu: true, expanded: true }]}
      />,
    );
    const trailing = container.querySelector("[data-rail-trailing]")!;
    expect(trailing.className).toContain("group-has-[[data-rail-action][aria-expanded=true]]/row:opacity-0");
    const action = screen.getByRole("button", { name: "Workspace options" });
    expect(action.hasAttribute("data-rail-action")).toBe(true);
    expect(action.getAttribute("aria-expanded")).toBe("true");
    expect(action.closest("[data-rail-reveal]")!.className).toContain("opacity-100");
  });

});

describe("RailHeading", () => {
  it("is sentence case 12px muted with one always-visible action", () => {
    const onAdd = vi.fn();
    render(<RailHeading action={{ label: "Add workspace", icon: Plus, onClick: onAdd }}>Workspaces</RailHeading>);
    const heading = screen.getByText("Workspaces");
    expect(heading.className).toContain("text-xs");
    expect(heading.className).not.toContain("uppercase");
    fireEvent.click(screen.getByRole("button", { name: "Add workspace" }));
    expect(onAdd).toHaveBeenCalledOnce();
  });
});
