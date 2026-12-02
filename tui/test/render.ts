// Tracked testRender wrapper. A raw testRender() leaves its CliRenderer (and
// every ArcReactor/poll setInterval it started) alive after the test ends —
// the solid root is never disposed. Across the suite those orphaned 100ms
// timers accumulate and starve later render passes, flaking frame-timing
// tests (widget-in-chat, replay stepping). This tracks every renderer and
// destroys it after each test, so each starts on a clean event loop.

import { testRender } from "@opentui/solid"
import { afterEach } from "bun:test"

type Setup = Awaited<ReturnType<typeof testRender>>

const active: Setup[] = []

export async function render(
  node: Parameters<typeof testRender>[0],
  opts?: Parameters<typeof testRender>[1],
): Promise<Setup> {
  const setup = await testRender(node, opts)
  const waitForFrame = setup.waitForFrame
  setup.waitForFrame = async (predicate, options) => {
    if (options?.maxPasses !== undefined) return waitForFrame(predicate, options)
    // An idle renderer can still be waiting for a WebSocket response or Markdown worker.
    const deadline = performance.now() + 2500
    while (performance.now() < deadline) {
      await Bun.sleep(20)
      const frame = setup.captureCharFrame()
      if (await predicate(frame)) return frame
    }
    return waitForFrame(predicate, options)
  }
  active.push(setup)
  return setup
}

afterEach(() => {
  for (const setup of active.splice(0)) {
    try {
      setup.renderer.destroy()
    } catch {
      // already torn down
    }
  }
})
