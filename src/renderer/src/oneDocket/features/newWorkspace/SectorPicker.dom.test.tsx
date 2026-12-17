// @vitest-environment jsdom
import { registry, IDLE_STATUS } from "../../../lib/connection";
import { LEGACY_SECTORS, type SectorEdit, type SectorSnapshot } from "@shared/work/sectors";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useState } from "react";
import { JobSector, SectorPicker, selectable, type Selection } from "./SectorPicker";
import { useSectors } from "./useSectors";

vi.mock("../../../work/shell/lifeos", () => ({
  useLifeosSession: () => ({}),
  useLifeosQuery: () => ({ status: "ready", value: [{ key: "purdue", label: "Campus" }] }),
}));
const box = "env_" + "b".repeat(22);
const button = (name: string) => screen.getByRole("button", { name });
const click = (name: string) => fireEvent.click(button(name));
async function pick(label: string, name: string) {
  fireEvent.click(await screen.findByRole("combobox", { name: label }));
  const option = await screen.findByRole("option", { name });
  fireEvent.pointerDown(option, { pointerType: "mouse", button: 0 });
  fireEvent.pointerUp(option, { pointerType: "mouse", button: 0 });
  fireEvent.mouseUp(option, { button: 0 });
  fireEvent.click(option);
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

function Picker() {
  const directory = useSectors(box);
  const [selection, setSelection] = useState<Selection>({ key: "life" });
  return (
    <>
      <SectorPicker environmentId={box} value={selection.key} onChange={setSelection} disabled={false} directory={directory} />
      <output data-testid="selection">{selectable(directory, selection) && selection.key}</output>
    </>
  );
}

const custom = "s_0123456789abcdef01234567";
function versioned() {
  const account = { issuer: "https://fixture.test", ownerId: "fixture", session: "fixture-session" };
  const data: SectorSnapshot = {
    ...account, version: 1, canManage: true, revision: 0,
    rows: LEGACY_SECTORS.map((key, order) => ({ key, order, builtIn: true, label: key, archivedAt: null, taskPrefix: key.toUpperCase() })),
  };
  const status = { ...IDLE_STATUS, transport: "open", lastHello: { environmentId: box, features: ["lifeos.sectors.v1"], caps: ["admin","approve","read"] } };
  vi.spyOn(registry, "statusOf").mockReturnValue(status as never);
  const control = { lose: false, conflict: false, unsupported: false, offline: false };
  const edits: SectorEdit[] = [];
  const request = vi.fn(async (method: string, edit?: SectorEdit) => {
    if (control.unsupported) return { ok: false, code: "unsupported-version" };
    if (control.offline) throw Error("offline");
    if (method === "work.lifeos.sectors") return { ok: true, value: structuredClone(data) };
    if (!edit || method !== "work.lifeos.sectors.apply") throw Error("unexpected");
    edits.push(edit);
    if (control.conflict) {
      data.revision = 4;
      return { ok: false, code: "conflict" };
    }
    const change = edit.change;
    if (change.kind === "create" && !data.rows.some(r => r.key === custom)) {
      data.rows.push({ key: custom, label: change.label, order: 6, builtIn: false, taskPrefix: "SAAA", archivedAt: null });
      data.revision!++;
    }
    const row = data.rows.find(r => r.key === custom);
    if (change.kind === "rename") row!.label = change.label;
    if (change.kind === "archive") {
      row!.archivedAt = 42;
      data.rows = [...data.rows.filter(r => r !== row), row!];
    }
    if (change.kind === "restore") row!.archivedAt = null;
    if (change.kind === "reorder") data.rows.sort((a, b) => change.keys.indexOf(a.key) - change.keys.indexOf(b.key));
    if (change.kind !== "create") data.revision!++;
    data.rows.forEach((r, i) => { r.order = i; });
    if (control.lose) throw Error("lost");
    return { ok: true, value: { version: 1, operationId: edit.operationId, revision: data.revision, key: change.kind === "reorder" ? null : custom } };
  });
  const listeners = new Set<(value: unknown) => void>();
  const push = (lifeos: unknown) => act(() => { for (const fn of listeners) fn({ push: "work.lifeos", status: { lifeos } }); });
  vi.spyOn(registry, "linkOf").mockReturnValue({
    request, onPush(fn: (value: unknown) => void) { listeners.add(fn); return () => listeners.delete(fn); },
  } as never);
  return { account, data, edits, request, control, push };
}

afterEach(() => { cleanup(); vi.restoreAllMocks(); window.localStorage.clear(); });

async function openSector() {
  await screen.findByText("New sector…");
  click("New sector…");
  const input = await screen.findByRole("textbox", { name: "Sector name" });
  fireEvent.change(input, { target: { value: "Garden" } });
  return input;
}

it("selects a new sector on Enter without granting access", async () => {
  const t = versioned();
  render(<Picker />);
  const input = await openSector();
  fireEvent.keyDown(input, { key: "Enter" });
  await screen.findByText(/Sector created/);
  expect(t.edits).toHaveLength(1);
  expect(t.edits[0]).toMatchObject({ account: t.account, baseRevision: 0, change: { kind: "create", label: "Garden" } });
  expect(screen.getByTestId("selection").textContent).toBe(custom);
});

it("recovers the original edit after a lost answer and remount, without linking", async () => {
  const t = versioned();
  t.control.lose = true;
  render(<Picker />);
  await openSector();
  click("Create sector");
  await screen.findByText("Retry edit");
  cleanup();
  t.control.lose = false;
  render(<Picker />);
  await screen.findByText("Retry edit");
  click("Retry edit");
  await screen.findByText(/Sector created/);
  expect(t.edits[1]).toEqual(t.edits[0]);
  expect(t.data.rows).toHaveLength(7);
});

it("keeps the draft on conflict and submits with a fresh UUID and revision", async () => {
  const t = versioned();
  render(<Picker />);
  const input = await openSector();
  t.control.conflict = true;
  click("Create sector");
  await screen.findByText(/The list changed. Review/);
  expect((input as HTMLInputElement).value).toBe("Garden");
  expect(button("Create sector").hasAttribute("disabled")).toBe(false);
  t.control.conflict = false;
  click("Create sector");
  await screen.findByText(/Sector created/);
  expect(t.edits[1].baseRevision).toBe(4);
  expect(t.edits[1].operationId).not.toBe(t.edits[0].operationId);
});

it("refetches on reconnect and clears a revoked directory even if an older response arrives", async () => {
  const t = versioned();
  t.control.offline = true;
  render(<Picker />);
  await screen.findByText(/Offline. Sectors/);
  t.control.offline = false;
  click("Retry");
  await screen.findByText("New sector…");
  let resolve!: (v: never) => void;
  t.request.mockImplementationOnce(() => new Promise(r => { resolve = r; }));
  t.push({ state: "connected", ownerId: "fixture" });
  t.push({ state: "refused" });
  await act(async () => resolve({ ok: true, value: t.data } as never));
  expect(screen.queryByText("New sector…")).toBeNull();
  expect(screen.getByText(/Sign in as the owner/).getAttribute("role")).toBe("status");
});

it("uses the legacy list if the backend rejects v1 and hides editing from readers", async () => {
  const t = versioned();
  t.control.unsupported = true;
  render(<Picker />);
  await pick("LifeOS sector", "Campus");
  expect(screen.queryByText("New sector…")).toBeNull();
  t.control.unsupported = false;
  t.data.canManage = false;
  t.data.revision = null;
  t.push({ state: "connected", ownerId: "fixture" });
  await waitFor(() => expect(screen.getByRole("combobox", { name: "LifeOS sector" }).textContent).toContain("purdue"));
  await pick("LifeOS sector", "ref");
  expect(screen.queryByText("Manage sectors…")).toBeNull();
});

it("keeps a key selected through rename and reorder, and blocks linking until restore", async () => {
  const t = versioned();
  render(<Picker />);
  await openSector();
  click("Create sector");
  await screen.findByText(/Sector created/);
  click("Manage sectors…");
  fireEvent.change(await screen.findByRole("textbox", { name: "Sector name" }), { target: { value: "Kitchen" } });
  click("Rename sector");
  await screen.findByText("Kitchen");
  click("Manage sectors…");
  click("Move up");
  await waitFor(() => expect(button("Move down").hasAttribute("disabled")).toBe(false));
  expect(t.data.rows[5].key).toBe(custom);
  click("Archive…");
  click("Archive sector");
  await screen.findByText(/Choose an active sector/);
  expect(screen.getByTestId("selection").textContent).toBe("");
  click("Manage sectors…");
  click("Restore sector");
  await waitFor(() => expect(screen.getByTestId("selection").textContent).toBe(custom));
  expect(t.data.rows.at(-1)).toMatchObject({ key: custom, label: "Kitchen", archivedAt: null });
});

it("clears a lost edit when the signed-in owner changes", async () => {
  const t = versioned();
  t.control.lose = true;
  render(<Picker />);
  await openSector();
  click("Create sector");
  await screen.findByText("Retry edit");
  t.data.ownerId = "another";
  t.data.session = "new";
  t.data.rows.pop();
  t.push({ state: "connected", ownerId: "another" });
  await waitFor(() => expect(button("New sector…").hasAttribute("disabled")).toBe(false));
  expect(screen.queryByText("Retry edit")).toBeNull();
  expect(Object.keys(localStorage).some(k => k.startsWith("oneDocket.sectorEdit."))).toBe(false);
  expect(t.edits).toHaveLength(1);
});

it("does not overwrite a rename that arrived while editing", async () => {
  const t = versioned();
  render(<Picker />);
  await screen.findByText("Manage sectors…");
  click("Manage sectors…");
  fireEvent.change(await screen.findByRole("textbox", { name: "Sector name" }), { target: { value: "Private" } });
  t.data.rows[5].label = "Personal";
  t.data.revision = 3;
  t.push({ state: "connected", ownerId: "fixture" });
  await waitFor(() => expect(screen.getByRole("combobox", { name: "Sector" }).textContent).toContain("Personal"));
  click("Rename sector");
  await screen.findByText(/The list changed. Review/);
  expect(t.edits).toHaveLength(0);
});

it("manages a job’s sector in its own row without offering to retarget the job", async () => {
  versioned();
  render(<JobSector environmentId={box} sector="unify" />);
  const manage = await screen.findByRole("button", { name: "Manage sectors…" });
  expect(manage.closest("p")).toBeNull();
  expect(screen.queryByText("Change sector…")).toBeNull();
  click("Manage sectors…");
  expect((await screen.findByRole("textbox", { name: "Sector name" }) as HTMLInputElement).value).toBe("unify");
  expect(screen.queryByText("Archive…")).toBeNull();
});

it("keeps the latest directory when two reads of the same account finish out of order", async () => {
  const t = versioned();
  render(<Picker />);
  const picker = await screen.findByRole("combobox", { name: "LifeOS sector" });
  const earlier = structuredClone(t.data);
  let finish!: () => void;
  t.request.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve({ ok: true, value: earlier }); }));
  t.push({ state: "connected", ownerId: t.account.ownerId });
  t.data.rows[5].label = "Personal";
  t.data.revision = 1;
  t.push({ state: "connected", ownerId: t.account.ownerId });
  await waitFor(() => expect(picker.textContent).toContain("Personal"));
  await act(async () => finish());
  expect(picker.textContent).toContain("Personal");
});
