// Out of the React Compiler's hands: static drawings of a wait, the same every render, so a memo of them saves no
// work and its cache code is first-paint bytes for nothing (scripts/check-bundle-size.ts).
"use no memo";

import { Bone, Bones } from "../components/bones";

/**
 * Rail rows in bones while what lands is on its way: each in a rail row's box (28px, its 16px glyph, 13px words),
 * from the names given. One drawing for every rail wait that is a list of rows (the column's threads, a Work job's
 * views, the settings list), so the first paint carries it once. `label` is what a reader hears; "" where the box
 * around it is hidden or already says it.
 */
export function RailRowBones({ names, label = "", className, ...rest }: { names: readonly string[]; label?: string; className: string } & { [data: `data-${string}`]: string | boolean | undefined; "aria-hidden"?: boolean }) {
  return (
    <div className={className} {...rest}>
      <Bones label={label}>
        <div className="flex flex-col gap-1">
          {names.map((name) => (
            <div key={name} className="flex h-7 items-center gap-2 px-3 text-[13px]">
              <Bone className="size-4 rounded-sm" />
              <span className="min-w-0 truncate">{name}</span>
            </div>
          ))}
        </div>
      </Bones>
    </div>
  );
}
