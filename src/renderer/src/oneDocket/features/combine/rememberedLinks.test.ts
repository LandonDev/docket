import { describe, expect, it } from "vitest";
import { WorkspaceLinkSchema, type WorkspaceLink } from "@shared/contract-work-links";
import { parseSavedLinks } from "./rememberedLinks";

const validLink = (over: Partial<WorkspaceLink> = {}): WorkspaceLink => ({
  id: "link-1",
  workHost: "box",
  workWorkspaceId: "w-work",
  workName: "Work",
  workSector: "cosmic",
  codeHost: "box",
  codeWorkspaceId: "w-code",
  codeLinkId: "wl_1",
  codeName: "Repo",
  madeAt: 1_700_000_000_000,
  ...over,
});

describe("parseSavedLinks parity with WorkspaceLinkSchema", () => {
  const schema = WorkspaceLinkSchema.array();

  it("matches WorkspaceLinkSchema on valid rows, nullable fields, optional sectorOwner, and extra-key stripping", () => {
    const cases: unknown[] = [
      [],
      [validLink()],
      [validLink({ workSector: null, codeLinkId: null, workName: "", codeName: "", madeAt: 0 })],
      [validLink({ sectorOwner: "alice" })],
      [{ ...validLink(), extraField: "ignored", nested: { a: 1 } }],
      [validLink({ id: "a".repeat(200), workSector: "s".repeat(64), workName: "n".repeat(200) })],
    ];
    for (const input of cases) {
      const zod = schema.safeParse(input);
      expect(zod.success).toBe(true);
      expect(parseSavedLinks(input)).toEqual(zod.success ? zod.data : null);
    }
  });

  it("rejects every invalid shape that WorkspaceLinkSchema rejects", () => {
    const cases: unknown[] = [
      null,
      {},
      "bad",
      [null],
      [[]],
      [validLink({ id: "" })],
      [validLink({ id: "a".repeat(201) })],
      [validLink({ workHost: "" })],
      [validLink({ workWorkspaceId: "" })],
      [validLink({ workName: "n".repeat(201) })],
      [validLink({ workSector: "" })],
      [validLink({ workSector: "s".repeat(65) })],
      [{ ...validLink(), sectorOwner: 42 }],
      [validLink({ codeHost: "" })],
      [validLink({ codeWorkspaceId: "" })],
      [validLink({ codeLinkId: "" })],
      [validLink({ codeLinkId: "c".repeat(201) })],
      [validLink({ codeName: "n".repeat(201) })],
      [validLink({ madeAt: -1 })],
      [validLink({ madeAt: 1.5 })],
      [validLink({ madeAt: Number.NaN })],
      [validLink({ madeAt: Number.POSITIVE_INFINITY })],
      [{ ...validLink(), madeAt: "123" }],
    ];
    for (const input of cases) {
      expect(schema.safeParse(input).success).toBe(false);
      expect(parseSavedLinks(input)).toBeNull();
    }
  });
});
