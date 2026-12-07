import { describe, expect, it } from "vitest";
import type { MenuRow } from "../../../chrome/menuRows";
import { EACH_FIELD, ORDER_ANOTHER, ORDER_END_REVIEW, anotherWords, eachItems, eachLabel, eachWords, endReviewWords, endReviewsBody, inReview, limitMenuRow, limitPressOf, orderMenuRows, rowOrders, withOrders } from "./boardOrders";

describe("a thread in review", () => {
  it("is one whose State line says a review round, never one whose review ended", () => {
    expect(inReview("Review round 2 of 2: Opus 9, Sol 7.5; fixing Sol's two notes")).toBe(true);
    expect(inReview("  review round 1 of 2")).toBe(true);
    // The skills' words since the status went plain (lane S1): "In review" while it runs, something else once it ended.
    expect(inReview("In review: two reviewers are reading the change")).toBe(true);
    expect(inReview("In review, second pass: fixing two things the reviewers found")).toBe(true);
    expect(inReview("Reviewed and ready to merge")).toBe(false);
    expect(inReview("Review ended with two things left, written in my final message")).toBe(false);
    expect(inReview("Review passed: Opus 9, Sol 8")).toBe(false);
    expect(inReview("Review stopped at round 2: Sol 7.5, two notes left")).toBe(false);
    expect(inReview("Writing the review rounds parser")).toBe(false);
    expect(inReview(undefined)).toBe(false);
  });
});

describe("End review and land", () => {
  it("tells the master to have one thread stop its rounds, write down what is left, and land", () => {
    expect(endReviewWords([{ id: "t1", title: "Inbox swipe" }])).toBe(
      'Tell "Inbox swipe" (t1) to end its review now: run no more rounds, say what is left in its final message, then land.',
    );
  });

  it("names every thread of several, one a line, by the id the master's tools take", () => {
    const words = endReviewWords([
      { id: "t1", title: "Inbox swipe" },
      { id: "box:t2", title: "" },
    ]);
    expect(words.split("\n")).toEqual([
      "Tell these 2 threads to end their reviews now. Each runs no more rounds, says what is left in its final message, then lands.",
      '- "Inbox swipe" (t1)',
      '- "Untitled" (box:t2)',
    ]);
  });
});

describe("the confirm before several reviews end", () => {
  it("names the threads that will land, in one sentence", () => {
    expect(endReviewsBody([{ id: "a", title: "Home screen" }, { id: "b", title: "Inbox swipe" }, { id: "c", title: "Search plan" }])).toBe("Home screen, Inbox swipe and Search plan stop reviewing, say what is left, and land.");
    expect(endReviewsBody([{ id: "a", title: "Home screen" }, { id: "b", title: "" }])).toBe("Home screen and Untitled stop reviewing, say what is left, and land.");
    // Past four it names three and counts the rest, so thirty in a round are still one sentence over the buttons.
    const many = Array.from({ length: 30 }, (_, i) => ({ id: `t${String(i)}`, title: `Lane ${String(i + 1)}` }));
    expect(endReviewsBody(many.slice(0, 4))).toBe("Lane 1, Lane 2, Lane 3 and Lane 4 stop reviewing, say what is left, and land.");
    expect(endReviewsBody(many)).toBe("Lane 1, Lane 2, Lane 3 and 27 more stop reviewing, say what is left, and land.");
  });
});

describe("Start another like this", () => {
  it("asks for the same type on the same host, the rules' model for the role, and his line as the task", () => {
    expect(anotherWords({ id: "t1", title: "Inbox swipe", type: "implementation", model: "Claude Opus 5.5, high effort, 1M context" }, "  Swipe to archive on the phone  ")).toBe(
      'Start one more thread like "Inbox swipe" (t1): the same type (implementation) on the same host. Use the model your rules give its role, else the one it runs on (Claude Opus 5.5, high effort, 1M context). Its task: Swipe to archive on the phone',
    );
  });
});

describe("Plan each and Build each", () => {
  it("reads one item a line, without a pasted list's marks", () => {
    expect(eachItems("- Vault display\n\n  2. Backend\n3) Loot tables\n* [ ] Tests\n• Docs\nCOS-12 crate animation\n")).toEqual(["Vault display", "Backend", "Loot tables", "Tests", "Docs", "COS-12 crate animation"]);
    expect(eachItems("  \n ")).toEqual([]);
  });

  it("starts one planning thread a line, by the rules, naming no model", () => {
    expect(eachWords("plan", "Vault display\nBackend\n").split("\n")).toEqual([
      "Start one planning thread for each of these 2. Name no model, so each runs on the one your rules give its role, and queue any that must wait for another.",
      "- Vault display",
      "- Backend",
    ]);
  });

  it("takes one line as the things' name", () => {
    expect(eachWords("build", "the cards that need dev work")).toBe(
      "Start one implementation thread for each of these: the cards that need dev work\nName no model, so each runs on the one your rules give its role, and queue any that must wait for another.",
    );
  });

  it("with nothing typed means what the master last listed", () => {
    expect(eachWords("build", " ")).toBe("Start one implementation thread for each item you last listed. Name no model, so each runs on the one your rules give its role, and queue any that must wait for another.");
  });

  it("names its field by what the threads are for", () => {
    expect(EACH_FIELD).toEqual({ plan: "What to plan", build: "What to build" });
  });

  it("says the count on its button only where the lines are the things", () => {
    expect(eachLabel("plan", "a\nb\nc")).toBe("Plan 3");
    expect(eachLabel("plan", "the open issues")).toBe("Plan each");
    expect(eachLabel("build", "")).toBe("Build each");
  });
});

