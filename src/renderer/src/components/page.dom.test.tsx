// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Page, PageActions, PageError, PageRow, PageRowsSkeleton, PageSection } from "./page";
import { SettingSwitch } from "./setting-switch";
import { Button } from "./ui/button";

afterEach(cleanup);

describe("Page", () => {
  it("has one page title and section headings under it", () => {
    render(
      <Page title="General" description="How the app behaves.">
        <PageSection title="Transcript">
          <PageRow title="Zen mode" />
        </PageSection>
      </Page>,
    );
    expect(screen.getAllByRole("heading", { level: 1 }).map((h) => h.textContent)).toEqual(["General"]);
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("Transcript");
    expect(screen.getByText("How the app behaves.")).toBeTruthy();
  });

  it("puts the actions on the title line", () => {
    render(
      <Page title="Accounts" actions={<Button>Add</Button>}>
        <PageSection>
          <PageRow title="One" />
        </PageSection>
      </Page>,
    );
    const header = screen.getByRole("heading", { level: 1 }).closest("header");
    expect(header?.contains(screen.getByRole("button", { name: "Add" }))).toBe(true);
  });
});

describe("PageSection", () => {
  it("passes data attributes and native props to its section", () => {
    const onClick = vi.fn();
    render(<PageSection title="Hosts" data-host="local" id="hosts" onClick={onClick}><PageRow title="Host" /></PageSection>);
    const section = screen.getByRole("region", { name: "Hosts" });
    expect(section.dataset.host).toBe("local");
    expect(section.id).toBe("hosts");
    fireEvent.click(section);
    expect(onClick).toHaveBeenCalledOnce();
  });

  it("is a region named by its heading, with its action beside it", () => {
    render(
      <PageSection title="Plans" action={<Button variant="ghost" size="sm">Reset</Button>}>
        <PageRow title="Auto start" />
      </PageSection>,
    );
    const region = screen.getByRole("region", { name: "Plans" });
    expect(region.contains(screen.getByRole("button", { name: "Reset" }))).toBe(true);
  });
});

describe("PageRow", () => {
  it("passes data attributes and native props to its row", () => {
    const onClick = vi.fn();
    render(<PageRow title="Host" data-host="local" id="host" onClick={onClick} />);
    const row = screen.getByText("Host").closest<HTMLElement>("[data-slot=page-row]")!;
    expect(row.dataset.host).toBe("local");
    expect(row.id).toBe("host");
    fireEvent.click(row);
    expect(onClick).toHaveBeenCalledOnce();
  });

  it("never clamps a description, so its later lines stay readable", () => {
    render(
      <PageRow
        title="Codex"
        description={
          <>
            <span className="block">codex-cli 0.162.1</span>
            <span className="block">/usr/bin/codex</span>
            <span className="block">Login expired</span>
          </>
        }
      />,
    );
    const description = screen.getByText("Login expired").closest("[data-slot=item-description]");
    expect(description?.tagName).toBe("DIV");
    expect(description?.className).toContain("line-clamp-none");
  });

  it("holds rows in their shape while a section loads", () => {
    render(<PageRowsSkeleton rows={3} />);
    expect(screen.getByLabelText("Loading").getAttribute("aria-busy")).toBe("true");
    expect(document.querySelectorAll("[data-slot=page-row-skeleton]")).toHaveLength(3);
  });

  it("takes each row's own shape, with a hairline between neighbours as PageRow draws", () => {
    render(<PageRowsSkeleton rows={[{ description: true }, { control: "switch" }, { control: "none", media: true }]} />);
    const rows = [...document.querySelectorAll<HTMLElement>("[data-slot=page-row-skeleton]")];
    expect(rows.map((r) => r.dataset.control)).toEqual(["select", "switch", "none"]);
    expect(rows[0].querySelectorAll("[data-slot=item-description]")).toHaveLength(1);
    expect(rows[1].querySelectorAll("[data-slot=item-description]")).toHaveLength(0);
    expect(rows[2].querySelector("[data-skeleton-control]")).toBeNull();
    expect(rows[2].querySelector(".size-4")).toBeTruthy();
    for (const r of rows) expect(r.className).toContain("[[data-slot=page-row-skeleton]+&]:border-border");
  });
});

