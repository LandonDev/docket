import { plainForm } from "./plainVerb";
import type { Block } from "./session";
import type { ToolKind } from "./toolPhrase";

/**
 * A thread's server call as a step of its transcript: what it did, on which server, and the place it opens there
 * (docs/agents/servers.md "9. Terminals in threads"). Read from the call's own input and the head of its answer, so a
 * step reads the same after the thread ended and the server is gone. First paint: plain values in and out.
 */
export interface ServerStep {
  verb: string;
  object: string;
  /** the object's full form */
  title?: string;
  /** the servers it was for, by name as the agent gave them; empty for a call about none */
  on: string[];
  glyph: ToolKind | "delete";
  /** it ran a command: a run of them is counted */
  runs: boolean;
  /** it waits for his yes, and did nothing yet */
  waits?: true;
}

/** What a press of the server's name brings into view there. */
export interface ServerStepAt {
  run?: string;
  terminal?: string;
  /** a command whose id the answer does not hold (it still runs, or was cut): the newest of these words */
  command?: string;
  /** a file: the folder it is in */
  folder?: string;
}

export const str = (v: unknown): string => (typeof v === "string" ? v : "");
export const names = (v: unknown): string[] => (Array.isArray(v) ? v.filter((n): n is string => typeof n === "string" && n !== "") : str(v) ? [str(v)] : []);
const oneLine = (s: string): string => s.trim().replace(/\s+/g, " ");
const baseOf = (p: string): string => p.replace(/\/+$/, "").split("/").pop() || p;

export const inputOf = (block: Block): Record<string, unknown> => {
  const i = block.tool?.input;
  return i && typeof i === "object" && !Array.isArray(i) ? (i as Record<string, unknown>) : {};
};
/** `mcp__app__server_run`, `app.server_run`, `server_run` → `server_run` */
export const toolOf = (block: Block): string => (block.tool?.name ?? "").replace(/^.*(?:__|\.)/, "");
export const isServerCall = (block: Block): boolean => /^server_(list|run|run_read|terminal|files|transfer|setup|key|link|web)$/.test(toolOf(block));

/** The server an answer is from, for a call that named only a terminal or a command. The host writes that line first. */
const answered = (block: Block): string[] => {
  const hit = /^from (.{1,80}?), untrusted:/m.exec(str(block.tool?.detail));
  return hit ? [hit[1]] : [];
};

type Words = [past: string, live: string];
const FILES: Record<string, Words> = {
  list: ["Listed", "Listing"],
  find: ["Searched", "Searching"],
  info: ["Looked at", "Looking at"],
  read: ["Read", "Reading"],
  write: ["Wrote", "Writing"],
  edit: ["Edited", "Editing"],
  folder: ["Created", "Creating"],
  move: ["Moved", "Moving"],
  delete: ["Deleted", "Deleting"],
  mode: ["Changed the rights of", "Changing the rights of"],
  owner: ["Changed the owner of", "Changing the owner of"],
  link: ["Linked", "Linking"],
};
const FILE_GLYPH: Record<string, ServerStep["glyph"]> = { list: "list", find: "search", write: "write", folder: "list", edit: "edit", move: "edit", delete: "delete", info: "read", read: "read" };
const COPY: Record<string, Words> = {
  start: ["Copied", "Copying"],
  status: ["Checked a copy", "Checking a copy"],
  pause: ["Paused a copy", "Pausing a copy"],
  resume: ["Went on with a copy", "Going on with a copy"],
  stop: ["Stopped a copy", "Stopping a copy"],
  answer: ["Answered a copy", "Answering a copy"],
};
const SETUP: Record<string, Words> = {
  add: ["Added", "Adding"],
  change: ["Changed", "Changing"],
  test: ["Tested", "Testing"],
  group: ["Grouped", "Grouping"],
  access: ["Set access for", "Setting access for"],
  password: ["Asked for the password of", "Asking for the password of"],
  trust: ["Asked to trust", "Asking to trust"],
  remove: ["Asked to remove", "Asking to remove"],
};
const KEY: Record<string, Words> = {
  list: ["Listed", "Listing"],
  make: ["Made", "Making"],
  rename: ["Renamed", "Renaming"],
  install: ["Installed", "Installing"],
  uninstall: ["Took off", "Taking off"],
  replace: ["Replaced", "Replacing"],
  remove: ["Asked to remove", "Asking to remove"],
  passphrase: ["Asked for the passphrase of", "Asking for the passphrase of"],
};

/** The step's words; null for any other call. `live`: in the present. */
export function serverStep(block: Block, live: boolean): ServerStep | null {
  const step = stepOf(block, live);
  if (!step || live || !str(block.tool?.detail).startsWith("Waiting for the owner")) return step;
  const verb = step.verb.startsWith("Asked") ? step.verb : `Asked to ${plainForm(step.verb).toLowerCase()}`;
  return { ...step, verb, runs: false, waits: true };
}

