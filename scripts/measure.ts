import { helper } from '../tests/native-host'
import { host } from '../tests/host'
import { Tracker } from '../controller/tracking'
import assert from 'node:assert/strict'

// Отдельный сборочный тест. Не обращается к системной камере или рабочему порту.
const fixture = await helper()
try {
  const c = fixture.client()
  assert.equal(await c.next(), 'online')
  c.send('start')
  assert.equal(await c.next(), 'running')
  const h = await host(Date.now)
  for (const type of ['connect', 'paired', 'ready', 'start'] as const) h.send({ type })
  const tracker = new Tracker()
  for (const visible of [false, true]) {
    c.send(visible ? 'show' : 'hide')
    const t0 = performance.now()
    let images = 0,
      previous = 0,
      maxGap = 0
    const delays: number[] = []
    while (performance.now() - t0 < 60000) {
      const result = await c.next()
      assert.ok(typeof result === 'object')
      const { time, width, height, detections, jpeg } = result
      if (jpeg) images++
      const hands = tracker.update(detections, width, height, performance.now()).map((x) => x.hand)
      h.send({ type: 'frame', time, hands })
      assert.equal(h.state.frameTime, time)
      delays.push(Date.now() - time)
      if (previous) maxGap = Math.max(maxGap, time - previous)
      previous = time
    }
    delays.sort((a, b) => a - b)
    console.log(
      JSON.stringify({
        synthetic: true,
        visible,
        events: delays.length,
        hz: +((delays.length * 1000) / (performance.now() - t0)).toFixed(2),
        images,
        medianMs: delays[Math.floor(delays.length / 2)],
        maxGap,
      }),
    )
  }
  c.send('stop')
} finally {
  fixture.close()
}
