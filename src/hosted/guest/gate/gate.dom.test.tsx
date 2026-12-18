// @vitest-environment jsdom
/**
 * The gate of a link that asks who its guest is: whose it is and nothing of the item, a name and an address, the
 * mailed code, and no way on without a right one. Each answer of the three calls is said in its own words.
 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CODE_HANDLE, CODE_MS, type GuestCodeAsked, type GuestCodeChecked, type GuestCodeState } from "@shared/work/guestCode";
import type { GuestSigninDone, GuestSigninStarted } from "@shared/work/guestSignin";
import type { Who } from "../session";
import { askedOf, type Answer, type Failed, type GateApi, type Kept } from "./api";
import { GuestGate } from "./Gate";

afterEach(cleanup);

const DOMAIN: Who = { gate: { kind: "domain", domains: ["purdue.edu"] }, ways: ["code"], owner: "Landon Hale" };
const NAMED: Who = { gate: { kind: "emails" }, ways: ["code"], owner: "Landon Hale" };
const kept = (v: string | null = null): Kept & { now(): string | null } => ({ get: () => v, set: (next) => void (v = next), now: () => v });
const ok = <T,>(value: T): Answer<T> => ({ ok: true, value });
const no = (why: Failed["why"], words = ""): Failed => ({ ok: false, why, words });

/** The host as the gate asks it: what each call answers now, and every call made. */
function host(o: { asked?: Answer<GuestCodeAsked>; checked?: Answer<GuestCodeChecked>; state?: Answer<GuestCodeState> } = {}) {
  const say = { asked: o.asked ?? ok<GuestCodeAsked>({ state: "sent" }), checked: o.checked ?? ok<GuestCodeChecked>({ state: "wrong", left: 4 }), state: o.state ?? ok<GuestCodeState>({ code: "live" }) };
  const api = {
    ask: vi.fn(async (_: Parameters<GateApi["ask"]>[0]) => say.asked),
    check: vi.fn(async (_: Parameters<GateApi["check"]>[0]) => say.checked),
    state: vi.fn(async (_: string) => say.state),
  };
  return { say, api };
}

function draw(who: Who, h = host(), o: { asked?: Kept; pass?: Kept; every?: number; now?: () => number } = {}) {
  const on = { pass: vi.fn(), gone: vi.fn(), removed: vi.fn(), full: vi.fn() };
  const pass = o.pass ?? kept();
  const asked = o.asked ?? kept();
  render(<GuestGate who={who} api={h.api} pass={pass} asked={asked} onPass={on.pass} onGone={on.gone} onRemoved={on.removed} onFull={on.full} every={o.every ?? 60_000} now={o.now} />);
  return { ...h, on, pass: pass as ReturnType<typeof kept>, asked: asked as ReturnType<typeof kept> };
}
const fill = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = (name: string) => act(async () => void fireEvent.click(screen.getByRole("button", { name })));
/** Types a name and an address and asks for the code. */
async function ask(email = "dana@purdue.edu", name = "Dana Lee") {
  fill("Name", name);
  fill("Email", email);
  await press("Continue");
}
const code = () => screen.getByLabelText(/Enter the 6-digit code for/) as HTMLInputElement;
const type = (value: string) => act(async () => void fireEvent.change(code(), { target: { value } }));
const soon = (ms = 40) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));

