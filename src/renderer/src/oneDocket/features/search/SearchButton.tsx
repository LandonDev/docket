import { useLayoutEffect } from "react";
import { shortcutFor } from "../../../lib/settings";
import { Search } from "../../../chrome/icons";
import { IconButton } from "../../../chrome/TitleBar";
import type { FramePorts } from "../../ports";
import { searchPorts } from "../../ports/search";
import { publishSearchFrame } from "../../../lib/search/bridge";

export function SearchButton({ ports }: { ports: FramePorts }) {
  useLayoutEffect(() => {
    publishSearchFrame(searchPorts(ports));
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
