/**
 * A turn of the event loop before each test (vitest.config.ts, under TEMP_CODE_TEST_TURNS=1: the gate's guards row).
 * vitest gives a worker 60 s to hear back from the runner, and between two tests that never wait it hears nothing: a
 * file's slow tests add up to one silence, and a run whose every test passed ends red on "Timeout calling". With a
 * turn between them, only the longest single test counts.
 */
import { beforeEach } from 'vitest'

// The real one, as a test may leave fake timers behind.
const soon = globalThis.setImmediate
beforeEach(() => new Promise<void>((done) => void soon(done)))
