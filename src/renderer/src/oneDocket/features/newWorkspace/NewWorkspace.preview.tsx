import { ProjectFields, WorkspaceDialog } from "./NewWorkspace";
import { SectorPicker } from "./SectorPicker";
import type { Directory } from "./useSectors";

type Scene = "project" | "code" | "noPermission" | "workOff" | "pending" | "error" | "sectorUsed";
const account = { issuer: "https://fixture.test", ownerId: "sample", session: "sample" };
const sector = "s_0123456789abcdef01234567";
const directory: Directory = {
  account, state: "ready", busy: false, canManage: true, pending: undefined, retry: () => {}, apply: async () => undefined,
  data: {
    ...account, version: 1, revision: 1, canManage: true,
    rows: [{ key: sector, label: "Trails", order: 0, taskPrefix: "TR", builtIn: false, archivedAt: null }],
  },
};

export function NewWorkspacePreview({ scene = "project" }: { scene?: Scene }) {
  const pending = scene === "pending";
  const used = scene === "sectorUsed";
  const name = scene === "project" ? "" : "Trail maps";
  const error = used ? "Field guide already uses this sector." : scene === "error" ? "Work is out of reach. Try again when it reconnects." : null;
  const home = scene === "workOff" ? null : "sample";
  return (
    <WorkspaceDialog home={home} start={scene === "code" ? "code" : "job"}
      pending={pending} close={() => {}} chooseFolder={() => {}}>
      {home && scene !== "noPermission" && (
        <ProjectFields name={name} onName={() => {}} pending={pending} valid={!!name && !used} error={error} close={() => {}}>
          <SectorPicker environmentId={home} value={used ? sector : null} directory={directory} disabled={pending} onChange={() => {}} />
        </ProjectFields>
      )}
    </WorkspaceDialog>
  );
}
