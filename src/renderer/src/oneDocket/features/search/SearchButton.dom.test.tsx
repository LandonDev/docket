// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { searchFrame } from "../../../lib/search/bridge";
import type { WorkspaceMeta } from "../../../lib/tcserver/types";
import { workspaceIdentity } from "../../identity";
import type { FramePorts } from "../../ports";
import { SearchButton } from "./SearchButton";

afterEach(cleanup);

it("publishes workspace hits without a live link and keeps the same scope across frame updates", () => {
  const identity = workspaceIdentity({
    primary: "local", box: null, reachable: new Set(), workOn: new Set(), ownOrder: [], links: [],
    workspaces: [{ id: "a", environmentId: "other", linkId: "wl_site", path: "/repo", name: "Site" }] as WorkspaceMeta[],
  });
  const navigate = vi.fn();
  const route = { version: 2, kind: "utility", utility: "search" };
  const ports = { identity, navigate, getRoute: () => route } as unknown as FramePorts;
  const view = render(<SearchButton ports={ports} />);
  fireEvent.click(screen.getByRole("button", { name: /Search/ }));
  expect(navigate).toHaveBeenCalledWith(route);
  const catalog = searchFrame()?.catalog;
  expect(catalog?.getSnapshot()).toMatchObject({ repos: [{ key: ["code:wl_site"], copies: [{ state: "offline" }] }] });
  const next = vi.fn();
  view.rerender(<SearchButton ports={{ ...ports, navigate: next }} />);
  expect(searchFrame()?.catalog).toBe(catalog);
  searchFrame()?.navigate({ version: 1, kind: "workspace", target: { host: "other", workspaceId: "a" } });
  expect(next).toHaveBeenCalledWith({ version: 2, kind: "workspace", workspaceKey: "code:wl_site" });
  view.unmount();
  expect(searchFrame()).toBeNull();
});
