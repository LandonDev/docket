import { describe, expect, it } from "vitest";
import { fieldsOf, formChanged, placeWords, sameField, savePatch, tidyAddress } from "./places";

describe("a start place's words", () => {
  it("a job with no start of its own starts from home; Home with none is not set", () => {
    expect(placeWords({ state: "none" }, "ref")).toEqual({ description: "Home" });
    expect(placeWords({ state: "none" }, "home")).toEqual({ description: "Not set" });
  });

  it("says Looking up… until LifeOS has placed it, then the map's name", () => {
    expect(placeWords({ address: "9 Office Rd", state: "looking" }, "home")).toEqual({ description: "Looking up…" });
    expect(placeWords({ address: "9 office rd", label: "9 Office Road, Cedar Falls", state: "found" }, "ref")).toEqual({ description: "9 Office Road, Cedar Falls" });
    expect(placeWords({ address: "9 Office Rd", state: "found" }, "ref")).toEqual({ description: "9 Office Rd" });
  });

});

describe("what a Save sends", () => {
  const saved = { address: "Cedar Hall, 4 Elm St, Cedar Falls, IN", lookups: true };

  it("Home sends its address, or null to clear it", () => {
    expect(savePatch("home", { address: "9 Office Rd", lookups: false }, { address: "12 Oak Ct", lookups: false })).toEqual({ homeAddress: "12 Oak Ct" });
    expect(savePatch("home", { address: "9 Office Rd", lookups: false }, { address: "", lookups: false })).toEqual({ homeAddress: null });
  });

  it("reads an address as LifeOS keeps it: runs of spaces as one, so what comes back is what went", () => {
    expect(tidyAddress("  9   Oak  St ")).toBe("9 Oak St");
    expect(formChanged({ address: "9 Oak St", lookups: true }, { address: "9  Oak St", lookups: true })).toBe(false);
    expect(savePatch("ref", saved, { ...saved, address: "9   Oak  St" })).toEqual({ startFor: { sector: "ref", address: "9 Oak St" } });
    expect(savePatch("home", { address: "", lookups: false }, { address: " 9  Oak St", lookups: false })).toEqual({ homeAddress: "9 Oak St" });
  });

  it("knows the fields a patch set, to see in a later read that it landed", () => {
    expect(fieldsOf({ startFor: { sector: "ref", address: "9 Oak St" }, lookupsFor: { sector: "ref", on: false } })).toEqual({ address: "9 Oak St", lookups: false });
    expect(fieldsOf({ homeAddress: null })).toEqual({ address: "" });
    expect(fieldsOf({ lookupsFor: { sector: "purdue", on: true } })).toEqual({ lookups: true });
    expect([sameField("9  Oak St", "9 Oak St"), sameField(true, true), sameField(true, false), sameField("a", undefined)]).toEqual([true, true, false, false]);
  });

});