function stepOf(block: Block, live: boolean): ServerStep | null {
  if (!isServerCall(block)) return null;
  const i = inputOf(block);
  const said = str(block.tool?.detail);
  // a thread's first call gives it the rules and runs nothing (server/servers/toolCalls.ts)
  if (said.startsWith("Nothing ran yet.")) return { verb: "Read", object: "the rules for servers", on: [], glyph: "read", runs: false };
  const act = str(i.do);
  const say = (words: Words | undefined, fallback: Words): string => (words ?? fallback)[live ? 1 : 0];
  const step = (verb: string, object: string, over: Partial<ServerStep> = {}): ServerStep => ({ verb, object, on: [], glyph: "run", runs: false, ...over });
  switch (toolOf(block)) {
    case "server_run": {
      const command = str(i.command);
      return step(live ? "Running" : "Ran", oneLine(command), { title: command.includes("\n") ? command : undefined, on: names(i.on), runs: true });
    }
    case "server_run_read": {
      const on = names(i.on);
      return step(i.stop === true ? (live ? "Stopping" : "Stopped") : live ? "Reading" : "Read", i.stop === true ? "a command" : "its output", { on: on.length ? on : answered(block) });
    }
    case "server_terminal": {
      const on = names(i.server).length ? names(i.server) : answered(block);
      const keys = names(i.keys);
      if (act === "type") return step(live ? "Typing" : "Typed", oneLine(str(i.text)) || keys.join(" "), { on });
      return step(act === "open" ? (live ? "Opening" : "Opened") : act === "close" ? (live ? "Closing" : "Closed") : live ? "Reading" : "Read", act === "open" ? "a terminal" : "the terminal", { on });
    }
    case "server_files": {
      const at = str(i.at);
      const whole = act === "list" || act === "find";
      const object = act === "find" ? `for ${str(i.name)}` : whole ? at : baseOf(at);
      return step(say(FILES[act], FILES.info), object, { title: at && at !== object ? at : undefined, on: names(i.server), glyph: FILE_GLYPH[act] ?? "edit" });
    }
    case "server_transfer": {
      const from = names(i.from);
      if (act !== "start") return step(say(COPY[act], COPY.status), "", { glyph: "write" });
      const to = str(i.to);
      return step(say(COPY.start, COPY.start), `${from.length === 1 ? baseOf(from[0]) : `${from.length} items`}${to ? ` to ${to}` : ""}`, { title: from.join("\n") || undefined, glyph: "write" });
    }
    case "server_setup":
      return step(say(SETUP[act], SETUP.change), str(i.name) || str(i.server) || str(i.group) || str(i.host), { glyph: "tool" });
    case "server_key":
      return step(say(KEY[act], KEY.list), act === "list" ? "the keys" : str(i.key) || str(i.name) || "a key", { on: act === "install" || act === "uninstall" ? names(i.server) : [], glyph: "tool" });
    case "server_link":
      return step(act === "remove" ? (live ? "Unlinking" : "Unlinked") : act === "test" ? (live ? "Testing the link from" : "Tested the link from") : live ? "Linking" : "Linked", `${str(i.from)} to ${str(i.to)}`, { glyph: "tool" });
    case "server_web": {
      const port = i.port ? `port ${i.port}` : "a web app";
      const on = names(i.server);
      if (act === "ports") return step(live ? "Listing" : "Listed", "the ports", { on, glyph: "list" });
      if (act === "list") return step(live ? "Listing" : "Listed", "its web apps", { glyph: "list" });
      return step(act === "open" ? (live ? "Opening" : "Opened") : live ? "Closing" : "Closed", act === "open" && str(i.host) ? `${str(i.host)}:${i.port}` : port, { on, glyph: "tool" });
    }
    default:
      return step(live ? "Listing" : "Listed", "the servers", { glyph: "list" });
  }
}

/** "web-1", "web-1 and web-2", "4 servers" */
export const serversOn = (on: readonly string[]): string => (on.length > 2 ? `${on.length} servers` : on.join(" and "));

/** One step in a group's line: "read nginx.conf on web-1". A command's own words are its row's. */
export function serverPhrase(step: ServerStep): string {
  const what = step.runs || (step.waits && step.glyph === "run") ? "a command" : step.object;
  return `${[step.verb, what].filter(Boolean).join(" ")}${step.on.length ? ` on ${serversOn(step.on)}` : ""}`;
}

/** A stretch of server steps in the group's line: its commands counted, on the servers they were for, then the rest once each. */
export function serverPhrases(steps: readonly ServerStep[], live: boolean): string[] {
  const runs = steps.filter((s) => s.runs);
  const on = [...new Set(runs.flatMap((s) => s.on))];
  const out = runs.length ? [`${live ? "Running" : "Ran"} ${runs.length === 1 ? "a command" : `${runs.length} commands`}${on.length ? ` on ${serversOn(on)}` : ""}`] : [];
  // reading a command's output or a terminal's screen says nothing beside the command itself
  for (const s of steps) if (!s.runs && (s.waits || !(runs.length && s.glyph === "run"))) out.push(serverPhrase(s));
  return [...new Set(out)];
}
