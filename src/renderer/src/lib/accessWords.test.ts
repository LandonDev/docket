import { describe, expect, it, vi } from "vitest";
import { ACCESS_LABEL, ACCESS_LINE } from "./settings/access";
import { PERMISSION_HINTS, PERMISSION_LABELS } from "./tcserver/defaults";

// The composer and Settings use the same labels in both import orders.
describe("Access, in the composer and in Settings", () => {
  it("names each level and says its line in one set of words", () => {
    expect(PERMISSION_LABELS).toEqual(ACCESS_LABEL);
    expect(PERMISSION_HINTS).toEqual(ACCESS_LINE);
  });

  it("can initialize the permission tables before the session module is ready", async () => {
    vi.resetModules();
    vi.doMock("./session", () => ({}));
    try {
      const defaults = await import("./tcserver/defaults");
      const settings = await import("./settings/access");
      expect(defaults.PERMISSION_LABELS).toEqual(ACCESS_LABEL);
      expect(defaults.PERMISSION_HINTS).toEqual(ACCESS_LINE);
      expect(settings.ACCESS_LABEL).toEqual(ACCESS_LABEL);
      expect(settings.ACCESS_LINE).toEqual(ACCESS_LINE);
    } finally {
      vi.doUnmock("./session");
      vi.resetModules();
    }
  });
});
