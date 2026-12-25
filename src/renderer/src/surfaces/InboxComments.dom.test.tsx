// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * The inbox's comments and its pull request diff on the design system: a
 * comment's facts sit apart by margin (no dots), Reply and the post button
 * are `Button`s, the field is the `Textarea`, and a file's header row is a
 * ghost `Button` that folds its patch.
 */

vi.mock("../lib/native", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/native")>()),
  openUrl: vi.fn(),
}));
vi.mock("./AgentMarkdown", () => ({
  AgentMarkdown: ({ text }: { text: string }) => <div>{text}</div>,
}));

import { InboxComments, InboxCommentForm } from "./InboxComments";

afterEach(cleanup);

const comment = (over: Record<string, unknown> = {}) => ({
  id: "c1",
  kind: "review",
  author: "ana",
  body: "Looks good.",
  createdAt: new Date(Date.now() - 3_600_000).toISOString(),
  url: "",
  state: "APPROVED",
  path: "src/gate.ts",
  line: 12,
  resolved: false,
  threadId: "t1",
  replies: [],
  ...over,
});

describe("the inbox comments", () => {
  it("says a later failed read over a cached empty answer, with Retry", () => {
    const onRetry = vi.fn();
    const view = render(
      <InboxComments thread={{ comments: [], truncated: false }} loading={false} error="gh: HTTP 502" onRetry={onRetry} cwd="/srv/app" provider="github" />,
    );
    expect(view.getByRole("alert").textContent).toBe("Couldn't load the comments");
    expect(view.container.textContent).not.toContain("502");
    fireEvent.click(view.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("keeps the last comments under the failed read's line", () => {
    const view = render(
      <InboxComments thread={{ comments: [comment()], truncated: false }} loading={false} error="boom" onRetry={() => {}} cwd="/srv/app" provider="github" />,
    );
    expect(view.getByRole("alert").textContent).toBe("Couldn't load the comments");
    expect(view.container.textContent).toContain("Looks good.");
  });

  it("lists a comment's facts without dots, the review word in its tone", () => {
    const view = render(
      <InboxComments
        thread={{ comments: [comment()], truncated: true }}
        loading={false}
        error={null}
        cwd="/srv/app"
        provider="github"
      />,
    );
    expect(view.getByRole("heading", { name: "1 comment" })).toBeTruthy();
    expect(view.container.textContent).not.toContain("·");
    expect(view.getByText("Latest shown, more on GitHub")).toBeTruthy();
    expect(view.getByText("src/gate.ts:12").className).not.toContain("text-success");
  });

  it("sets the author apart from one comma run of facts, Reply 8px on, each link a 24px target", () => {
    const view = render(
      <InboxComments
        thread={{ comments: [comment({ url: "https://example.invalid/c1", resolved: true })], truncated: false }}
        loading={false}
        error={null}
        cwd="/srv/app"
        provider="github"
        replyMode="thread"
        onReply={() => {}}
      />,
    );
    const header = view.container.querySelector("article header")!;
    // 4px from the author to the facts, never facts set apart by space alone.
    expect(header.className.split(/\s+/)).toContain("gap-x-1");
    expect(header.className).not.toContain("gap-x-3");
    const facts = header.querySelector('[data-slot="facts"]')!;
    const parts = [...facts.children].map((part) => part.textContent);
    expect(parts.slice(0, 3)).toEqual(["Approved", "src/gate.ts:12", "Resolved"]);
    expect(parts[3]).toMatch(/ago/);
    const reply = view.getByRole("button", { name: "Reply" });
    expect(reply.className.split(/\s+/)).toContain("ms-1");
    // Reply and the time link reach 4px past their 16px line, above and below.
    for (const link of [reply, view.getByRole("button", { name: /ago/ })]) expect(link.className).toContain("after:-inset-y-1");
    // The face 8px from its name.
    expect(header.querySelector('[data-slot="avatar"]')!.parentElement!.className.split(/\s+/)).toContain("gap-2");
  });

  it("offers Reply as a button that names the comment", () => {
    const onReply = vi.fn();
    const view = render(
      <InboxComments
        thread={{ comments: [comment()], truncated: false }}
        loading={false}
        error={null}
        cwd="/srv/app"
        provider="github"
        replyMode="thread"
        onReply={onReply}
      />,
    );
    const reply = view.getByRole("button", { name: "Reply" });
    expect(reply.getAttribute("data-slot")).toBe("button");
    fireEvent.click(reply);
    expect(onReply).toHaveBeenCalledWith({ id: "c1", author: "ana", threadId: "t1" });
  });

  it("posts on ⌘↩ from the field and shows a spinner while it posts", async () => {
    let finish = () => {};
    const onSubmit = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    const props = { replyTo: null, error: null, onCancelReply: () => {}, onSubmit };
    const view = render(<InboxCommentForm {...props} posting={false} />);
    const field = view.getByRole("textbox", { name: "Comment" });
    expect(field.getAttribute("data-slot")).toBe("textarea");
    const post = view.getByRole("button", { name: "Comment" });
    expect((post as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(field, { target: { value: "Ship it" } });
    expect((post as HTMLButtonElement).disabled).toBe(false);
    fireEvent.keyDown(field, { key: "Enter", metaKey: true });
    expect(onSubmit).toHaveBeenCalledWith("Ship it");
    view.rerender(<InboxCommentForm {...props} posting />);
    const posting = view.getByRole("button", { name: /Posting/ });
    expect(posting.querySelector('[data-slot="spinner"]')).not.toBeNull();
    await act(async () => finish());
  });

  it("says a failed post in plain words", () => {
    const view = render(<InboxCommentForm replyTo={null} posting={false} error="GraphQL: Resource not accessible by integration" onCancelReply={() => {}} onSubmit={vi.fn()} />);
    expect(view.getByRole("alert").textContent).toBe("Couldn't post the comment");
    expect(view.container.textContent).not.toContain("GraphQL");
  });
});
