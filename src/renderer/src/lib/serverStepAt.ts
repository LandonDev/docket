import { inputOf, names, str, toolOf, type ServerStepAt } from "./serverSteps";
import type { Block } from "./session";

const dirOf = (p: string): string => p.replace(/\/+$/, "").replace(/\/[^/]*$/, "") || "/";

/** Where on `server` the step is: its command, its terminal, its file's folder. */
export function serverStepAt(block: Block, server: string): ServerStepAt {
  const i = inputOf(block);
  const tool = toolOf(block);
  const detail = str(block.tool?.detail);
  const own = str(i.id);
  if (tool === "server_files") return { folder: str(i.do) === "list" || str(i.do) === "find" ? str(i.at) : dirOf(str(i.at)) };
  if (tool === "server_terminal") return { terminal: own || /\bterminal_[\w-]+/.exec(detail)?.[0] };
  if (tool === "server_run_read") return own.startsWith("run_") ? { run: own } : {};
  if (tool !== "server_run") return {};
  // "web-1: exit code 0, 0.2 s, run_9f": the host's line for each server, before what the server printed
  const lines = detail.split("\n");
  const line = lines.find((l) => l.startsWith(`${server}: `)) ?? (names(i.on).length === 1 ? lines[0] : "");
  return { run: /\brun_[\w-]+/.exec(line)?.[0], command: str(i.command) };
}
