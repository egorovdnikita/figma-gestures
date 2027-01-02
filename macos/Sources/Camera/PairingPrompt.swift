import AppKit

// Обычное немодальное окно можно убрать сразу при закрытии плагина.
final class PairingPrompt: NSObject, NSWindowDelegate {
  private var alert: NSAlert?
  private var completion: ((Bool) -> Void)?

  func show(_ code: String, reply: @escaping (Bool) -> Void) {
    guard NSWorkspace.shared.frontmostApplication?.bundleIdentifier == "com.figma.Desktop",
      alert == nil else { return reply(false) }
    let dialog = NSAlert()
    if let url = Bundle.main.url(forResource: "plugin-icon", withExtension: "png"),
      let icon = NSImage(contentsOf: url) { dialog.icon = icon }
    dialog.messageText = "Разрешить подключение?"
    dialog.informativeText = "Сверь код с Gesture Controls в Figma. Если коды различаются или ты не открывал плагин, отмени подключение."
    let label = NSTextField(labelWithString: code)
    label.font = .monospacedDigitSystemFont(ofSize: 26, weight: .semibold)
    label.alignment = .center
    label.frame.size = NSSize(width: 240, height: 36)
    dialog.accessoryView = label
    let allow = dialog.addButton(withTitle: "Разрешить")
    let cancel = dialog.addButton(withTitle: "Отменить")
    allow.target = self
    allow.action = #selector(approve)
    allow.keyEquivalent = ""
    cancel.target = self
    cancel.action = #selector(reject)
    cancel.keyEquivalent = "\u{1b}"
    dialog.layout()
    let window = dialog.window
    window.delegate = self
    window.level = .floating
    window.hidesOnDeactivate = false
    window.isMovableByWindowBackground = true
    window.collectionBehavior = [.moveToActiveSpace, .fullScreenAuxiliary]
    if let frame = NSScreen.main?.visibleFrame {
      window.setFrameTopLeftPoint(NSPoint(x: frame.maxX - window.frame.width - 24, y: frame.maxY - 24))
    }
    alert = dialog
    completion = reply
    window.orderFrontRegardless()
  }

  @objc private func approve() { finish(true) }
  @objc private func reject() { finish(false) }
  func windowWillClose(_ notification: Notification) { finish(false) }
  private func finish(_ allowed: Bool) {
    let reply = completion
    dismiss()
    reply?(allowed)
  }
  func dismiss() {
    completion = nil
    alert?.window.delegate = nil
    alert?.window.orderOut(nil)
    alert = nil
  }
}
