import type { Server, ServerKey } from "@shared/contract-servers";
import { confirmAction } from "../../chrome/confirmQueue";
import type { ServersPartProps } from "./parts";
import { lineOf } from "./said";

/** One key off one server, asked first; the service refuses the only way in, and the confirm says why. */
export const takeOff = (call: ServersPartProps["call"], key: ServerKey, server: Server): Promise<boolean> =>
  confirmAction({
    title: `Take ${key.name} off ${server.name}?`,
    body: server.auth.by === "key" && server.auth.keyId === key.id ? "Docket signs in there with another key or the password from then on." : undefined,
    action: "Take off",
    danger: true,
    run: () =>
      call("servers.keys.uninstall", { id: key.id, serverId: server.id }).then(
        () => {},
        (err: unknown) => Promise.reject(new Error(lineOf(err))),
      ),
  });
