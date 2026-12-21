import type { ProjectMeta, WorkspaceMeta } from "../../../lib/tcserver/types";
import { WorktreeControl } from "./WorktreeControl";
import { worktreePicks } from "./worktree";

// Where a repo draft's thread works, as the draft row shows it, on made-up names, for `bun run ui:preview
// src/renderer/src/oneDocket/features/project/WorktreeControl.preview.tsx#WorktreeControlPreview`. Rendered by
// nothing in the app.

type Scene = "folder" | "loading" | "unread" | "worktree" | "new" | "unnamed" | "many" | "narrow" | "branches";
const repo = { id: "repo0", environmentId: "preview-box", name: "Plant guide", path: "/sites/plant-guide", git: true, createdAt: 1 } as WorkspaceMeta;
const made = (id: string, branch: string, name = branch, createdAt = 1): ProjectMeta => ({
  id, environmentId: repo.environmentId, workspaceId: repo.id, name, mode: "worktree", branch,
  cwd: `/home/preview/.temp-code/worktrees/${id}`, archived: false, createdAt,
});
const FEW = [made("beds", "raised-beds", "raised-beds", 3), made("swap", "tc/seed-swap", "Seed swap", 2)];
const MANY = [...FEW, ...["frost-dates", "compost", "tool-shed", "watering", "herb-wall", "greenhouse", "bee-hotel"].map((b, i) => made(b, b, b, 10 + i))];
const branches = {
  list: { locals: ["main", "raised-beds", "tc/seed-swap", "spring-plan"], remotes: ["origin/main", "origin/spring-plan", "origin/late-frost"], current: "main" },
  error: null,
};
// A repo with more branches than a list can be scanned for: the start takes a field that filters.
const MANY_BRANCHES = {
  list: { ...branches.list, locals: [...branches.list.locals, ...Array.from({ length: 40 }, (_, i) => `bed-${String(i + 1).padStart(2, "0")}`)] },
  error: null,
};
const idle = () => {};

export function WorktreeControlPreview({ scene = "folder" }: { scene?: Scene }) {
  const id = `preview-${scene}`;
  worktreePicks.set(id, scene === "new" ? { branch: "late-frost-fix", baseRef: "origin/main" } : scene === "unnamed" ? { branch: "", baseRef: null } : null);
  return (
    // The draft row's own box: 28px, 12px muted text, the control among its neighbours' room.
    <div className={`@container/draft-row flex h-7 items-center gap-1 px-1.5 text-xs text-muted-foreground ${scene === "narrow" ? "w-80" : "w-[36rem]"}`}>
      <WorktreeControl
        sessionId={id}
        repo={repo}
        worktrees={scene === "many" ? MANY : FEW}
        current={scene === "worktree" || scene === "narrow" ? FEW[1] : undefined}
        folder={{ branch: scene === "loading" || scene === "unread" ? null : "main", settled: scene !== "loading" }}
        enabled
        onClose={idle}
        branches={scene === "branches" ? MANY_BRANCHES : branches}
      />
    </div>
  );
}
