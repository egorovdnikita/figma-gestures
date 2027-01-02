import AppKit
import Network
import ServiceManagement

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let storage = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(
  "Library/Application Support/Gesture Controls")
func save(_ name: String, _ value: String) {
  try? value.write(to: storage.appendingPathComponent(name), atomically: true, encoding: .utf8)
}
func registration() {
  let service = SMAppService.mainApp
  do {
    if CommandLine.arguments.contains("--unregister") {
      if service.status != .notRegistered { try service.unregister() }
    } else if CommandLine.arguments.contains("--register"),
      service.status != .enabled && service.status != .requiresApproval
    {
      try service.register()
    }
  } catch {
    save("login", "error \((error as NSError).code)")
    return
  }
  switch service.status {
  case .enabled: save("login", "enabled")
  case .requiresApproval: save("login", "approval")
  case .notRegistered: save("login", "off")
  default: save("login", "unavailable")
  }
}
registration()
if CommandLine.arguments.contains("--unregister") { exit(0) }
let singleton = open(storage.appendingPathComponent("lock").path, O_CREAT | O_RDWR, 0o600)
guard singleton >= 0, flock(singleton, LOCK_EX | LOCK_NB) == 0 else { exit(1) }
guard let key = try? Data(contentsOf: storage.appendingPathComponent("installation.key")),
  key.count == 32
else {
  save("service", "installation")
  exit(1)
}
let queue = DispatchQueue(label: "gc.local", qos: .userInitiated)
let capture = Capture(queue: queue)
let server = try Server(queue: queue, key: key, source: capture)
server.failure = { e in
  save("service", e == NWError.posix(.EADDRINUSE) ? "port busy" : "failed")
  exit(1)
}
server.listening = { _ in save("service", "ready") }
let prompt = PairingPrompt()
server.confirm = { code, reply in
  DispatchQueue.main.async { prompt.show(code, reply: reply) }
}
server.dismiss = { DispatchQueue.main.async { prompt.dismiss() } }
let overlay = Overlay()
server.checkEditor = { reply in
  DispatchQueue.main.async { reply(overlay.editorBounds()) }
}
server.onAim = { value, report in
  DispatchQueue.main.async {
    if let status = overlay.update(value, onIdle: { report(.aimIdle) }) { report(status) }
  }
}
server.start()
app.run()
