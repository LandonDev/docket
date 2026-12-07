import { TodayPreview } from "../today/TodayView.preview";

/**
 * Scheduling's section on Today among the other pillars' (a request with Approve and Decline, a poll everyone
 * answered), for `bun run ui:preview src/renderer/src/work/meet/TodayRows.preview.tsx#TodayRowsPreview`: Today's own
 * `pillars` state alone. Rendered by nothing in the app.
 */
export function TodayRowsPreview() {
  return <TodayPreview state="pillars" />;
}
