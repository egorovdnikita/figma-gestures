import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision'
import { Tracker, type Point } from './tracking'
import type { Frame } from '../shared/types'

export type Result =
  | { type: 'loaded' | 'reset' | 'model-error' | 'camera-error' }
  | ({ type: 'result'; stage: number; progress: number; points: Point[][] } & Frame)

// В библиотеке есть встроенный транспорт метрик. Из воркера разрешены
// только чтение локальной модели и загрузка WebAssembly.
const localFetch = self.fetch.bind(self)
self.fetch = (input, init) => {
  const request = new Request(input, init)
  const url = new URL(request.url)
  if (
    url.origin !== self.location.origin ||
    request.method !== 'GET' ||
    !(url.pathname === '/model.task' || url.pathname.startsWith('/wasm/'))
  ) {
    return Promise.reject(new TypeError('Внешний запрос заблокирован'))
  }
  return localFetch(request, { redirect: 'error' })
}

const send = (message: Result) => self.postMessage(message)
let preview = true
let model: HandLandmarker

async function load() {
  try {
    model = await HandLandmarker.createFromOptions(await FilesetResolver.forVisionTasks('/wasm'), {
      baseOptions: { modelAssetPath: '/model.task', delegate: 'CPU' },
      runningMode: 'VIDEO',
      numHands: 2,
      minHandDetectionConfidence: 0.65,
      minHandPresenceConfidence: 0.65,
      minTrackingConfidence: 0.6,
    })
    send({ type: 'loaded' })
  } catch {
    send({ type: 'model-error' })
  }
}

let tracker = new Tracker()
function detect(frame: VideoFrame) {
  try {
    const calibration = tracker.calibration
    const at = performance.now()
    const { landmarks, handedness } = model.detectForVideo(frame, at)
    const time = Date.now()
    const observations = tracker.update(
      landmarks.map((points, i) => ({
        points,
        side: handedness[i]?.[0]?.categoryName ?? '',
        score: handedness[i]?.[0]?.score ?? 0,
      })),
      frame.displayWidth,
      frame.displayHeight,
      at,
    )
    send({
      type: 'result',
      time,
      stage: calibration.stage,
      progress: calibration.progress,
      points: preview ? observations.map((o) => o.points) : [],
      hands: calibration.ready ? observations.map((o) => o.hand) : [],
    })
  } catch {
    send({ type: 'camera-error' })
  } finally {
    frame.close()
  }
}

self.onmessage = ({ data }) => {
  if (data.reset) {
    tracker = new Tracker()
    send({ type: 'reset' })
  } else if ('preview' in data) preview = data.preview
  else if (data.frame) detect(data.frame)
}
void load()
