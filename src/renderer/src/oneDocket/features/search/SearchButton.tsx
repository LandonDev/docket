import { useLayoutEffect } from "react";
import { shortcutFor } from "../../../lib/settings";
import { Search } from "../../../chrome/icons";
import { IconButton } from "../../../chrome/TitleBar";
import type { FramePorts } from "../../ports";
import { publishSearchFrame } from "../../../lib/search/bridge";

export function SearchButton({ ports }: { ports: FramePorts }) {
  useLayoutEffect(() => {
    publishSearchFrame(ports);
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
      onClick={() => ports.navigate({ version: 1, kind: "utility", utility: "search" })}
    >
      <Search />
    </IconButton>
  );
}
