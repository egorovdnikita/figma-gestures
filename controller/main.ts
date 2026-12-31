import { WS_URL, encode, receiver } from '../shared/protocol'
import type { FromCamera } from '../shared/types'
import { prompts } from './tracking'
import { handView } from './visual'
import { drawExamples } from './examples'
import type { Result } from './worker'
import { framePump } from './frames'

type Processor = new (options: { track: MediaStreamTrack; maxBufferSize: number }) => {
  readable: ReadableStream<VideoFrame>
}

const statusLabel = document.querySelector<HTMLElement>('#status')!
const hint = document.querySelector<HTMLElement>('#hint')!
const form = document.querySelector('form')!
const code = document.querySelector('input')!
const reset = document.querySelector<HTMLButtonElement>('#reset')!
const start = document.querySelector<HTMLButtonElement>('#start')!
const guide = document.querySelector<HTMLElement>('#guide')!
const actions = document.querySelector<HTMLElement>('#actions')!
const toggle = document.querySelector<HTMLButtonElement>('#toggle')!
const disconnect = document.querySelector<HTMLButtonElement>('#disconnect')!
const video = document.querySelector('video')!
const preview = document.querySelector<HTMLElement>('#preview')!
const placeholder = document.querySelector<HTMLElement>('#placeholder')!
const view = handView(document.querySelector<HTMLCanvasElement>('#preview canvas')!, video)
const noHand = document.querySelector<HTMLElement>('#noHand')!
const moveGuide = document.querySelector<HTMLElement>('#moveGuide')!
const instruction = document.querySelector<HTMLElement>('.instruction')!
const progress = document.querySelector('progress')!
const broken = 'Связь прервана. Введи новый код из плагина'
const unavailable = 'Камера недоступна. Проверь подключение и введи новый код'
const missing = 'Не удалось загрузить модель. Пересобери проект и введи новый код'

function errorText(reason: unknown) {
  switch ((reason as DOMException)?.name) {
    case 'NotAllowedError':
      return 'Разреши доступ к камере в настройках Chrome и введи новый код'
    case 'NotReadableError':
      return 'Камера занята. Закрой другие приложения с камерой и введи новый код'
    case 'NotFoundError':
      return 'Камера не найдена. Подключи её и введи новый код'
    default:
      return unavailable
  }
}

