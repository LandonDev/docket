/**
 * Two whole passes of the Swift generator in one process, as JSON on stdout: what
 * scripts/gen-swift-contract.test.ts reads. A pass walks the whole wire schema and never pauses,
 * a few seconds alone and most of a minute on a loaded box. Run in the test's own worker, the passes kept vitest
 * waiting past its 60 s limit for an answer, and the guards row went red with every test passed.
 */
import { generate } from '../gen-swift-contract'

process.stdout.write(JSON.stringify([generate(), generate()]))
