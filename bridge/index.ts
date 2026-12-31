import { makeBridge } from './server'
import { PORT, HOST, HTTP_URL } from '../shared/protocol'
const bridge = makeBridge()
bridge.server.on('error', (e: NodeJS.ErrnoException) => {
  console.error(
    e.code === 'EADDRINUSE'
      ? 'Порт ' +
          PORT +
          ' занят. Если сервис уже запущен, открой ' +
          HTTP_URL +
          '. Иначе проверь владельца порта через lsof -nP -iTCP:' +
          PORT +
          ' -sTCP:LISTEN.'
      : 'Сервис не запустился. ' + e.message,
  )
  bridge.stop()
  process.exitCode = 1
})
bridge.server.listen(PORT, HOST, () => console.log('Gesture Controls · ' + HTTP_URL + ' · Жду плагин'))
process.once('SIGINT', bridge.stop)
process.once('SIGTERM', bridge.stop)
