import type { EnvironmentStatus } from "../../lib/connection";

export const provisional = (host: string) => host === "local" || host === "web" || host.startsWith('["pending",');

export function hostOf(env: string, status: EnvironmentStatus | undefined, local: string | null) {
  if (env !== "local" && env !== "web") return env;
  return status?.lastHello?.environmentId || (env === "local" && local) || JSON.stringify(["pending", env]);
}
