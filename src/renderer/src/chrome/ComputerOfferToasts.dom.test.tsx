// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import type { OfferedSignIn } from "@server/shared/contract-devices";
import { fakeDevicesLink } from "../lib/devicesClient.testkit";
import { loadToast } from "./toastSync";
import { ComputerOfferToasts, offerWords } from "./ComputerOfferToasts";

const toast = vi.hoisted(() => Object.assign(vi.fn(), { error: vi.fn(), dismiss: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

afterEach(() => {
  cleanup();
  toast.mockClear();
  toast.error.mockClear();
  toast.dismiss.mockClear();
});

type Options = { id: string; description: string; duration: number; action: { label: string; onClick: () => void }; cancel: { label: string; onClick: () => void } };
const offer = (id: string, over: Partial<OfferedSignIn> = {}): OfferedSignIn => ({ id, envId: "env_mini", computer: "Mac mini", service: "claude-code", account: "u1", email: "him@example.com", at: 1, ...over });

describe("ComputerOfferToasts", () => {
  it("holds 'Add <computer>'s sign-in to all computers?' until Add or Decline answers it", async () => {
    let waiting = [offer("o1")];
    const link = fakeDevicesLink((method) => (method === "devices.computers" ? { computers: [], giver: null, offers: waiting } : { ok: true }));
    try {
      await act(async () => {
        render(<ComputerOfferToasts />);
        await loadToast();
      });
      expect(toast).toHaveBeenCalledTimes(1);
      const [title, options] = toast.mock.calls[0] as unknown as [string, Options];
      expect(title).toBe("Add Mac mini's sign-in to all computers?");
      expect(options).toMatchObject({ description: "Claude: him@example.com", duration: Infinity, action: { label: "Add" }, cancel: { label: "Decline" } });
      await act(async () => {
        options.action.onClick();
        await loadToast();
      });
      expect(link.calls.at(-1)).toEqual({ method: "devices.computer", params: { envId: "env_mini", action: "add", offer: "o1" } });
      expect(toast.dismiss).toHaveBeenCalledWith(options.id);

      // The box's push reads the list again.
      waiting = [offer("o2", { service: "muse-code", email: null, account: "m1" })];
      await act(async () => {
        link.push({ push: "device-offer", envId: "env_mini" });
        await loadToast();
      });
      const [, second] = toast.mock.calls.at(-1) as unknown as [string, Options];
      expect(second.description).toBe("Muse Code: m1");
      await act(async () => {
        second.cancel.onClick();
        await loadToast();
      });
      expect(link.calls.at(-1)).toEqual({ method: "devices.computer", params: { envId: "env_mini", action: "decline", offer: "o2" } });
    } finally {
      link.restore();
    }
  });

  it("says so when the account is already on this Mac", async () => {
    const link = fakeDevicesLink((method) => (method === "devices.computers" ? { computers: [], giver: null, offers: [offer("o3")] } : { ok: false, reason: "on-file" }));
    try {
      await act(async () => {
        render(<ComputerOfferToasts />);
        await loadToast();
      });
      const [, options] = toast.mock.calls[0] as unknown as [string, Options];
      await act(async () => {
        options.action.onClick();
        await loadToast();
        await loadToast();
      });
      expect(toast.error).toHaveBeenCalledWith("him@example.com is already on this Mac");
    } finally {
      link.restore();
    }
  });

  it("names the provider, else the service", () => {
    expect(offerWords({ service: "meta", account: "k1", email: null })).toBe("Meta: k1");
    expect(offerWords({ service: "other", account: "x", email: "a@b" })).toBe("other: a@b");
  });
});