describe("the gate's first screen", () => {
  it("says whose it is and nothing of the item, with a name, an address and Continue", () => {
    draw(DOMAIN);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Landon Hale shared this with certain people.");
    expect(screen.getByLabelText("Name")).toBeTruthy();
    expect(screen.getByLabelText("Email")).toBeTruthy();
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["Continue"]);
    // A domain rule's domain is on the screen before a word is typed; a named rule's addresses never are.
    expect(screen.getByText("An address at purdue.edu.")).toBeTruthy();
    cleanup();
    draw(NAMED);
    expect(screen.queryByText(/An address at/)).toBeNull();
  });

  it("has no form when no code can be sent on this link: the line says so", () => {
    const { api } = draw({ ...DOMAIN, ways: [] });
    expect(screen.getByText("We can’t send a code right now. Try again later, or ask Landon Hale.")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByLabelText("Email")).toBeNull();
    expect(api.ask).not.toHaveBeenCalled();
  });

  it("asks nothing of the host until both fields are right, and says which is not", async () => {
    const { api } = draw({ gate: { kind: "domain", domains: ["purdue.edu", "iu.edu"] }, ways: ["code"], owner: "Landon Hale" });
    await press("Continue");
    expect(screen.getAllByRole("alert").map((a) => a.textContent)).toEqual(["Enter your name.", "Enter your email."]);
    await ask("dana");
    expect(screen.getByRole("alert").textContent).toBe("Enter a whole address, like name@example.com.");
    await ask("dana@gmail.com");
    expect(screen.getByRole("alert").textContent).toBe("Use an address at purdue.edu or iu.edu.");
    expect(api.ask).not.toHaveBeenCalled();
  });

  it("sends the name, the address, a handle of its own and the hidden field as typed, and keeps the ask for a reload", async () => {
    const { api, asked } = draw(DOMAIN, host(), { now: () => 5_000 });
    const trap = document.querySelector<HTMLInputElement>('input[name="website"]')!;
    expect(trap.tabIndex).toBe(-1);
    expect(trap.closest("[aria-hidden]")).toBeTruthy();
    fireEvent.change(trap, { target: { value: "http://spam" } });
    await ask(" Dana@purdue.edu ", " Dana Lee ");
    const sent = api.ask.mock.calls[0]![0];
    expect(sent).toMatchObject({ email: "Dana@purdue.edu", name: "Dana Lee", website: "http://spam" });
    expect(sent.handle).toMatch(CODE_HANDLE);
    expect(JSON.parse(asked.now()!)).toEqual({ handle: sent.handle, email: "Dana@purdue.edu", name: "Dana Lee", at: 5_000 });
    expect(code()).toBeTruthy();
  });

  it("says each refusal of the ask on the field it is about", async () => {
    const h = host();
    const said = async (state: GuestCodeAsked["state"]) => {
      h.say.asked = ok({ state });
      await ask();
      return screen.getByRole("alert");
    };
    draw(DOMAIN, h);
    // The host's own word on a domain, should the page's check and the rule ever differ: here "mail.purdue.edu" is no part of purdue.edu.
    expect((await said("domain")).textContent).toBe("Use an address at purdue.edu.");
    expect((await said("email")).textContent).toBe("Enter a whole address, like name@example.com.");
    expect((await said("email")).id).toBe(screen.getByLabelText("Email").getAttribute("aria-describedby"));
    expect((await said("noname")).textContent).toBe("Enter your name.");
    expect((await said("name")).textContent).toBe("That name is in use here.");
    expect((await said("name")).id).toBe(screen.getByLabelText("Name").getAttribute("aria-describedby"));
  });

  it("a reload stays on the code step, with the address and the name it was asked with", () => {
    const asked = kept(JSON.stringify({ handle: "h".repeat(43), email: "dana@purdue.edu", name: "Dana Lee", at: 1_000 }));
    draw(DOMAIN, host(), { asked, now: () => 60_000 });
    expect(code()).toBeTruthy();
    expect(screen.getByText("dana@purdue.edu")).toBeTruthy();
    cleanup();
    // Past the code's ten minutes there is nothing to type: the first screen.
    draw(DOMAIN, host(), { asked, now: () => 1_000 + CODE_MS });
    expect(screen.getByLabelText("Email")).toBeTruthy();
  });
});

