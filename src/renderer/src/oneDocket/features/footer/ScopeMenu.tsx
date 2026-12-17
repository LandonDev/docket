import { ChevronDown } from "../../../chrome/icons";
import { RowsMenu } from "../../../chrome/menuRows";
import { Button } from "../../../components/ui/button";
import { registry } from "../../../lib/connection";
import { useSessionChrome, useSessionMeta } from "../../../lib/tcserver/store";
import { useWorkHosts } from "../../../lib/workSwitch";
import { readSnapshot } from "../../ports/features";
import { record } from "../../navigation/routes";
import type { FramePorts } from "../../ports";
import { useChatScope } from "./chats";

export function ScopeMenu({ ports }: { ports: FramePorts }) {
  const { scopeOf, choices, current, statuses } = useChatScope(ports);
  const meta = useSessionMeta(current?.sessionId);
  const pane = useSessionChrome(meta ? undefined : current?.sessionId);
  const row = meta ?? pane;
  const scope = row && scopeOf(row);
  const work = useWorkHosts();
  if (!scope || !current || !row || row.archived || statuses.get(row.environmentId)?.transport === "unauthorized") return null;
  if (row.scope === "work" && !work.has(row.environmentId)) return null;
  const hosts = readSnapshot(ports.catalog)?.hosts;
  function name(host: string) {
    for (const h of hosts ?? []) {
      if (record(h) && h.host === host && typeof h.name === "string") return h.name;
    }
    return registry.environment(host)?.name ?? host;
  }
  const options = choices(scope, work.size > 0);
  const target = scope.place + " on " + name(current.host);
  return (
    <div className="od-chat-scope" data-chat-footer="">
      <RowsMenu
        side="top"
        align="start"
        label="Switch chats"
        tip={{ label: target, side: "top" }}
        trigger={
          <Button size="sm" variant="ghost" aria-label="Switch chats" aria-description={target}>
            <span className="truncate">{scope.label}</span>
            <ChevronDown aria-hidden />
          </Button>
        }
        rows={options.map((choice) => ({
          kind: "item",
          id: choice.key,
          label: choice.label,
          checked: choice.key === scope.key,
          description: choice.copy ? choice.place + " on " + name(choice.copy.host) : choice.place,
        }))}
        onPick={(id) => {
          const choice = options.find((row) => row.key === id);
          if (choice && choice !== scope) ports.navigate(choice.route);
        }}
      />
    </div>
  );
}
