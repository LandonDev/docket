import { registry } from "../../../lib/connection";
import type { AppSearchHit } from "../../../lib/appSearch";
import type { OpenFileFn } from "../../../lib/search";
import { sessionStore } from "../../../lib/tcserver/store";
import { workspaceStore } from "../../../lib/tcserver/workspaces";
import { choose, stillChosen, workEnterPort, workSwitch } from "../../../lib/workSwitch";
import { tellOpened } from "../../../work/search/hosts";
import { currentCopy } from "../../switch/paneOwnership";
import { id, record } from "../../navigation/routes";
import { searchFrame, unavailable } from "./bridge";
import { permitted, type ProjectResult, type WorkResult } from "./scope";

export function openResult(
  result: AppSearchHit | WorkResult,
  openFile: OpenFileFn,
  openNote?: (environmentId: string, noteId: string) => void,
  split?: (id: string, seq: number | undefined, host: string) => void,
) {
  const ports = searchFrame();
  const env = result.host;
  if (!env || !ports) return unavailable();
  const status = registry.statusOf(env);
  if (!permitted(status, result.kind === "work")) return unavailable();
  const host = status.lastHello?.environmentId || env;
  switch (result.kind) {
    case "conversation":
    case "message": {
      const meta = sessionStore.metaOf(result.sessionId);
      if (!meta || meta.environmentId !== env || meta.archived || meta.parentId || (meta.scope === "work" && !workSwitch.hosts().has(env)))
        return unavailable();
      const seq = result.kind === "message" ? result.seq : undefined;
      if (split) split(result.sessionId, seq, env);
      else ports.openThread({ host, sessionId: result.sessionId }, seq);
      return;
    }
    case "project": {
      const { target } = result as ProjectResult;
      if (!target || target.host !== host) return unavailable();
      ports.navigate({ version: 1, kind: "workspace", target });
      return;
    }
    case "file":
    case "content":
      openFile(result.path, result.line === undefined ? undefined : { line: result.line, column: result.column ?? 1 }, { searchHost: env });
      return;
    case "note":
      openNote?.(env, result.noteId);
      return;
    case "work": {
      const { hit, workspace } = result;
      const job = currentCopy(workspace, workspaceStore.getSnapshot());
      if (!job || job.id !== hit.workspaceId || job.environmentId !== env || job.kind !== "work" || !workSwitch.hosts().has(env))
        return unavailable();
      const { open } = hit;
      if (open.to === "file") {
        // Load Files only on a press. A later choice must win over a slow chunk.
        const mine = choose();
        void import("../../../work/files/openFrom").then(({ openInFiles }) => {
          if (!stillChosen(mine, null, "")) return;
          const enter = workEnterPort.get();
          if (!enter || !currentCopy(job, workspaceStore.getSnapshot()) || !permitted(registry.statusOf(env), true)) return unavailable();
          enter(
            job.path,
            () => {
              void openInFiles(job, { ref: open.ref as import("@shared/work").CanvasSource, name: open.name }).then(
                () => tellOpened(env, hit),
                () => unavailable(),
              );
            },
            { workspaceId: job.id, environmentId: env, sector: job.sector ?? null },
          );
        }, () => unavailable());
        return;
      }
      if (!job.sector || open.to !== "view" || !record(open.with)) return unavailable();
      const key = open.view === "tasks" ? "task" : open.view === "mail" ? "mail" : open.view === "projects" ? "project" : null;
      if (!key || !id(open.with[key])) return unavailable();
      ports.navigate({ version: 1, kind: "page", target: { host, workspaceId: job.id }, page: { view: open.view, [key]: open.with[key] } });
      tellOpened(env, hit);
    }
  }
}