describe("the gate's code step", () => {
  it("the named-rule words are the same for every sent: one line, whatever the address, and nothing of a mail", async () => {
    const lines: string[] = [];
    for (const email of ["dana@purdue.edu", "stranger@elsewhere.org", "ken@acme.com"]) {
      const h = host({ state: ok({ code: "live", mail: "failed" }) });
      draw(NAMED, h, { every: 5 });
      await ask(email);
      await soon();
      // Whatever a state call says of a mail, a named rule shows none of it.
      expect(h.api.state).toHaveBeenCalled();
      const main = screen.getByRole("main");
      lines.push((main.textContent ?? "").replaceAll(email, "<address>"));
      expect(screen.getByText("If this address can open the link, a code is on its way.")).toBeTruthy();
      expect(screen.queryByText(/could not be sent/)).toBeNull();
      cleanup();
    }
    expect(new Set(lines).size).toBe(1);
  });

  it("under a domain rule says the code is on its way to the address", async () => {
    draw(DOMAIN);
    await ask();
    expect(screen.getByText("A code is on its way to this address.")).toBeTruthy();
    expect(code().getAttribute("aria-describedby")).toBeTruthy();
    expect(screen.queryByText(/If this address can open/)).toBeNull();
  });

  it("a right code keeps the pass for this link, drops the ask, and opens", async () => {
    const h = host({ checked: ok({ state: "ok", pass: "pass-1" }) });
    const { on, pass, asked, api } = draw(DOMAIN, h);
    await ask();
    const handle = api.ask.mock.calls[0]![0].handle;
    await type("418 203");
    expect(api.check).toHaveBeenCalledWith({ email: "dana@purdue.edu", code: "418203", handle });
    expect(pass.now()).toBe("pass-1");
    expect(asked.now()).toBeNull();
    expect(on.pass).toHaveBeenCalledTimes(1);
  });

  it("says a wrong code with the tries left, an expired one, a locked one, and one a newer ask replaced", async () => {
    const h = host();
    draw(DOMAIN, h, { now: () => 1_000_000 });
    await ask();
    await type("111111");
    expect(screen.getByRole("alert").textContent).toBe("That code is not right. 4 tries left.");
    for (const [state, words] of [
      ["expired", "That code has expired."],
      ["locked", "Too many wrong codes."],
      ["replaced", "A newer code was asked for in another window."],
    ] as const) {
      cleanup();
      h.say.checked = ok({ state });
      draw(DOMAIN, h, { now: () => 1_000_000 });
      await ask();
      await type("111111");
      expect(screen.getByRole("alert").textContent).toBe(`${words} Send a new one in 0:30, or use another address.`);
      expect(code().disabled).toBe(true);
    }
  });

  it("the name re-ask keeps the code: only another name is asked for, and the same code and handle are checked again with it", async () => {
    const h = host({ checked: ok({ state: "name" }) });
    const { api, on, pass } = draw(DOMAIN, h);
    await ask();
    const handle = api.ask.mock.calls[0]![0].handle;
    await type("418203");
    // No code field, no address field: the code still stands.
    expect(screen.queryByLabelText(/6-digit code/)).toBeNull();
    expect(screen.queryByLabelText("Email")).toBeNull();
    expect(screen.getByRole("alert").textContent).toBe("That name is in use here.");
    expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("Dana Lee");
    fill("Name", "Dana L");
    await press("Continue");
    expect(screen.getByRole("alert").textContent).toBe("That name is in use here.");
    h.say.checked = ok({ state: "ok", pass: "pass-1" });
    fill("Name", "Dana Lee (Purdue)");
    await press("Continue");
    expect(api.check.mock.calls.map((c) => c[0])).toEqual([
      { email: "dana@purdue.edu", code: "418203", handle },
      { email: "dana@purdue.edu", code: "418203", handle, name: "Dana L" },
      { email: "dana@purdue.edu", code: "418203", handle, name: "Dana Lee (Purdue)" },
    ]);
    expect(api.ask).toHaveBeenCalledTimes(1);
    expect(pass.now()).toBe("pass-1");
    expect(on.pass).toHaveBeenCalledTimes(1);
  });

  it("asks for a name when none came with a right code, and goes back to the code's step when the code died meanwhile", async () => {
    const h = host({ checked: ok({ state: "noname" }) });
    draw(DOMAIN, h, { now: () => 1_000_000 });
    await ask();
    await type("418203");
    expect(screen.getByRole("alert").textContent).toBe("Enter your name.");
    h.say.checked = ok({ state: "expired" });
    await press("Continue");
    expect(screen.getByRole("alert").textContent).toBe("That code has expired. Send a new one in 0:30, or use another address.");
    expect(code().disabled).toBe(true);
  });

  it("a full link and a removed person end the gate, as does a link that is gone, from any call", async () => {
    const h = host({ checked: ok({ state: "full" }) });
    let drawn = draw(DOMAIN, h);
    await ask();
    await type("418203");
    expect(drawn.on.full).toHaveBeenCalledTimes(1);
    cleanup();
    h.say.checked = ok({ state: "removed" });
    drawn = draw(DOMAIN, h);
    await ask();
    await type("418203");
    expect(drawn.on.removed).toHaveBeenCalledTimes(1);
    cleanup();
    h.say.checked = no("gone");
    drawn = draw(DOMAIN, h);
    await ask();
    await type("418203");
    expect(drawn.on.gone).toHaveBeenCalledTimes(1);
    cleanup();
    h.say.asked = no("removed");
    drawn = draw(DOMAIN, h);
    await ask();
    expect(drawn.on.removed).toHaveBeenCalledTimes(1);
    cleanup();
    h.say.asked = ok({ state: "sent" });
    h.say.state = no("gone");
    drawn = draw(DOMAIN, h, { every: 5 });
    await ask();
    await soon();
    expect(drawn.on.gone).toHaveBeenCalled();
    expect(drawn.on.pass).not.toHaveBeenCalled();
  });

  it("reads the code's state every two seconds by its handle: one a newer ask replaced says so and offers a new code", async () => {
    let t = 1_000_000;
    const h = host();
    const { api } = draw(DOMAIN, h, { every: 5, now: () => t });
    await ask();
    await soon();
    expect(api.state).toHaveBeenCalledWith(api.ask.mock.calls[0]![0].handle);
    expect(screen.queryByRole("alert")).toBeNull();
    h.say.state = ok({ code: "none" });
    await soon();
    expect(screen.getByRole("alert").textContent).toBe("A newer code was asked for in another window. Send a new one in 0:30, or use another address.");
    const asks = api.state.mock.calls.length;
    await soon();
    // A dead code is asked after no more.
    expect(api.state.mock.calls.length).toBe(asks);
    // A new code from here has a handle of its own, and is the one asked after.
    t += 30_000;
    await soon(1100);
    h.say.state = ok({ code: "live" });
    await press("Send a new one");
    const next = api.ask.mock.calls[1]![0];
    expect(next.handle).not.toBe(api.ask.mock.calls[0]![0].handle);
    expect(next).toMatchObject({ email: "dana@purdue.edu", name: "Dana Lee", website: "" });
    expect(screen.getByRole("status").textContent).toBe("A new code is on its way.");
    await soon();
    expect(api.state).toHaveBeenLastCalledWith(next.handle);
  });

  it("says a code past its own ten minutes has expired, not that it was replaced", async () => {
    let t = 1_000_000;
    draw(DOMAIN, host({ state: ok({ code: "none" }) }), { every: 5, now: () => t });
    await ask();
    t += CODE_MS;
    await soon();
    expect(screen.getByRole("alert").textContent).toBe("That code has expired. Send a new one, or use another address.");
  });

  it("goes back to change the address, with what was typed, and forgets the ask", async () => {
    const { asked } = draw(DOMAIN);
    await ask();
    expect(askedOf(asked)).not.toBeNull();
    await press("use another address");
    expect((screen.getByLabelText("Email") as HTMLInputElement).value).toBe("dana@purdue.edu");
    expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("Dana Lee");
    expect(asked.now()).toBeNull();
  });
});

