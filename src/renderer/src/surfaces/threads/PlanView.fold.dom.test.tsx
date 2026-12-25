// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Session } from "../../lib/session";

let doc: string | null = null;
vi.mock("../../hooks/usePlanFile", () => ({ usePlanFile: () => doc }));
let pinned = true;
const pinProjectPlan = vi.fn(async () => {});
vi.mock("../../lib/projectPlan", () => ({
  useProjectPlan: () => ({ pinned, milestones: [{ index: 1, title: "A", done: false }] }),
  loadProjectPlan: vi.fn(),
  pinProjectPlan: (...a: unknown[]) => pinProjectPlan(...(a as [])),
}));
const metas: Record<string, unknown> = {};
const wanted = vi.hoisted(() => [] as unknown[]);
vi.mock("../../lib/tcserver/store", () => ({
  useWanted: (ids: unknown[]) => void wanted.push(...ids),
  sessionStore: {
    onMetaChange: () => () => {},
    metaOf: (id: string) => metas[id] ?? null,
    metas: () => [],
  },
}));
vi.mock("../../lib/tcserver/commands", () => ({ readFile: async () => "" }));
vi.mock("../../lib/tcserver/plans", () => ({ implementPlan: vi.fn() }));
vi.mock("../../chrome/ModelPicker", () => ({ ModelPicker: () => null }));
vi.mock("../../chrome/ModelSettings", () => ({ ModelSettings: () => null }));
vi.mock("../../chrome/AccessPicker", () => ({ AccessPicker: () => null }));
vi.mock("../../chrome/ThreadTune", () => ({ ThreadTune: () => null, normalizeTune: () => undefined, tuneSummary: () => null }));
vi.mock("../../lib/models", () => ({ mergeModelSettings: (_m: unknown, s: unknown) => s, nativeModelId: (m: string) => m, resolveModel: () => null }));
vi.mock("../AgentMarkdown", () => ({ AgentMarkdown: ({ text }: { text: string }) => <pre data-md>{text}</pre> }));
vi.mock("./SplitShell", () => ({
  SplitShell: (p: { board: React.ReactNode; collapsed: boolean; title?: React.ReactNode; detail?: React.ReactNode; actions?: React.ReactNode; onToggleChat: (open: boolean) => void; narrowFold?: boolean }) => (
    <div data-collapsed={String(p.collapsed)} data-narrow-fold={p.narrowFold ? "" : undefined}>
      <header data-view-header>
        <span data-view-title>{p.title}</span>
        <span data-view-detail>{p.detail}</span>
        {p.actions}
      </header>
      {p.board}
      <button type="button" onClick={() => p.onToggleChat(false)}>
        fold
      </button>
      <button type="button" onClick={() => p.onToggleChat(true)}>
        open
      </button>
    </div>
  ),
}));

import { resetChatFolds } from "../../lib/chatFold";
import { PlanView } from "./PlanView";

const session = (over: Partial<Session>): Session =>
  ({
    id: "plan",
    environmentId: "local",
    harness: "claude",
    model: "claude-haiku-5-5",
    modelSettings: {},
    runtimeMode: "ask",
    title: "A plan",
    cwd: "/repo",
    projectId: "p1",
    planPath: "/repo/.temp-code/plan-x.md",
    threadType: "planning",
    status: "running",
    blocks: [],
    ...over,
  }) as unknown as Session;

const props = (s: Session) =>
  ({ session: s, renderChat: () => null, onOpenFile: () => {}, onOpenDiff: () => {} }) as unknown as Parameters<typeof PlanView>[0];

afterEach(() => {
  cleanup();
  resetChatFolds();
});

const collapsed = () => document.querySelector("[data-collapsed]")?.getAttribute("data-collapsed");

describe("PlanView's chat fold", () => {
  it("keeps its board whole in a narrow pane: the shell folds the chat over it", () => {
    doc = "# A plan\n\n## Tasks\n- [ ] one\n";
    render(<PlanView {...props(session({}))} />);
    expect(document.querySelector("[data-narrow-fold]")).not.toBeNull();
  });

  it("survives the view unmounting, as a tab switch does", () => {
    doc = "# A plan\n\n## Tasks\n- [ ] one\n";
    render(<PlanView {...props(session({}))} />);
    expect(collapsed()).toBe("false");
    fireEvent.click(screen.getByRole("button", { name: "fold" }));
    expect(collapsed()).toBe("true");
    cleanup();
    render(<PlanView {...props(session({}))} />);
    expect(collapsed()).toBe("true");
  });

  it("a chat reopened on a settled plan stays open when the file arrives after the remount", () => {
    const text = "# A plan\n\n## Tasks\n- [ ] one\n";
    const settled = session({ status: "idle" });
    // usePlanFile answers null until it has read the file.
    const mount = () => {
      doc = null;
      const view = render(<PlanView {...props(settled)} />);
      doc = text;
      view.rerender(<PlanView {...props({ ...settled } as Session)} />);
    };
    mount();
    expect(collapsed()).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "open" }));
    cleanup();
    mount();
    expect(collapsed()).toBe("false");
  });

});

describe("PlanView's header", () => {
  it("is titled by the plan's # heading, never \"Plan\" twice, and the document starts under it", () => {
    doc = "# Ship the raids\n\nWhy we do it.\n\n## Tasks\n- [ ] one\n- [ ] two\n";
    render(<PlanView {...props(session({ status: "idle" }))} />);
    expect(document.querySelector("[data-view-title]")?.textContent).toBe("Ship the raids");
    const header = document.querySelector("[data-view-header]") as HTMLElement;
    expect(header.textContent).not.toMatch(/Plan.*Plan/);
    const body = [...document.querySelectorAll("[data-md]")].map((e) => e.textContent).join("");
    expect(body).not.toContain("# Ship the raids");
    expect(body).toContain("Why we do it.");
  });

  it("falls back to the thread's title before the plan has a heading", () => {
    doc = "## Tasks\n- [ ] one\n";
    render(<PlanView {...props(session({}))} />);
    expect(document.querySelector("[data-view-title]")?.textContent).toBe("A plan");
  });

});
