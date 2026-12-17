import { describe, expect, it } from "vitest";
import type { HostKind } from "@server/shared/computerKind";
import { mayAskToWatch, shownKind } from "@server/shared/video/watchRule";
import { giverJudges, screenMachines, windowViewer, type ScreenHost } from "./screenMachines";

const host = (id: string, kind: HostKind | null, over: Partial<ScreenHost> = {}): ScreenHost => ({ id, platform: "darwin", kind, mayOpen: true, ...over });
const GIVE = ["read", "operate", "approve", "admin", "give"];
const OWN = ["read", "operate", "approve", "device", "own"];
const GIVEN = ["read", "operate", "approve", "device"];
const KINDS: readonly (HostKind | null)[] = ["giver", "own", "given", "managed", "admin", null];

describe("who Screens lists", () => {
  it("reads this window's viewer from its caps: give the giver, own an own computer, any other key given", () => {
    expect(windowViewer(GIVE)).toBe("giver");
    expect(windowViewer(OWN)).toBe("own");
    expect(windowViewer(GIVEN)).toBe("given");
    expect(windowViewer([])).toBe("given");
  });

  it("asks the watch rule for every viewer by every kind, so the list and the box agree", () => {
    const hosts = KINDS.map((kind, i) => host(`env_${i}`, kind));
    const listed = (caps: string[], turnedOn = false) => screenMachines({ hosts, caps, desktop: true, turnedOn }).map((id) => KINDS[Number(id.slice(4))]);
    // the giver's window: his own computers, an old full key's Mac as one of them, never a given, managed or unknown one
    expect(listed(GIVE)).toEqual(["giver", "own", "admin"]);
    // an own window: the other own ones; the giver only once he turned it on there
    expect(listed(OWN)).toEqual(["own", "admin"]);
    expect(listed(OWN, true)).toEqual(["giver", "own", "admin"]);
    // a given computer's window: no computer at all (the VM and the box's pages are rows of their own)
    expect(listed(GIVEN)).toEqual([]);
    for (const caps of [GIVE, OWN, GIVEN])
      for (const turnedOn of [false, true])
        for (const kind of KINDS)
          expect(listed(caps, turnedOn).includes(kind)).toBe(!!kind && mayAskToWatch(windowViewer(caps), shownKind(kind), { turnedOn }));
  });

  it("never lists this window's own computer, the box, or a lane its key may not open a stream on", () => {
    const hosts = [host("local", "giver", { own: true }), host("env_box", null, { platform: "linux" }), host("env_shut", "own", { mayOpen: false }), host("env_pc", "own", { platform: "win32" })];
    expect(screenMachines({ hosts, caps: GIVE, desktop: true })).toEqual(["env_pc"]);
  });

  it("keeps an offline or asleep computer, in the order given", () => {
    // its state is not the rule's: the row's end word says it
    const hosts = [host("env_b", "own"), host("env_a", "own", { platform: "win32" })];
    expect(screenMachines({ hosts, caps: GIVE, desktop: true })).toEqual(["env_b", "env_a"]);
  });

  it("lists none at /ui, which draws no picture", () => {
    expect(screenMachines({ hosts: [host("env_mini", "own")], caps: GIVE, desktop: false })).toEqual([]);
  });

  it("lists none when the platform is not known yet", () => {
    expect(screenMachines({ hosts: [host("env_mini", "own", { platform: null })], caps: GIVE, desktop: true })).toEqual([]);
  });
});

describe("an own window and the giver", () => {
  it("lists the giver when its lane says it judges an own window itself, and never an older giver", () => {
    const hosts = [host("env_giver", "giver"), host("env_mini", "own")];
    const judges = (features: Record<string, string[]>) => giverJudges(hosts, (id) => features[id]);
    expect(judges({ env_giver: ["masters", "watch.own"] })).toBe(true);
    expect(judges({ env_giver: ["masters"] })).toBe(false);
    // another computer's word is not the giver's
    expect(judges({ env_mini: ["watch.own"] })).toBe(false);
    expect(giverJudges([host("env_mini", "own")], () => ["watch.own"])).toBe(false);
    const turnedOn = judges({ env_giver: ["watch.own"] });
    expect(screenMachines({ hosts, caps: OWN, desktop: true, turnedOn })).toEqual(["env_giver", "env_mini"]);
    expect(screenMachines({ hosts, caps: OWN, desktop: true, turnedOn: judges({}) })).toEqual(["env_mini"]);
  });
});

