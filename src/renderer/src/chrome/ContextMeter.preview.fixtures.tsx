// bun run ui:preview src/renderer/src/chrome/ContextMeter.preview.tsx#ContextMeterPreview
// Static capture shows the breakdown; #ComposerRowPreview the row with Compact. Polling and Compact need interaction.
import fixtures, { compactStates } from "./ContextMeter.fixtures";

export const ComposerRowPreviewFixtures = compactStates;

export default fixtures.map(({ name, props: { reading, usage, busy, compacting, compact } }) => ({
  name,
  props: { reading, usage, busy, compacting, compact: compact ? { state: compact.state, onPress: "fn" } : undefined },
}));
