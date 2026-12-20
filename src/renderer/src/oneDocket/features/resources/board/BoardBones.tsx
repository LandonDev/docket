/** A board's bones while it opens: three boxes and a note where the board will stand. No xyflow here: the cover's fallback draws them too. */
export function BoardBones() {
  return (
    <div className="relative size-full">
      <div className="absolute top-[30%] left-[22%] h-12 w-40 rounded-md border border-border" />
      <div className="absolute top-[30%] left-[48%] h-12 w-40 rounded-md border border-border" />
      <div className="absolute top-[52%] left-[35%] h-12 w-40 rounded-md border border-border" />
      <div className="absolute top-[52%] left-[62%] h-20 w-52 rounded-md bg-muted" />
    </div>
  );
}
