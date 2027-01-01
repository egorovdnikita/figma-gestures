import AppKit

final class AimView: NSView {
  override var isFlipped: Bool { true }
  var idle = false { didSet { if oldValue != idle { needsDisplay = true } } }
  var aim: Aim? { didSet { needsDisplay = true } }

  override func draw(_ dirtyRect: NSRect) {
    guard let c = NSGraphicsContext.current?.cgContext else { return }
    c.clear(dirtyRect)
    guard let a = aim else { return }
    let scale = bounds.width / a.viewport.width
    c.saveGState()
    defer { c.restoreGState() }
    c.scaleBy(x: scale, y: scale)
    if let d = a.desktop {
      DesktopView(a: a, d: d, c: c, idle: idle).draw()
      if idle { return }
      if !d.point { return }
    }
    let blue = NSColor(srgbRed: 13 / 255, green: 153 / 255, blue: 1, alpha: 1).cgColor
    let white = NSColor.white.cgColor
    let p = a.point
    if !a.target.isEmpty {
      c.saveGState()
      c.translateBy(x: a.target.minX, y: a.target.minY)
      c.rotate(by: a.angle * .pi / 180)
      let box = CGRect(origin: .zero, size: a.target.size)
      let r = min(a.radius, box.width / 2, box.height / 2)
      let path = CGPath(roundedRect: box, cornerWidth: r, cornerHeight: r, transform: nil)
      c.addPath(path)
      c.setStrokeColor(NSColor.white.withAlphaComponent(0.82).cgColor)
      c.setLineWidth(3.5)
      c.strokePath()
      c.addPath(path)
      c.setStrokeColor(blue)
      c.setLineWidth(2)
      c.strokePath()
      c.restoreGState()
    }
    c.setShadow(
      offset: CGSize(width: 0, height: -1), blur: 4,
      color: NSColor.black.withAlphaComponent(0.3).cgColor)
    let ring = CGRect(x: p.x - 9, y: p.y - 9, width: 18, height: 18)
    c.setStrokeColor(white)
    c.setLineWidth(5)
    c.strokeEllipse(in: ring)
    c.setShadow(offset: .zero, blur: 0, color: nil)
    c.setStrokeColor(blue)
    c.setLineWidth(2.5)
    c.strokeEllipse(in: ring)
    c.setFillColor(blue)
    c.fillEllipse(in: ring.insetBy(dx: 6.5, dy: 6.5))
    if let d = a.desktop, d.progress > 0 {
      c.setLineWidth(3)
      c.setStrokeColor(blue)
      c.addArc(
        center: p, radius: 14, startAngle: -CGFloat.pi / 2,
        endAngle: -CGFloat.pi / 2 + CGFloat.pi * 2 * d.progress, clockwise: false)
      c.strokePath()
    }
    if let hot = a.desktop?.hot, hot >= 0 { return }
    if a.armed && !a.target.isEmpty {
      let text = NSAttributedString(
        string: a.desktop == nil
          ? "Щипок для выбора" : (a.desktop?.progress ?? 0) > 0 ? "Задержи палец" : "Выбрано",
        attributes: [
          .font: NSFont.systemFont(ofSize: 11, weight: .medium), .foregroundColor: NSColor.white,
        ])
      let w = ceil(text.size().width) + 16
      guard a.viewport.width > w + 8, a.viewport.height > 84 else { return }
      let left = p.x + 16 + w > a.viewport.width - 4 ? p.x - w - 16 : p.x + 16
      let box = CGRect(
        x: max(4, left), y: p.y + 42 > a.viewport.height ? p.y - 38 : p.y + 14, width: w, height: 24
      )
      NSColor(white: 0.14, alpha: 0.96).setFill()
      NSBezierPath(roundedRect: box, xRadius: 6, yRadius: 6).fill()
      text.draw(at: CGPoint(x: box.minX + 8, y: box.midY - text.size().height / 2))
    }
  }
}

