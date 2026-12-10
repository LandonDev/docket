// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { registry, type Environment } from "../lib/connection";
import { noteBootResume, resetBootResume } from "../lib/bootResume";
import { useBootResumeToasts } from "./bootResumeToasts";

const toastMock = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast: toastMock }));

const env = (id: string, name: string): Environment => ({ id, name, routes: [], credentialRef: null });
const hosts = (environments: Environment[]) => vi.spyOn(registry, "environmentsSnapshot").mockReturnValue(environments);
const flush = () => new Promise((r) => setTimeout(r, 0));

afterEach(() => {
  cleanup();
  toastMock.mockClear();
  resetBootResume();
  vi.restoreAllMocks();
});

function Probe() {
  useBootResumeToasts();
  return null;
}

describe("useBootResumeToasts", () => {
  it("says a host's boot resume once, as a toast, with the host's name when there are two", async () => {
    hosts([env("local", "This Mac"), env("env_box", "box")]);
    noteBootResume("env_box", 7, 1234);
    render(<Probe />);
    await act(flush);
    expect(toastMock).toHaveBeenCalledTimes(1);
    expect(toastMock).toHaveBeenCalledWith("7 threads resumed after restart", { description: "box" });
    cleanup();
    render(<Probe />);
    await act(flush);
    expect(toastMock).toHaveBeenCalledTimes(1);
  });

  it("names no host with one", async () => {
    hosts([env("local", "This Mac")]);
    noteBootResume("local", 1, 99);
    render(<Probe />);
    await act(flush);
    expect(toastMock).toHaveBeenCalledWith("1 thread resumed after restart", undefined);
  });
});