function connect(pairCode: string) {
  const socket = new WebSocket(WS_URL)
  const receive = receiver('camera')
  let seq = 0
  let stopped = false
  let paired = false
  let ready = false
  let resetting = false
  let stage = -1
  let worker: Worker | undefined
  let stream: MediaStream | undefined
  let heartbeat = performance.now()
  let lastProbe = -Infinity
  let pump: ReturnType<typeof framePump> | undefined
  let lastFrame = Infinity
  let loading = Infinity

  function stop(error?: string, status?: number) {
    if (stopped) return
    stopped = true
    clearInterval(timer)
    pump?.stop()
    worker?.terminate()
    stream?.getTracks().forEach((track) => track.stop())
    if (status && socket.readyState === WebSocket.OPEN) socket.close(status)
    else socket.close()
    video.srcObject = null
    document.removeEventListener('visibilitychange', visibility)
    view.clear()
    video.hidden = moveGuide.hidden = noHand.hidden = true
    placeholder.hidden = guide.hidden = instruction.hidden = false
    preview.dataset.ready = 'false'
    form.hidden = false
    reset.hidden = toggle.hidden = actions.hidden = progress.hidden = true
    statusLabel.textContent = 'Нет связи'
    statusLabel.dataset.state = 'off'
    hint.dataset.error = error ? 'yes' : 'no'
    hint.textContent = error ?? 'Введи новый код из плагина в Figma'
    window.onpagehide = null
    disconnect.onclick = toggle.onclick = reset.onclick = null
  }
  function send(body: FromCamera) {
    if (stopped) return
    if (socket.readyState !== WebSocket.OPEN || socket.bufferedAmount > 8192) return stop(broken)
    socket.send(encode(++seq, body))
  }
  function showVideo(show: boolean) {
    video.hidden = !show
    toggle.textContent = show ? 'Скрыть камеру' : 'Показать камеру'
    toggle.setAttribute('aria-pressed', String(show))
  }
  function visibility() {
    // В фоне трекер продолжает отправлять жесты. Точки для рисунка нужны только видимой вкладке.
    if (document.hidden) view.clear()
    worker?.postMessage({ preview: !document.hidden })
  }
  async function startVideo() {
    try {
      const TrackProcessor = (window as Window & { MediaStreamTrackProcessor?: Processor })
        .MediaStreamTrackProcessor
      if (!TrackProcessor) return stop('Открой страницу в актуальной версии Chrome и введи новый код')
      hint.textContent = 'Разреши доступ к камере в Chrome'
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
      })
      if (stopped) {
        stream.getTracks().forEach((track) => track.stop())
        return
      }
      const track = stream.getVideoTracks()[0]
      track.onended = () => stop(unavailable)
      const input = new TrackProcessor({ track, maxBufferSize: 1 }).readable
      video.srcObject = stream
      showVideo(true)
      placeholder.hidden = true
      reset.hidden = false
      statusLabel.textContent = 'Калибровка'
      statusLabel.dataset.state = 'on'
      hint.textContent = prompts[0]
      lastFrame = performance.now()
      pump = framePump(
        input,
        (frame) => worker!.postMessage({ frame }, [frame]),
        () => stop(unavailable),
      )
      void pump.next()
    } catch (e) {
      stop(errorText(e))
    }
  }
  function begin() {
    paired = true
    hint.textContent = 'Загружаю модель распознавания…'
    statusLabel.textContent = 'Связь установлена'
    loading = performance.now()
    try {
      worker = new Worker(new URL('./worker.ts', import.meta.url))
    } catch {
      return stop(missing)
    }
    document.addEventListener('visibilitychange', visibility)
    visibility()
    worker.onerror = () => stop(missing)
    worker.onmessage = ({ data }: MessageEvent<Result>) => {
      if (stopped) return
      // Если связь исчезла, приторможенный таймер не должен продлевать съёмку.
      if (performance.now() - heartbeat >= 4000) return stop(broken, 4002)
      if (data.type === 'loaded') {
        loading = Infinity
        return void startVideo()
      }
      if (data.type === 'reset') {
        resetting = false
        return
      }
      if (data.type === 'model-error') return stop(missing)
      if (data.type !== 'result') return stop(unavailable)
      lastFrame = performance.now()
      void pump?.next()
      if (resetting) return
      if (!document.hidden) {
        guide.hidden = data.points.length > 0
        view.draw(data.points, data.hands, data.stage, data.time)
      }
      if (!ready) {
        if (stage !== data.stage) {
          stage = data.stage
          hint.textContent = prompts[stage]
          statusLabel.textContent = `Калибровка · ${stage + 1} из ${prompts.length - 1}`
        }
        progress.value = data.progress
        progress.hidden = false
        if (data.stage !== prompts.length - 1) return
        ready = true
        send({ type: 'ready' })
        if (stopped) return
        statusLabel.textContent = 'Камера включена'
        showVideo(false)
        preview.dataset.ready = 'true'
        toggle.hidden = noHand.hidden = moveGuide.hidden = false
        reset.hidden = progress.hidden = instruction.hidden = true
        drawExamples()
      }
      if (Date.now() - data.time < 200) send({ type: 'frame', time: data.time, hands: data.hands })
    }
  }

  function check(probe = false) {
    if (stopped) return
    const now = performance.now()
    if (now - heartbeat >= 4000) return stop(broken, 4002)
    if (now - loading > 12000) return stop(missing)
    if (now - lastFrame > 4000) return stop(unavailable, 4003)
    if (probe) lastProbe = now
    else if (now - lastProbe < 1000) return
    if (paired) send({ type: 'ping' })
  }
  const timer = window.setInterval(check, 1000)
  socket.onopen = () => send({ type: 'pair', code: pairCode })
  socket.onmessage = ({ data }) => {
    if (stopped) return
    const message = receive(data)
    if (!message) return stop(broken)
    if (message.type === 'error') return stop(message.message)
    if (message.type === 'probe' && paired) return check(true)
    if (message.type === 'paired' && !paired) begin()
    else if (message.type !== 'pong' || !paired) return stop(broken)
    heartbeat = performance.now()
  }
  socket.onclose = () => stop(paired ? broken : 'Нет связи. Запусти локальный сервис и введи новый код')
  window.onpagehide = () => stop()
  reset.onclick = () => {
    if (!worker || ready || resetting) return
    resetting = true
    progress.value = 0
    worker.postMessage({ reset: true })
  }
  disconnect.onclick = () => stop()
  toggle.onclick = () => showVideo(Boolean(video.hidden))
  code.value = ''
  start.disabled = true
  hint.dataset.error = 'no'
  statusLabel.dataset.state = 'waiting'
  form.hidden = true
  actions.hidden = false
  statusLabel.textContent = 'Подключение'
  hint.textContent = 'Проверяю код…'
}

code.oninput = () => {
  code.value = code.value.replace(/\D/g, '').slice(0, 6)
  start.disabled = code.value.length !== 6
}
form.onsubmit = (event) => {
  event.preventDefault()
  if (!form.hidden && form.reportValidity()) connect(code.value)
}
