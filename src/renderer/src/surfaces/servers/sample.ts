import { emptyServersState, type Server, type ServersState } from "@shared/contract-servers";

/** What the list's bones are measured from: names and addresses of the usual lengths, never his. */
const server = (i: number, name: string, groupId: string): Server => ({
  id: `sample-${i}`, name, host: `203.0.113.${10 + i}`, port: 22, user: "root", auth: { by: "password" }, hasPassword: false, groupId, access: null, reachFrom: null, via: null,
  startIn: null, facts: null, position: i, createdBy: { who: "service" }, createdAt: 0, updatedAt: 0,
});
export const SAMPLE: ServersState = {
  ...emptyServersState({ state: "ready", why: null, build: null, updateWaits: false, startedAt: null }),
  groups: ["Production", "Testing"].map((name, position) => ({ id: name, name, access: null, position })),
  servers: ["web-1", "web-2", "db-primary", "cache-1"].map((name, i) => server(i, name, "Production")).concat(["staging", "build-linux-1", "lab"].map((name, i) => server(i + 4, name, "Testing"))),
};
