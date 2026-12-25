import { CopiesList } from "../files/CopiesList";
import { useComputers } from "../files/computers";
import type { ServersPartProps } from "../parts";

/** Every copy under way and ended (docs/agents/servers.md "8. Files screen"); nothing while there is none. */
export function Body({ state, call }: ServersPartProps) {
  return <CopiesList state={state} computers={useComputers()} call={call} />;
}
