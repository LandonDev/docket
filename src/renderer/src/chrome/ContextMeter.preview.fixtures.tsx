// bun run ui:preview src/renderer/src/chrome/ContextMeter.preview.tsx#ContextMeterPreview
// Static capture shows the breakdown; #ComposerRowPreview the row with Compact. Polling and Compact need interaction.
import fixtures, { compactStates } from "./ContextMeter.fixtures";

export const ComposerRowPreviewFixtures = compactStates;

export default fixtures.map(({ name, props }) => {
  const { reading, usage, busy, compacting, compact } = props;
  const read = "read" in props ? props.read : undefined;
  return {
    name,
    props: { reading, usage, busy, compacting, read, onRetry: read === "failed" ? "fn" : undefined, compact: compact ? { state: compact.state, onPress: "fn" } : undefined },
  };
});