describe("which rows offer which order", () => {
  const review = "Review round 1 of 2: waiting on Sol";

  it("End review and land for a thread whose State line says a round, wherever it sits", () => {
    expect(rowOrders({ isMaster: false }, "working", review).endReview).toBe(true);
    expect(rowOrders({ isMaster: false }, "needs", review).endReview).toBe(true);
    // One that ended its turn mid-review sits with the settled rows and has not landed.
    expect(rowOrders({ isMaster: false }, "landed", review).endReview).toBe(true);
    expect(rowOrders({ isMaster: false }, "working", "Writing the view").endReview).toBe(false);
    expect(rowOrders({ isMaster: false }, "landed", "Review passed: Opus 9, Sol 8").endReview).toBe(false);
  });

  it("Start another like this for a row that works or has landed", () => {
    expect(rowOrders({ isMaster: false }, "working", "").another).toBe(true);
    expect(rowOrders({ isMaster: false }, "landed", "").another).toBe(true);
    expect(rowOrders({ isMaster: false }, "waiting", "").another).toBe(false);
    expect(rowOrders({ isMaster: false }, "needs", "").another).toBe(false);
  });

  it("a sub-master in a round can be told to end it, and is never the pattern for another thread", () => {
    expect(rowOrders({ isMaster: true }, "working", review)).toEqual({ endReview: true, another: false });
    expect(rowOrders({ isMaster: true }, "landed", "")).toEqual({ endReview: false, another: false });
  });

  it("are rows of the thread's menu, held with the link's words while the master's host is away", () => {
    expect(orderMenuRows({ endReview: true, another: true }).map((r) => (r.kind === "item" ? [r.id, r.label, r.disabled ?? false] : null))).toEqual([
      [ORDER_ANOTHER, "Start another like this…", false],
      [ORDER_END_REVIEW, "End review and land", false],
    ]);
    expect(orderMenuRows({ endReview: false, another: false })).toEqual([]);
    const held = orderMenuRows({ endReview: true, another: false }, "The box is offline")[0];
    expect(held.kind === "item" && held.disabled && held.reason).toBe("The box is offline");
  });

  it("sit in the menu's first block, before its first separator", () => {
    const rows: MenuRow[] = [{ kind: "item", id: "open", label: "Open" }, { kind: "sep" }, { kind: "item", id: "rename", label: "Rename…" }];
    const orders = orderMenuRows({ endReview: true, another: false });
    expect(withOrders(rows, orders).map((r) => (r.kind === "item" ? r.id : "sep"))).toEqual(["open", ORDER_END_REVIEW, "sep", "rename"]);
    expect(withOrders(rows, [])).toEqual(rows);
    expect(withOrders([{ kind: "item", id: "open", label: "Open" }], orders).map((r) => (r.kind === "item" ? r.id : "sep"))).toEqual(["open", ORDER_END_REVIEW]);
  });
});

describe("a limit's press in the menu of a thread it holds", () => {
  it("says the rail strip's words for one thread, and is held while the thread's host is away", () => {
    const resume = limitMenuRow("resume");
    const opus = limitMenuRow("fallback", "The box is offline");
    expect(resume.kind === "item" && [resume.label, resume.disabled ?? false]).toEqual(["Resume", false]);
    expect(opus.kind === "item" && [opus.label, opus.disabled, opus.reason]).toEqual(["Resume as Opus", true, "The box is offline"]);
  });

  it("a pick names its press, and no other pick does", () => {
    const pickOf = (press: "resume" | "fallback") => {
      const row = limitMenuRow(press);
      return row.kind === "item" ? row.id : "";
    };
    expect(limitPressOf(pickOf("resume"))).toBe("resume");
    expect(limitPressOf(pickOf("fallback"))).toBe("fallback");
    // The thread menu's own Resume (a paused or stopped thread) is not a limit's.
    expect(limitPressOf("resume")).toBeNull();
    expect(limitPressOf(ORDER_END_REVIEW)).toBeNull();
  });
});
