import { Bones } from "../../../components/bones";

export function LoadingChanges() {
  return (
    <Bones label="Loading changes">
      <div className="flex h-9 items-center px-3 text-[13px] font-medium">main</div>
      {["index.ts", "components/Project.tsx", "README.md"].map(file => (
        <div key={file} className="flex h-7 items-center gap-2 px-3 text-[13px]">
          <span>{file}</span><span className="ms-auto text-xs">+12</span>
        </div>
      ))}
    </Bones>
  );
}
