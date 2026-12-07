import { useEffect } from "react";
import { TodayPreview } from "../today/TodayView.preview";

/**
 * Scheduling's section on Today among the other pillars' (requests with Decline and Approve, two of them on one far
 * date, a poll everyone answered), for `bun run ui:preview src/renderer/src/work/meet/TodayRows.preview.tsx#TodayRowsPreview`: Today's own
 * `pillars` state alone, the far date's two requests drawn as the pointer over them draws them (their verbs shown,
 * each its date and clock beside them, through the `data-hover-held` look index.css keeps), the near one at rest. Rendered by nothing in the app.
 */
export function TodayRowsPreview() {
  useEffect(() => {
    const tick = setInterval(() => {
      // The far date's two requests drawn as the pointer and the keys leave them: their verbs shown, each its time.
      const rows = ["b2", "b3"].map((id) => document.querySelector<HTMLElement>(`[data-today-row="meet:booking.asked:${id}"]`));
      if (rows.some((row) => !row)) return;
      for (const row of rows) row!.setAttribute("data-hover-held", "");
      clearInterval(tick);
    }, 10);
    return () => clearInterval(tick);
  }, []);
  return <TodayPreview state="pillars" />;
}
