// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { CANVAS_KINDS } from "@shared/work";
import { bodyFailureWords, kindNoun } from "./FetchState";

describe("the failure's words", () => {
  it("name a mail as a mail and a Microsoft form as a form; every kind has its own noun", () => {
    expect(kindNoun("mail")).toBe("mail");
    expect(kindNoun("msform")).toBe("form");
    for (const kind of CANVAS_KINDS) expect(kindNoun(kind), kind).toMatch(/^[A-Za-z ]+$/);
  });

  it("say a read LifeOS refused, and a stylesheet that did not load, in his words", () => {
    expect(bodyFailureWords(new Error("[CONVEX Q(compose:get)] [Request ID: 1a2b] Server Error\n  Called by client"))).toBe("LifeOS could not answer. Try again in a moment.");
    expect(bodyFailureWords(new Error("Unable to preload CSS for /assets/MailCanvas-x1.css"))).toBe("Its viewer did not load");
    expect(bodyFailureWords(new TypeError("Cannot read properties of undefined"))).toBe("");
  });
});