describe("PageError and PageEmpty", () => {
  it("ends its line with an untitled section's Retry, so no blank heading line holds the button", () => {
    const retry = vi.fn();
    const { container } = render(
      <PageSection>
        <PageError
          action={
            <Button variant="ghost" size="sm" onClick={retry}>
              Retry
            </Button>
          }
        >
          The host did not answer
        </PageError>
      </PageSection>,
    );
    // No heading line at all.
    expect(container.querySelector("section > .h-5")).toBeNull();
    const line = container.querySelector<HTMLElement>("[data-slot=page-error-line]")!;
    expect(line.className).toContain("py-3");
    expect(screen.getByRole("alert").textContent).toBe("The host did not answer");
    // Error first, Retry at the line's end.
    expect(line.lastElementChild!.textContent).toBe("Retry");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(retry).toHaveBeenCalledOnce();
  });

});

describe("a wide row", () => {
  it("puts its control on its own line under the words below 480px of page content, the error under the field", () => {
    render(
      <Page title="Hosts">
        <PageSection title="This Mac">
          <PageRow title="Public origin" description="Pairing links start with this." error="Not a URL" wide>
            <input aria-label="Public origin" />
          </PageRow>
        </PageSection>
      </Page>,
    );
    // The page's content is the container the row asks.
    expect(document.querySelector("[data-slot=page] > div.mt-6")!.className).toContain("@container/page");
    const row = document.querySelector<HTMLElement>("[data-slot=page-row][data-wide]")!;
    expect(row.className).toContain("@max-[30rem]/page:grid-cols-1");
    const [content, control, error] = [...row.children] as HTMLElement[];
    expect(content.textContent).toBe("Public originPairing links start with this.");
    // The field 8px under the words, the error 4px under the field, in that order.
    expect(control.className).toContain("@max-[30rem]/page:row-start-2");
    expect(control.className).toContain("@max-[30rem]/page:mt-1.5");
    expect(error.textContent).toBe("Not a URL");
    expect(error.className).toContain("@max-[30rem]/page:row-start-3");
    expect(error.className).toContain("text-destructive");
  });

});

describe("the title line's slot", () => {
  it("takes PageActions from anywhere inside the page onto the title line", () => {
    render(
      <Page title="Add-ons">
        <PageSection>
          <PageActions>
            <Button variant="ghost" size="sm">
              Add…
            </Button>
          </PageActions>
          <PageRow title="github" />
        </PageSection>
      </Page>,
    );
    const slot = document.querySelector<HTMLElement>("[data-slot=page-actions]")!;
    expect(slot.closest("header")).toBe(screen.getByRole("heading", { level: 1 }).closest("header"));
    expect(slot.contains(screen.getByRole("button", { name: "Add…" }))).toBe(true);
    // The 28px button overhangs the 24px title line by 2px each side.
    expect(slot.className).toContain("[&>[data-slot=button]]:-my-0.5");
  });

  it("renders nothing outside a Page", () => {
    const { container } = render(
      <PageActions>
        <Button>Add…</Button>
      </PageActions>,
    );
    expect(container.innerHTML).toBe("");
    expect(screen.queryByRole("button")).toBeNull();
  });

});

describe("a row that opens", () => {
  it("lays an open control named openLabel over the row, and its switch never opens it", () => {
    const onOpen = vi.fn();
    const onChange = vi.fn();
    render(
      <PageSection>
        <PageRow title="first" />
        <PageRow title="github" description="Connected" onOpen={onOpen} openLabel="Edit github">
          <SettingSwitch label="github" on onChange={onChange} />
        </PageRow>
      </PageSection>,
    );
    const open = screen.getByRole("button", { name: "Edit github" });
    expect(open.hasAttribute("data-row-open")).toBe(true);
    fireEvent.click(open);
    expect(onOpen).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("switch", { name: "github" }));
    expect(onChange).toHaveBeenCalledWith(false);
    expect(onOpen).toHaveBeenCalledOnce();
    // The hairline stays on the outer row, at the column's width; the box hovers 8px past the words.
    const row = open.closest<HTMLElement>("[data-slot=page-row]")!;
    expect(row.dataset.opens).toBe("");
    expect(row.className).toContain("[[data-slot=page-row]+&]:border-border");
    expect(open.parentElement!.className).toContain("-mx-2");
    expect(open.parentElement!.className).toContain("hover:bg-foreground/5");
  });

  it("turns the open control and its hover off with openDisabled", () => {
    const onOpen = vi.fn();
    render(<PageRow title="github" onOpen={onOpen} openLabel="Edit github" openDisabled />);
    const open = screen.getByRole("button", { name: "Edit github" }) as HTMLButtonElement;
    expect(open.disabled).toBe(true);
    expect(open.parentElement!.className).not.toContain("hover:bg-foreground/5");
  });
});
