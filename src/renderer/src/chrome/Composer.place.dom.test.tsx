// @vitest-environment jsdom
/**
 * The draft row's seat for where the thread works (lib/draftPlacePort.ts): empty in the classic app, which draws its
 * branch picker as before; a layout that fills it draws its own control there, with the classic picker to fall back
 * on, and names the folder the folder control shows.
 */
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("./CwdPicker", () => ({ CwdPicker: ({ cwd }: { cwd: string }) => <span data-cwd={cwd} /> }));
vi.mock("./DraftHostPicker", () => ({ DraftHostPicker: () => null }));
vi.mock("./BranchPicker", () => ({ BranchPicker: ({ cwd }: { cwd: string }) => <span data-classic-branch={cwd} /> }));
vi.mock("./ThreadTypeChip", () => ({ ThreadTypeChip: () => null }));

import { DraftRow } from "./Composer";
import { draftPlacePort, type DraftPlaceSeatProps } from "../lib/draftPlacePort";

const noop = () => {};
const row = (over: Partial<Parameters<typeof DraftRow>[0]> = {}) =>
  render(<DraftRow draft cwd="/wt/fix" recents={[]} enabled busy={false} sessionId="d" onCwdChange={noop} onClose={noop} {...over} />);

afterEach(() => {
  cleanup();
  draftPlacePort.Seat = null;
  draftPlacePort.folderOf = null;
});

describe("the draft row's place seat", () => {
  it("is empty in the classic app: the branch picker and the folder are the draft's own", () => {
    const view = row();
    expect(view.container.querySelector("[data-classic-branch='/wt/fix']")).toBeTruthy();
    expect(view.container.querySelector("[data-cwd='/wt/fix']")).toBeTruthy();
  });

  it("draws a layout's control in the branch picker's place, handing it the classic picker and the draft's state", () => {
    const seen: DraftPlaceSeatProps[] = [];
    draftPlacePort.Seat = (props) => {
      seen.push(props);
      return <span data-seat>{props.master ? props.children : null}</span>;
    };
    draftPlacePort.folderOf = (id) => (id === "d" ? "/code/site" : undefined);
    let view = row({ master: false });
    expect(view.container.querySelector("[data-seat]")).toBeTruthy();
    expect(view.container.querySelector("[data-classic-branch]")).toBeNull();
    expect(view.container.querySelector("[data-cwd='/code/site']")).toBeTruthy();
    expect(seen.at(-1)).toMatchObject({ sessionId: "d", enabled: true, master: false });
    cleanup();
    view = row({ master: true, busy: true });
    expect(view.container.querySelector("[data-seat] [data-classic-branch='/wt/fix']")).toBeTruthy();
    expect(seen.at(-1)).toMatchObject({ enabled: false, master: true });
  });

  it("keeps a Work draft and a draft with no id out of the seat", () => {
    draftPlacePort.Seat = () => <span data-seat />;
    expect(row({ work: true }).container.querySelector("[data-seat]")).toBeNull();
    cleanup();
    const view = row({ sessionId: undefined });
    expect(view.container.querySelector("[data-seat]")).toBeNull();
    expect(view.container.querySelector("[data-classic-branch]")).toBeTruthy();
  });
});
