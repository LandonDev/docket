import { useLayoutEffect, useRef } from "react";
import { registry, useEnvironmentStatuses } from "../../../lib/connection";
import { useProjects } from "../../../lib/tcserver/workspaces";
import { searchScope } from "./scope";
import { shortcutFor } from "../../../lib/settings";
import { Search } from "../../../chrome/icons";
import { IconButton } from "../../../chrome/TitleBar";
import type { FramePorts } from "../../ports";
import { searchPorts } from "../../ports/search";
import { publishSearchFrame, type SearchFrame } from "../../../lib/search/bridge";

export function SearchButton({ ports }: { ports: FramePorts }) {
  const route = ports.getRoute();
  const projects = useProjects();
  const statuses = useEnvironmentStatuses();
  const prior = useRef<{ stamp: string; catalog: SearchFrame["catalog"] } | null>(null);
  useLayoutEffect(() => {
    const scope = route.kind === "utility" && route.utility === "search"
      ? searchScope(ports.identity, projects, env => registry.holds(env) && statuses.get(env)?.transport === "open")
      : null;
    // A new frame action must not restart an in-flight search.
    const stamp = JSON.stringify(scope);
    if (!prior.current || prior.current.stamp !== stamp) {
      prior.current = { stamp, catalog: scope && { getSnapshot: () => scope, subscribe: () => () => {} } };
    }
    publishSearchFrame({ ...searchPorts(ports), catalog: prior.current.catalog });
  });
  useLayoutEffect(
    () => () => {
      publishSearchFrame(null);
    },
    [],
  );
  return (
    <IconButton
      label="Search"
      shortcut={shortcutFor("App", "Search")}
      onClick={() => ports.navigate({ version: 2, kind: "utility", utility: "search" })}
    >
      <Search />
    </IconButton>
  );
}
