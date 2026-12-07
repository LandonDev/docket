import { useEffect } from "react";
import { TodayPreview } from "../today/TodayView.preview";

/**
 * Scheduling's section on Today among the other pillars' (a request with Decline and Approve, a poll everyone
 * answered), for `bun run ui:preview src/renderer/src/work/meet/TodayRows.preview.tsx#TodayRowsPreview`: Today's own
 * `pillars` state alone, the request's row drawn as the pointer over it draws it (its verbs shown, through the
 * `data-hover-held` look index.css keeps). Rendered by nothing in the app.
 */
export function TodayRowsPreview() {
  useEffect(() => {
    const tick = setInterval(() => {
      const row = document.querySelector<HTMLElement>('[data-today-row="meet:booking.asked:b1"]');
      if (!row) return;
      row.setAttribute("data-hover-held", "");
      clearInterval(tick);
    }, 10);
    return () => clearInterval(tick);
  }, []);
  return <TodayPreview state="pillars" />;
}
