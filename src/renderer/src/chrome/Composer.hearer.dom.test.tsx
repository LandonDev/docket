// @vitest-environment jsdom
/**
 * The field says who hears it (One Docket's master page, ChatOpts `hearer`): the hearer's words in the empty field,
 * where a refusal still comes first; with none the field keeps its own words.
 */
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ComponentProps } from "react";

vi.mock("./CwdPicker", () => ({ CwdPicker: () => null }));
vi.mock("./DraftHostPicker", () => ({ DraftHostPicker: () => null }));
vi.mock("./BranchPicker", () => ({ BranchPicker: () => null }));
vi.mock("./ModelPicker", () => ({ ModelPicker: () => null }));

import { Composer } from "./Composer";

const noop = () => {};
const mount = (over: Partial<ComponentProps<typeof Composer>>) =>
  render(
    <Composer
      focused={false}
      harness="claude"
      model="claude-opus-5-5"
      runtimeMode="supervised"
      executionCwd="/work/alpha"
      cwd="/work/alpha"
      sessionId="m1"
      onFocus={noop}
      onCwdChange={noop}
      onModelChange={noop}
      onRuntimeModeChange={noop}
      onSubmit={noop}
      {...over}
    />,
  );
const placeholder = (view: ReturnType<typeof render>) => view.container.querySelector("[data-placeholder]")?.getAttribute("data-placeholder");

afterEach(cleanup);

describe("who hears the field", () => {
  it("says the hearer in the empty field", () => {
    expect(placeholder(mount({ hearer: "Tell the master what to do" }))).toBe("Tell the master what to do");
  });
  it("keeps its own words with no hearer", () => {
    expect(placeholder(mount({}))).toBe("Reply…");
  });
  it("puts a refusal first", () => {
    expect(placeholder(mount({ hearer: "Tell the master what to do", blocked: "The master's host is not connected" }))).toBe("The master's host is not connected");
  });
});