final class Overlay {
  private let panel = NSPanel(
    contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel],
    backing: .buffered, defer: false)
  private let view = AimView()
  private var timeout: Timer?
  private var reportIdle: (() -> Void)?
  private var lastLookup = 0.0
  private var frame: CGRect?
  private var lookupPID: pid_t?
  func editorBounds() -> [Double] {
    guard let app = NSWorkspace.shared.frontmostApplication,
      app.bundleIdentifier == "com.figma.Desktop",
      let rect = frontFrame(app.processIdentifier)
    else { return [] }
    return [rect.minX, rect.minY, rect.width, rect.height]
  }
  init() {
    view.wantsLayer = true
    view.layerContentsRedrawPolicy = .onSetNeedsDisplay
    panel.contentView = view
    panel.ignoresMouseEvents = true
    panel.isOpaque = false
    panel.hasShadow = false
    panel.backgroundColor = .clear
    panel.level = .floating
    panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .ignoresCycle, .transient]
    panel.animationBehavior = .none
    panel.hidesOnDeactivate = false
    NSWorkspace.shared.notificationCenter.addObserver(
      forName: NSWorkspace.didActivateApplicationNotification,
      object: nil, queue: .main
    ) { [weak self] _ in
      if NSWorkspace.shared.frontmostApplication?.bundleIdentifier != "com.figma.Desktop" {
        self?.hide()
      }
    }
  }

  private func hide() {
    timeout?.invalidate()
    timeout = nil
    reportIdle = nil
    frame = nil
    if panel.isVisible { panel.orderOut(nil) }
    view.aim = nil
  }

  private func frontFrame(_ pid: pid_t) -> CGRect? {
    if pid == lookupPID, now() - lastLookup < 0.08, let frame = frame { return frame }
    lookupPID = pid
    frame = nil
    lastLookup = now()
    guard
      let list = CGWindowListCopyWindowInfo(
        [.optionOnScreenOnly, .excludeDesktopElements],
        kCGNullWindowID) as? [[String: Any]]
    else { return nil }
    for info in list
    where info[kCGWindowOwnerPID as String] as? pid_t == pid
      && info[kCGWindowLayer as String] as? Int == 0
    {
      if let bounds = info[kCGWindowBounds as String] as? [String: Any],
        let rect = CGRect(dictionaryRepresentation: bounds as CFDictionary), rect.width > 100,
        rect.height > 100
      {
        frame = rect
        return rect
      }
    }
    return nil
  }

  private func refreshFreshness() {
    guard let a = view.aim else { return }
    guard let app = NSWorkspace.shared.frontmostApplication,
      app.bundleIdentifier == "com.figma.Desktop",
      let window = frontFrame(app.processIdentifier), a.sameWindow(window)
    else {
      hide()
      return
    }
    switch a.presentation(at: unixMilliseconds()) {
    case .live: return
    case .panels:
      if !view.idle {
        view.idle = true
        reportIdle?()
      }
    case .hidden: hide()
    }
  }
  func update(_ value: Aim?, onIdle: (() -> Void)? = nil) -> Status? {
    guard let a = value else {
      hide()
      return nil
    }
    guard a.fresh(at: unixMilliseconds()) else {
      // Опоздавший пакет не может убрать более свежую схему или вернуть старую.
      refreshFreshness()
      return .aimLate
    }
    guard let app = NSWorkspace.shared.frontmostApplication,
      app.bundleIdentifier == "com.figma.Desktop"
    else {
      hide()
      return .aimInactive
    }
    guard let window = frontFrame(app.processIdentifier) else {
      hide()
      return .aimWindow
    }
    frame = window
    guard let top = NSScreen.screens.first?.frame.maxY else {
      hide()
      return .aimScreen
    }
    let center = CGPoint(x: window.midX, y: top - window.midY)
    guard let screen = NSScreen.screens.first(where: { $0.frame.contains(center) })
    else {
      hide()
      return .aimScreen
    }
    guard let rect = a.canvas(in: window, backing: screen.backingScaleFactor)
    else {
      hide()
      return .aimBounds
    }
    let position = CGRect(
      x: rect.minX.rounded(), y: (top - rect.maxY).rounded(),
      width: rect.width.rounded(), height: rect.height.rounded())
    if !panel.isVisible || !Aim.samePosition(panel.frame, position) {
      panel.setFrame(position, display: false)
    }
    reportIdle = onIdle
    view.idle = false
    view.aim = a
    if !panel.isVisible { panel.orderFrontRegardless() }
    if timeout == nil {
      timeout = Timer.scheduledTimer(withTimeInterval: 0.04, repeats: true) { [weak self] _ in
        self?.refreshFreshness()
      }
    }
    return panel.isVisible ? .aimShown : .aimWindow
  }
}
