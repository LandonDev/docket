import { describe, expect, it } from "vitest";
import type { ComputerAppVerdict } from "@server/shared/contract-computer";
import type { Link } from "../connection/link";
import type { ServerPush } from "@server/shared/contract";
import {
  appTitle,
  forgetComputerApps,
  missingGrant,
  onComputerSettings,
  readComputerPermissions,
  readComputerSettings,
  retryComputerService,
  setComputerSettings,
  sortApps,
} from "./computerSettings";

function fakeLink() {
  const calls: [string, unknown][] = [];
  const listeners = new Set<(p: ServerPush) => void>();
  const link = {
    environmentId: "local",
    connected: true,
    profile: "local",
    request: async (method: string, params: unknown) => {
      calls.push([method, params]);
      return null;
    },
    onPush: (fn: (p: ServerPush) => void) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    onOpen: () => () => {},
    onClose: () => () => {},
  } as unknown as Link;
  return { link, calls, push: (p: unknown) => listeners.forEach((fn) => fn(p as ServerPush)) };
}

const app = (bundleId: string, name: string | null, classes: ComputerAppVerdict["classes"] = {}): ComputerAppVerdict => ({ bundleId, name, classes, updatedAt: 1 });

describe("the computer settings wire", () => {
  it("asks each method with its params", async () => {
    const { link, calls } = fakeLink();
    await readComputerSettings(link);
    await setComputerSettings(link, { keepPictures: false });
    await forgetComputerApps(link, "com.apple.TextEdit");
    await forgetComputerApps(link, null);
    await readComputerPermissions(link);
    await retryComputerService(link);
    expect(calls).toEqual([
      ["computer.settings.get", {}],
      ["computer.settings.set", { keepPictures: false }],
      ["computer.verdicts.forget", { bundleId: "com.apple.TextEdit" }],
      ["computer.verdicts.forget", { bundleId: null }],
      ["computer.permissions", {}],
      ["computer.service.retry", {}],
    ]);
  });

  it("hears only the computer-settings push, until it lets go", () => {
    const { link, push } = fakeLink();
    const heard: unknown[] = [];
    const off = onComputerSettings(link, (s) => heard.push(s));
    push({ push: "computer", service: {}, sessions: [] });
    push({ push: "computer-settings", settings: { keepPictures: true, videoRemote: false, apps: [] } });
    off();
    push({ push: "computer-settings", settings: { keepPictures: false, videoRemote: false, apps: [] } });
    expect(heard).toEqual([{ keepPictures: true, videoRemote: false, apps: [] }]);
  });
});
