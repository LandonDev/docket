import { describe, expect, it } from "vitest";
import { actionOf } from "../surfaces/transcript/actionModel";
import { workingPhase } from "../surfaces/transcript/workingPhase";
import { groupPhrase } from "./groupPhrase";
import { serverStepAt } from "./serverStepAt";
import { serverStep } from "./serverSteps";
import type { Block } from "./session";
import { toolPhrase } from "./toolPhrase";

let n = 0;
const call = (tool: string, input: Record<string, unknown>, detail = "", over: Partial<Block> = {}): Block =>
  ({ id: `b${String(++n)}`, role: "tool", text: "", tool: { name: `mcp__app__${tool}`, kind: "other", status: "completed", input, detail }, ...over }) as Block;
const live = (tool: string, input: Record<string, unknown>): Block => call(tool, input, "", { tool: { name: `app.${tool}`, kind: "other", status: "running", input } } as Partial<Block>);

describe("a step on a server", () => {
  it("names the command and the server, on every harness", () => {
    const run = call("server_run", { on: ["web-1"], command: "systemctl status nginx" });
    expect(toolPhrase(run)).toBe("Ran systemctl status nginx on web-1");
    expect(actionOf(run)).toMatchObject({ verb: "Ran", object: "systemctl status nginx", on: ["web-1"], glyph: "run", opens: "command" });
    expect(toolPhrase(live("server_run", { on: ["web-1"], command: "uptime" }))).toBe("Running uptime on web-1");
    expect(toolPhrase(call("server_files", { server: "web-1", do: "read", at: "/etc/nginx/nginx.conf" }))).toBe("Read nginx.conf on web-1");
    expect(toolPhrase(call("server_terminal", { do: "type", id: "terminal_a", text: "y" }, "from db, untrusted:\nok"))).toBe("Typed y on db");
    expect(toolPhrase(call("server_transfer", { do: "start", from: ["web-1:/var/log/app"], to: "here:/tmp" }))).toBe("Copied app to here:/tmp");
    expect(toolPhrase(call("server_web", { do: "ports", server: "web-1" }))).toBe("Listed the ports on web-1");
    expect(toolPhrase(live("server_web", { do: "open", server: "web-1", port: 3000 }))).toBe("Opening port 3000 on web-1");
    expect(toolPhrase(call("server_web", { do: "open", server: "web-1", port: 9200, host: "10.0.0.5" }))).toBe("Opened 10.0.0.5:9200 on web-1");
    expect(serverStep(call("Bash", { command: "ls" }), false)).toBeNull();
  });
  it("counts a group's commands on the servers they were for", () => {
    const steps = [call("server_run", { on: ["web-1"], command: "uptime" }), call("server_run_read", { id: "run_a" }), call("server_run", { on: ["web-1"], command: "df -h" })];
    expect(groupPhrase(steps)).toBe("Ran 2 commands on web-1");
    expect(groupPhrase([steps[0], call("server_run", { on: ["db"], command: "ls" })])).toBe("Ran 2 commands on web-1 and db");
    expect(groupPhrase([call("server_files", { server: "web-1", do: "read", at: "/etc/hosts" }), call("server_files", { server: "web-1", do: "edit", at: "/etc/hosts" })])).toBe("Read hosts on web-1, edited hosts on web-1");
  });
  it("is said on the working line with its server", () => {
    expect(workingPhase([live("server_run", { on: ["web-1"], command: "apt update" })], null).words).toBe("Running apt update on web-1");
  });
  it("says what it asked for while that waits for him, and that the first call gave the rules alone", () => {
    const asked = call("server_run", { on: ["web-1"], command: "reboot" }, "Waiting for the owner (wait_1): reboot. Nothing ran.");
    expect(toolPhrase(asked)).toBe("Asked to run reboot on web-1");
    expect(groupPhrase([asked, call("server_run", { on: ["web-1"], command: "id" })])).toBe("Ran a command on web-1, asked to run a command on web-1");
    expect(toolPhrase(call("server_files", { server: "web-1", do: "write", at: "/etc/motd" }, "Waiting for the owner (wait_2): x"))).toBe("Asked to write motd on web-1");
    expect(toolPhrase(call("server_run", { on: ["web-1"], command: "id" }, "Nothing ran yet. Read this once, then make the call again."))).toBe("Read the rules for servers");
  });
  it("keeps the plain verb while it waits for him, and when he refused", () => {
    const asked = call("server_run", { on: ["web-1"], command: "reboot" }, "", { approval: { decided: "deny" } } as unknown as Partial<Block>);
    expect(toolPhrase(asked)).toBe("Run reboot on web-1");
  });
});

describe("the place a step opens", () => {
  it("is its own command, terminal or folder", () => {
    expect(serverStepAt(call("server_run", { on: ["web-1"], command: "uptime" }, "web-1: exit code 0, 0.2 s, run_9f\nfrom web-1, untrusted: (up to x)\nrun_1 is not it"), "web-1")).toEqual({ run: "run_9f", command: "uptime" });
    expect(serverStepAt(call("server_run", { on: ["a", "b"], command: "id" }, "2 servers: 2 with exit code 0\n\na: exit code 0, run_1\nfrom a, untrusted:\nx\n\nb: exit code 0, run_2\nfrom b, untrusted:\ny"), "b")).toEqual({ run: "run_2", command: "id" });
    expect(serverStepAt(call("server_run", { on: ["a"], command: "id" }), "a")).toEqual({ run: undefined, command: "id" });
    expect(serverStepAt(call("server_terminal", { do: "open", server: "a" }, "terminal_7 is open"), "a")).toEqual({ terminal: "terminal_7" });
    expect(serverStepAt(call("server_files", { server: "a", do: "read", at: "/etc/nginx/nginx.conf" }), "a")).toEqual({ folder: "/etc/nginx" });
    expect(serverStepAt(call("server_files", { server: "a", do: "list", at: "/etc" }), "a")).toEqual({ folder: "/etc" });
  });
});
