import type { InlineOp } from "work-kit/formats/diff";
import { cn } from "../../lib/cn";

const INS = "rounded-[2px] bg-(--add-bg) box-decoration-clone";
// Removed words keep 70% of the ink, so they read on the tint in both themes.
const DEL = "rounded-[2px] bg-(--del-bg) box-decoration-clone text-(--soft-foreground) line-through decoration-[color-mix(in_srgb,var(--destructive)_70%,transparent)]";

/** Words taken out struck, words put in washed; taken words then new ones read as two, a space's width apart, as Compare draws them. */
export function Runs({ ops }: { ops: InlineOp[] }) {
  return (
    <>
      {ops.map((op, i) => (
        <span key={i} className={cn(op.op === "+" && INS, op.op === "-" && DEL, op.op === "+" && ops[i - 1]?.op === "-" && "ms-1.5")}>
          {op.text}
        </span>
      ))}
    </>
  );
}
