import { memo } from "react";
import { ChevronDown } from "../../../chrome/icons";
import { RowsMenu } from "../../../chrome/menuRows";
import { Button } from "../../../components/ui/button";
import { useSessionChrome, useSessionMeta } from "../../../lib/tcserver/store";
import { useWorkHosts } from "../../../lib/workSwitch";
import type { FramePorts } from "../../ports";
import { useFooterPorts, type FooterPorts, useChatScope } from "./chats";

export function ScopeMenu({ ports }: { ports: FramePorts }) {
  const footer = useFooterPorts(ports);
  return <Menu ports={footer} />;
}

const Menu = memo(function Menu({ ports }: { ports: FooterPorts }) {
  const { scopeOf, choices, name, current, statuses } = useChatScope(ports);
  const meta = useSessionMeta(current?.sessionId);
  const pane = useSessionChrome(meta ? undefined : current?.sessionId);
  const row = meta ?? pane;
  const scope = row && scopeOf(row);
  const work = useWorkHosts();
  if (!scope || !current || !row || row.archived || statuses.get(row.environmentId)?.transport === "unauthorized") return null;
  if (row.scope === "work" && !work.has(row.environmentId)) return null;
  const options = choices(scope, work.size > 0);
  const target = scope.place + " on " + name(current.host, row.environmentId);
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
});
