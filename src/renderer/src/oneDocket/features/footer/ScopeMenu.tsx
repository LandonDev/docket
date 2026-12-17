import { memo } from "react";
import { ChevronDown } from "../../../chrome/icons";
import { RowsMenu } from "../../../chrome/menuRows";
import { Button } from "../../../components/ui/button";
import { registry } from "../../../lib/connection";
import { useSessionChrome, useSessionMeta } from "../../../lib/tcserver/store";
import { project } from "../../../stores/project";
import { WORK_CHATS, workspaceByPath, workspaceStore } from "../../../lib/tcserver/workspaces";
import { choose, useWorkHosts, workStartPort, workSwitch } from "../../../lib/workSwitch";
import type { FramePorts } from "../../ports";
import { useFooterPorts, type FooterPorts, useChatScope } from "./chats";
import type { Choice } from "./scopes";

export function ScopeMenu({ ports }: { ports: FramePorts }) {
  const footer = useFooterPorts(ports);
  return <Menu ports={footer} />;
}

// The shell owns the unsent draft, the composer and chooseCopy. Resolve
// the destination again on press. Never start in the previous folder.
export function pick(ports: FooterPorts, { route }: Choice) {
  const key = route.workspaceKey;
  const start = workStartPort.get();
  if (key === "chats" || key === "workChats") {
    if (!start || (key === "workChats" && !workSwitch.anyOn())) return ports.navigate(route);
    choose();
    // These are homes, never folders to add to project recents.
    const home = key === "workChats" ? WORK_CHATS : "~";
    project.setProjectCwd(home);
    start(null, home);
    return;
  }
  const group = ports.identity.groups.get(key);
  const row = group?.kind === "job" ? group.home : group?.leader;
  const native = workspaceStore.getSnapshot();
  const projectId = route.kind === "workspace" ? route.projectId ?? null : null;
  if (!start || !row || !group || !group.copies.includes(workspaceByPath(native.workspaces, row.path)!) ||
      !group.copies.some(w => registry.link(w.environmentId)?.connected) ||
      (projectId && !native.projects.some(p => p.id === projectId && !p.archived &&
        group.copies.some(w => w.environmentId === p.environmentId && w.id === p.workspaceId)))) {
    // The frame reports a stale or unreachable target and owns Retry.
    return ports.navigate(route);
  }
  choose();
  start(projectId, row.path);
}

const Menu = memo(function Menu({ ports }: { ports: FooterPorts }) {
  const { scopeOf, choices, current, statuses } = useChatScope(ports);
  const meta = useSessionMeta(current?.sessionId);
  const pane = useSessionChrome(meta ? undefined : current?.sessionId);
  const row = meta ?? pane;
  const scope = row && scopeOf(row);
  const work = useWorkHosts();
  if (!scope || !current || !row || row.archived || statuses.get(row.environmentId)?.transport === "unauthorized") return null;
  if (row.scope === "work" && !work.has(row.environmentId)) return null;
  const options = choices(scope, work.size > 0);
  const label = "New thread in";
  return (
    <div className="od-chat-scope" data-chat-footer="">
      <RowsMenu
        side="top"
        align="start"
        label={label}
        tip={{ label: label + " " + scope.label, side: "top" }}
        trigger={
          <Button size="sm" variant="ghost" aria-label={label} aria-description={scope.place}>
            <span className="truncate">{scope.label}</span>
            <ChevronDown aria-hidden />
          </Button>
        }
        rows={options.map(({ key, label, description }) => ({ kind: "item", id: key, label, description, checked: key === scope.choice }))}
        onPick={(id) => {
          const choice = options.find(option => option.key === id);
          if (choice) pick(ports, choice);
        }}
      />
    </div>
  );
});