describe("the gate, attacked", () => {
  it("the gate offers no way round", async () => {
    // Every way the code can fail to arrive or to be right: each leaves the gate shut, with no pass kept and nothing opened.
    const shut = (d: ReturnType<typeof draw>) => {
      expect(d.on.pass).not.toHaveBeenCalled();
      expect(d.pass.now()).toBeNull();
      // No control goes on without a code: no skip, no "go on", no "later", no link out.
      const presses = [...document.querySelectorAll("button, a, [role=button], [role=link]")].map((b) => (b.textContent ?? "").trim());
      for (const words of presses) expect(words).toMatch(/^(Continue|Send it again|Send a new one|Sending|use another address|Use another address|Try again)$/);
      expect(document.body.textContent).not.toMatch(/without (the|a) code|skip|go on/i);
    };

    // No code can be mailed now: said on the first screen, which stays.
    let h = host({ asked: ok({ state: "unavailable" }) });
    let d = draw(DOMAIN, h);
    await ask();
    expect(screen.getByRole("alert").textContent).toBe("We can’t send a code right now. Try again later, or ask Landon Hale.");
    expect(screen.getByLabelText("Email")).toBeTruthy();
    shut(d);
    cleanup();

    // Too many codes were asked for.
    h = host({ asked: ok({ state: "capped" }) });
    d = draw(DOMAIN, h);
    await ask();
    expect(screen.getByRole("alert").textContent).toBe("Too many codes were asked for. Try again later.");
    shut(d);
    cleanup();

    // A wrong code, then a locked one.
    h = host({ checked: ok({ state: "wrong", left: 0 }) });
    d = draw(DOMAIN, h, { now: () => 1_000_000 });
    await ask();
    await type("000000");
    expect(screen.getByRole("alert").textContent).toContain("That code is not right, and no tries are left.");
    shut(d);
    cleanup();
    h = host({ checked: ok({ state: "locked" }) });
    d = draw(DOMAIN, h, { now: () => 1_000_000 });
    await ask();
    await type("000000");
    expect(screen.getByRole("alert").textContent).toContain("Too many wrong codes.");
    shut(d);
    cleanup();

    // The mail will not arrive: said, with another try and another address, and still no way on.
    h = host({ state: ok({ code: "live", mail: "failed" }) });
    d = draw(DOMAIN, h, { every: 5 });
    await ask();
    await soon();
    expect(screen.getByText("The mail with your code could not be sent.")).toBeTruthy();
    expect(screen.queryByLabelText(/6-digit code/)).toBeNull();
    shut(d);
    // Another try that cannot go either stays there, in the plan's words.
    h.say.asked = ok({ state: "unavailable" });
    await press("Try again");
    expect(screen.getByRole("alert").textContent).toBe("We can’t send a code right now. Try again later, or ask Landon Hale.");
    shut(d);
    // One that goes is the code step again, for a new code.
    h.say.asked = ok({ state: "sent" });
    h.say.state = ok({ code: "live", mail: "queued" });
    await press("Try again");
    expect(code()).toBeTruthy();
    shut(d);
    cleanup();

    // A slow mail offers nothing but the wait: Meet's "go on without the code" has no twin here.
    h = host({ state: ok({ code: "live", mail: "queued" }) });
    d = draw(DOMAIN, h, { every: 5 });
    await ask();
    await soon(80);
    shut(d);
    cleanup();

    // A host past its limit, or out of reach.
    h = host({ checked: no("busy", "Too many tries from here. Try again in a few minutes.") });
    d = draw(DOMAIN, h);
    await ask();
    await type("000000");
    expect(screen.getByRole("alert").textContent).toBe("Too many tries from here. Try again in a few minutes.");
    shut(d);
    // None of it called the open.
    expect(d.on.gone).not.toHaveBeenCalled();
  });
});

