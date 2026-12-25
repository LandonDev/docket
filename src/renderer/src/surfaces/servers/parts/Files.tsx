import { FilesScreen } from "../files/FilesScreen";
import { useComputers } from "../files/computers";
import type { ServersPartProps } from "../parts";

/** Files on his servers and computers, two folders side by side (docs/agents/servers.md "8. Files screen"). */
export function Body(props: ServersPartProps) {
  return <FilesScreen {...props} computers={useComputers()} />;
}
