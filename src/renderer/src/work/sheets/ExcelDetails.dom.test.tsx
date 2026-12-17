// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ExcelItem } from "@shared/work/excelView/types";
import { uniformGeometry } from "../../../../../node_modules/work-kit/src/sheet/objects/geometry";
import { ExcelDetails } from "./ExcelDetails";
import { ExcelLayer, excelBox, matchesCheckbox, previewSource, visibleExcel } from "./ExcelLayer";

const surface = vi.hoisted(() => ({ watch: vi.fn() }));
vi.mock("../../../../../node_modules/work-kit/src/sheet/objects/surface", () => ({ watchSurface: surface.watch }));

afterEach(cleanup);
const item: ExcelItem = { kind: "checkbox", sheet: "Data", anchor: { row: 1, column: 2 }, label: "No, checked", state: "checked", overlay: true };
const src = "data:image/svg+xml;charset=utf-8,%3Csvg%2F%3E";

describe("saved Excel objects", () => {
  it("projects cell, legacy and fixed anchors at grid size, clipping to each frozen pane at zoom", () => {
    const geo = uniformGeometry(80, 28);
    const start = item.anchor!;
    expect(excelBox(start, geo)).toEqual({ left: 160, top: 28, width: 80, height: 28 });
    expect(excelBox({ ...start, x: 8, y: 6, endColumn: 2, endRow: 1, endX: 38, endY: 23 }, geo)).toEqual({ left: 168, top: 34, width: 30, height: 17 });
    expect(excelBox(start, { ...geo, row: () => 0 })).toBeNull();
    const box = excelBox({ ...start, width: 200, height: 60 }, uniformGeometry(100, 32))!;
    expect(box).toEqual({ left: 200, top: 32, width: 200, height: 60 });
    const clip = { left: 0, top: 0, width: 200, height: 200 };
    const main = { key: "main" as const, clip, top: 0, left: -350, scale: 2 };
    const other = { ...main, key: "left" as const, left: 0 };
    const surface = { sheet: "Data", geometry: geo, panes: [main, other] };
    const placed = { item, index: 0, box };
    expect(visibleExcel(surface, [placed]).panes.map((p) => p.shown.length)).toEqual([1, 0]);
    const many = visibleExcel(surface, Array(10_000).fill(placed));
    expect(many.limited).toBe(true);
    expect(many.panes[0].shown).toHaveLength(400);
  });

  it("never masks edited values with a stale Boolean and never loads outside content", () => {
    expect(matchesCheckbox("checked", 1, 3)).toBe(true);
    expect(matchesCheckbox("unchecked", false)).toBe(true);
    expect(matchesCheckbox("unknown", null)).toBe(true);
    for (const value of ["new", 0, null]) expect(matchesCheckbox("checked", value, 3)).toBe(false);
    expect(matchesCheckbox("checked", 1, 2)).toBe(false);
    expect(previewSource(src)).toBe(src);
    for (const url of ["https://example.com", "file:///book", "data:text/html,<script>"]) expect(previewSource(url)).toBeUndefined();
  });

  it("shows mixed and unknown states and buttons without input handlers and releases the grid listener", async () => {
    const frame = document.createElement("div");
    frame.innerHTML = '<div data-slot="sheet-grid"></div>';
    document.body.appendChild(frame);
    const off = vi.fn(), dispose = vi.fn();
    let move = (_layout: boolean) => {};
    let active = "sheet1";
    const clip = { left: 0, top: 0, width: 640, height: 400 };
    surface.watch.mockReturnValue({
      read: () => ({ sheet: active, geometry: uniformGeometry(80, 24), panes: [{ key: "main", clip, left: 0, top: 0, scale: 1 }] }),
      onMove: (f: typeof move) => { move = f; return off; }, dispose,
    });
    let value = 1;
    const range = { getCellData: () => ({ t: 3, v: value }), getCellStyleData: () => null };
    const api = { getActiveWorkbook: () => ({ getSheetBySheetId: () => ({ getRange: () => range }) }) };
    const handle = { api, store: { get: () => ({ active, sheets: [{ name: "Data", id: "sheet1" }, { name: "Other", id: "sheet2" }] }) } };
    const anchored = { ...item, anchor: { row: 1, column: 2, width: 70, height: 20 } };
    const items: ExcelItem[] = [
      item,
      { ...anchored, state: "mixed", label: "Mixed" },
      { ...anchored, state: "unknown", label: "Unknown", kind: "radio" },
      { ...anchored, state: undefined, label: "Button", kind: "button", caption: "Go" },
    ];
    const issue = vi.fn();
    const layer = (tick: number) => <ExcelLayer handle={handle as never} frame={frame} items={items} onIssue={issue} tick={tick} />;
    const { unmount, rerender } = render(layer(0));
    expect(await screen.findByLabelText("C2 · Mixed")).toBeTruthy();
    expect(screen.getByLabelText("C2 · Unknown").textContent).toBe("?");
    expect(screen.getByText("Go").closest("button")).toBe(null);
    expect(frame.querySelector("[data-excel-layer]")?.classList.contains("pointer-events-none")).toBe(true);
    expect(screen.getByLabelText("C2 · No, checked")).toBeTruthy();
    value = 0;
    rerender(layer(1));
    expect(screen.queryByLabelText("C2 · No, checked")).toBeNull();
    value = 1;
    rerender(layer(2));
    expect(screen.getByLabelText("C2 · No, checked")).toBeTruthy();
    active = "sheet2";
    act(() => move(false));
    expect(frame.querySelector("[data-excel-kind]")).toBeNull();
    unmount();
    expect(off).toHaveBeenCalledOnce();
    expect(dispose).toHaveBeenCalledOnce();
    frame.remove();
  });

  it("pages details, searches all sheets, shows standalone charts and discloses hidden group data only on request", async () => {
    const open = vi.fn(async () => {});
    const items: ExcelItem[] = [
      ...Array(2000).fill(item),
      { kind: "chart", label: "Saved radar", sheet: "Whole chart", src },
      { kind: "group", label: "Rows 2:8", detail: "Hidden", limited: true, src },
      { kind: "link", label: "Cost", url: "https://example.org" },
      { kind: "warning", label: "Missing data connection", limited: true },
    ];
    render(<ExcelDetails items={items} handle={null} changed={false} issue="" editor={{ label: "Open in Excel", open }} />);
    expect(screen.getByText(/partial or missing/)).toBeTruthy();
    fireEvent.click(screen.getByText("Open in Excel"));
    expect(open).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByText("Workbook details"));
    expect((await screen.findAllByText("No, checked")).length).toBe(20);
    fireEvent.click(screen.getByText("Next"));
    expect(screen.getByText(/21–40/)).toBeTruthy();
    const search = screen.getByLabelText("Search workbook details");
    fireEvent.change(search, { target: { value: "Whole chart" } });
    expect(screen.getByAltText("Saved radar").getAttribute("src")).toBe(src);
    fireEvent.change(search, { target: { value: "" } });
    fireEvent.click(screen.getByText("Layout"));
    expect(screen.queryByAltText("Rows 2:8")).toBeNull();
    fireEvent.click(screen.getByText(/Show group preview/));
    expect(screen.getByAltText("Rows 2:8")).toBeTruthy();
    fireEvent.click(screen.getByText("Links"));
    expect(screen.getByText("https://example.org").closest("a")).toBeNull();
    fireEvent.click(screen.getByText("Limits"));
    expect(screen.getByText("Missing data connection")).toBeTruthy();
  });
});