describe("a sign-in somewhere else", () => {
  const BOTH: Who = { ...DOMAIN, ways: ["code", "google", "microsoft"] };
  const STARTED: GuestSigninStarted = { url: "https://accounts.google.com/o/oauth2/v2/auth?state=S", state: "S" };
  /** A host with the sign-in calls, and the page's side of leaving for the provider. */
  function signin(who: Who, o: { started?: Answer<GuestSigninStarted>; finished?: Answer<GuestSigninDone>; keeps?: boolean; signin?: { problem?: string; held?: { ticket: string; taken: boolean } } } = {}) {
    const h = host();
    const say = { finished: o.finished ?? ok<GuestSigninDone>({ state: "ok", pass: "pass-9" }) };
    const api = { ...h.api, start: vi.fn(async (_: string) => o.started ?? ok(STARTED)), finish: vi.fn(async (_: { state: string; code: string } | { ticket: string; name: string }) => say.finished) };
    const on = { pass: vi.fn(), gone: vi.fn(), removed: vi.fn(), full: vi.fn(), away: vi.fn((_: GuestSigninStarted) => o.keeps ?? true) };
    const pass = kept();
    render(<GuestGate who={who} api={api} pass={pass} asked={kept()} onPass={on.pass} onGone={on.gone} onRemoved={on.removed} onFull={on.full} onAway={on.away} signin={o.signin} every={60_000} />);
    return { api, on, pass, say };
  }
  const names = () => screen.getAllByRole("button").map((b) => b.textContent);

  it("the buttons show only when a way is on", () => {
    // Dark: a link whose host offers no sign-in draws the gate as it always was.
    signin(DOMAIN);
    expect(names()).toEqual(["Continue"]);
    expect(document.querySelector("[data-signin-ways]")).toBeNull();
    cleanup();
    signin({ ...DOMAIN, ways: ["code", "google"] });
    expect(names()).toEqual(["Continue", "Continue with Google"]);
    cleanup();
    signin(BOTH);
    expect(names()).toEqual(["Continue", "Continue with Google", "Continue with Microsoft"]);
    // Under the form's own press, as a group of their own: 24px from it, 8px between them.
    const group = document.querySelector("[data-signin-ways]")!;
    expect(group.className.split(" ")).toEqual(expect.arrayContaining(["mt-6", "gap-2"]));
    expect(group.previousElementSibling?.tagName).toBe("FORM");
    cleanup();
    // A way the page does not know, and a page with no way to leave and come back, draw none.
    signin({ ...DOMAIN, ways: ["code", "hub", "facebook"] });
    expect(names()).toEqual(["Continue"]);
    cleanup();
    draw(BOTH);
    expect(names()).toEqual(["Continue"]);
  });

  it("with sign-in alone the gate offers its presses and no form; with no way at all it says so", () => {
    signin({ ...DOMAIN, ways: ["microsoft"] });
    expect(screen.queryByLabelText("Email")).toBeNull();
    expect(names()).toEqual(["Continue with Microsoft"]);
    expect(screen.queryByText(/We can’t send a code/)).toBeNull();
    cleanup();
    signin({ ...DOMAIN, ways: [] });
    expect(screen.getByText("We can’t send a code right now. Try again later, or ask Landon Hale.")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("a press asks the host where to go, hands the page the state to keep its place under, and waits spinning", async () => {
    const { api, on } = signin(BOTH);
    await press("Continue with Google");
    expect(api.start).toHaveBeenCalledWith("google");
    expect(on.away).toHaveBeenCalledWith(STARTED);
    // The browser is leaving: both presses hold, the pressed one busy, and nothing was asked of the code.
    for (const b of screen.getAllByRole("button").slice(1)) expect((b as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole("button", { name: /Continue with Google/ }).querySelector("[data-busy]")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Continue with Microsoft/ }).querySelector("[data-busy]")).toBeNull();
    expect(api.ask).not.toHaveBeenCalled();
    // Back by the browser's own Back, the page as it was left: a press again.
    await act(async () => void window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true })));
    expect((screen.getByRole("button", { name: "Continue with Google" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("one choice at a time on the first screen: while a code is asked for the sign-in presses hold, and while a sign-in starts Continue holds", async () => {
    /** A host whose ask and start answer only when let go. */
    const deferred = () => {
      const h = host();
      const let_ = { asked: (_: Answer<GuestCodeAsked>): void => undefined, started: (_: Answer<GuestSigninStarted>): void => undefined };
      const api = {
        ...h.api,
        ask: vi.fn((_: Parameters<GateApi["ask"]>[0]) => new Promise<Answer<GuestCodeAsked>>((resolve) => (let_.asked = resolve))),
        start: vi.fn((_: string) => new Promise<Answer<GuestSigninStarted>>((resolve) => (let_.started = resolve))),
        finish: vi.fn(async () => ok<GuestSigninDone>({ state: "ok", pass: "p" })),
      };
      const away = vi.fn((_: GuestSigninStarted) => true);
      render(<GuestGate who={BOTH} api={api} pass={kept()} asked={kept()} onPass={vi.fn()} onGone={vi.fn()} onRemoved={vi.fn()} onFull={vi.fn()} onAway={away} every={60_000} />);
      return { api, away, let_ };
    };
    const button = (name: RegExp) => screen.getByRole("button", { name }) as HTMLButtonElement;
    const held = () => screen.getAllByRole("button").map((b) => (b as HTMLButtonElement).disabled);

    // The code first: its ask is out, and neither sign-in can be started.
    const first = deferred();
    await ask();
    expect(first.api.ask).toHaveBeenCalledTimes(1);
    expect(held()).toEqual([true, true, true]);
    fireEvent.click(button(/Continue with Google/));
    fireEvent.click(button(/Continue with Microsoft/));
    expect(first.api.start).not.toHaveBeenCalled();
    // It fails: every press is a press again.
    await act(async () => first.let_.asked(no("busy", "Too many codes asked for from here. Try again in a few minutes.")));
    expect(held()).toEqual([false, false, false]);
    // Asked again and sent: the code step, with no sign-in started behind it.
    await ask();
    await act(async () => first.let_.asked(ok<GuestCodeAsked>({ state: "sent" })));
    expect(code()).toBeTruthy();
    expect(first.api.start).not.toHaveBeenCalled();
    expect(first.away).not.toHaveBeenCalled();
    cleanup();

    // A sign-in first: its start is out, and no code can be asked for.
    const second = deferred();
    fill("Name", "Dana Lee");
    fill("Email", "dana@purdue.edu");
    await press("Continue with Google");
    expect(second.api.start).toHaveBeenCalledTimes(1);
    expect(held()).toEqual([true, true, true]);
    fireEvent.submit(document.querySelector("form")!);
    fireEvent.click(button(/Continue with Microsoft/));
    await soon(5);
    expect(second.api.ask).not.toHaveBeenCalled();
    expect(second.api.start).toHaveBeenCalledTimes(1);
    // It fails: the form's press and the other way are presses again, and the code can be asked for.
    await act(async () => second.let_.started(no("down", "This page cannot be reached right now. Try again in a minute.")));
    expect(held()).toEqual([false, false, false]);
    await press("Continue");
    expect(second.api.ask).toHaveBeenCalledTimes(1);
    expect(second.away).not.toHaveBeenCalled();
  });

  it("a browser that cannot keep the page's place sends nobody away, and says to use a code", async () => {
    const { on } = signin(BOTH, { keeps: false });
    await press("Continue with Microsoft");
    expect(on.away).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("alert").textContent).toBe("This browser can’t keep your place while you sign in. Use a code instead.");
    expect((screen.getByRole("button", { name: "Continue with Microsoft" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("where sign-in is the only way, a browser that cannot keep the page's place is told to use another browser, never a code", async () => {
    const { on } = signin({ ...DOMAIN, ways: ["google", "microsoft"] }, { keeps: false });
    await press("Continue with Google");
    expect(on.away).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("alert").textContent).toBe("This browser can’t keep your place while you sign in. Open the link in another browser.");
    expect(screen.queryByText(/code/)).toBeNull();
    // The line stands over the presses, which are presses again.
    expect(screen.getByRole("alert").nextElementSibling?.hasAttribute("data-signin-ways")).toBe(true);
    expect((screen.getByRole("button", { name: "Continue with Google" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("a start the host refuses is said in the gate's one line; a link that is over ends the gate", async () => {
    const { on } = signin(BOTH, { started: no("busy", "Too many sign-ins started from here. Try again in a few minutes.") });
    await press("Continue with Google");
    expect(screen.getAllByRole("alert").map((a) => a.textContent)).toEqual(["Too many sign-ins started from here. Try again in a few minutes."]);
    expect(on.away).not.toHaveBeenCalled();
    cleanup();
    const over = signin(BOTH, { started: no("gone") });
    await press("Continue with Google");
    expect(over.on.gone).toHaveBeenCalled();
  });

  it("a sign-in that let nobody in says why over Continue: Use a code instead, and the code’s form stands", async () => {
    const words = "That account doesn’t prove its address. Use a code instead.";
    const { api } = signin(BOTH, { signin: { problem: words } });
    const line = screen.getByRole("alert");
    expect(line.textContent).toBe(words);
    // The line that names no field, over the form's press.
    expect(line.nextElementSibling?.textContent).toBe("Continue");
    // The code is right there: asking for one clears the line.
    await ask();
    expect(api.ask).toHaveBeenCalledTimes(1);
    expect(code()).toBeTruthy();
    expect(screen.queryByText(words)).toBeNull();
    cleanup();
    // With no code to fall back on, the line stands over the sign-in presses.
    signin({ ...DOMAIN, ways: ["google"] }, { signin: { problem: "That sign-in didn’t go through. Try again." } });
    expect(screen.getByRole("alert").nextElementSibling?.hasAttribute("data-signin-ways")).toBe(true);
  });

  it("a proof held for want of a name asks only for a name, and finishes with it", async () => {
    const { api, on, pass, say } = signin(BOTH, { signin: { held: { ticket: "T".repeat(43), taken: true } }, finished: ok<GuestSigninDone>({ state: "name", ticket: "T".repeat(43) }) });
    expect(screen.getByRole("alert").textContent).toBe("That name is in use here.");
    expect(screen.queryByLabelText("Email")).toBeNull();
    expect(names()).toEqual(["Continue"]);
    await press("Continue");
    expect(screen.getByRole("alert").textContent).toBe("Enter your name.");
    expect(api.finish).not.toHaveBeenCalled();
    fill("Name", " Dana L ");
    await press("Continue");
    expect(api.finish).toHaveBeenCalledWith({ ticket: "T".repeat(43), name: "Dana L" });
    expect(screen.getByRole("alert").textContent).toBe("That name is in use here.");
    say.finished = ok<GuestSigninDone>({ state: "ok", pass: "pass-9" });
    fill("Name", "Dana Lee");
    await press("Continue");
    expect(pass.now()).toBe("pass-9");
    expect(on.pass).toHaveBeenCalledTimes(1);
  });

  it("a held proof that is no more goes back to the gate's first screen with why; a full link and a removed person end it", async () => {
    signin(BOTH, { signin: { held: { ticket: "T".repeat(43), taken: false } }, finished: ok<GuestSigninDone>({ state: "expired" }) });
    // An account that gave no name: the field alone, nothing red before a press.
    expect(screen.queryByRole("alert")).toBeNull();
    fill("Name", "Dana Lee");
    await press("Continue");
    expect(screen.getByRole("alert").textContent).toBe("That sign-in didn’t go through. Try again, or use a code instead.");
    expect(screen.getByLabelText("Email")).toBeTruthy();
    expect(names()).toEqual(["Continue", "Continue with Google", "Continue with Microsoft"]);
    cleanup();
    for (const [state, which] of [["full", "full"], ["removed", "removed"]] as const) {
      const { on } = signin(BOTH, { signin: { held: { ticket: "T".repeat(43), taken: false } }, finished: ok<GuestSigninDone>({ state }) });
      fill("Name", "Dana Lee");
      await press("Continue");
      expect(on[which]).toHaveBeenCalledTimes(1);
      cleanup();
    }
  });
});
