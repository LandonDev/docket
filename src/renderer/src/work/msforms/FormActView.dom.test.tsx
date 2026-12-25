// @vitest-environment jsdom
/** A held Microsoft form make or publish: the form in words as people will see it, and no id, digest or raw settings. */
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { View } from "./FormActView";

afterEach(cleanup);

const settings = { accepting: false, orgOnly: true, recordName: true, onePerPerson: true };
const content = 'Spring LAN sign-up\n\n1. Text "Name", required\n2. Choice "Game" with Valorant, Rocket League\n\nOnly people in the organization can answer, signed in; their names are recorded; one answer each';

describe("the Microsoft form's view", () => {
  it("draws a publish as the form in words, whole, and nothing the host keeps", () => {
    const payload = { workspaceId: "ws_1", formId: "FORM_abc", rev: 3, title: "Spring LAN sign-up", act: "collect", settings, content, basis: "f".repeat(64) };
    const { container } = render(<View item={{ kind: "msform.publish", payload } as never} env="box" />);
    expect(container.querySelector('[data-slot="act-payload"]')!.textContent).toBe(content);
    expect(container.textContent).not.toMatch(/ws_1|FORM_abc|ffff|accepting/);
  });

  it("takes the generic view when it holds no words", () => {
    const { container } = render(<View item={{ kind: "msform.publish", payload: "not a payload" } as never} env="box" />);
    expect(container.textContent).toBe("Its details could not be read.");
  });
});
