import AppKit

// У схемы нет полей для текста или имён. В пакете только геометрия и числовые состояния.
struct Desktop: Decodable, Equatable {
  let base, panel, measure, typeface, original, local, selected, children, draft, cursor: [Double]
  let dark, armed, point, parent, holding, preview, valid, vertical, blocked: Bool
  let mode, phase, index, shape: Int
  let aspect, progress, edge, step, before, value, zoom, radius: Double
  let hands: [[Double]]
  let marks: [[Double]]?
  let hot, rows: Int?
  let container, insertion: [Double]?

  func validate() throws {
    let arrays = [
      panel, measure, typeface, original, local, selected, children, draft, cursor, container ?? [],
      insertion ?? [],
    ]
    guard (-1...9).contains(hot ?? -1), [3, 4].contains(rows ?? 3),
      (marks ?? []).count <= 20,
      (marks ?? []).allSatisfy({
        $0.count == 3 && $0.allSatisfy({ $0.isFinite && abs($0) < 1e8 }) && (0...9).contains($0[2]) && $0[2].rounded() == $0[2]
          && $0[2].rounded() == $0[2]
      }),
      [container ?? [], insertion ?? []].allSatisfy({ $0.isEmpty || $0.count == 5 })
    else { throw WireError.invalid }
    guard (0...8).contains(mode), (0...5).contains(phase), (-1...41).contains(index),
      (-1...5).contains(shape), hands.count <= 2, (0.1...10).contains(aspect),
      (0...1).contains(progress), (0...2500).contains(edge), (1...15).contains(step),
      (0.001...1024).contains(zoom), radius >= 0, panel.count == 5,
      [0, 5].contains(measure.count), [0, 6].contains(typeface.count),
      [0, 2].contains(cursor.count),
      [0, 5, 10].contains(children.count),
      [original, local, selected, draft].allSatisfy({ $0.isEmpty || $0.count == 5 }),
      arrays.allSatisfy({ $0.allSatisfy { $0.isFinite && abs($0) <= 1e8 } }),
      [value, before, radius].allSatisfy({ $0.isFinite && abs($0) <= 1e8 }),
      hands.allSatisfy({
        $0.count == 43 && (0...6).contains($0[0])
          && $0.dropFirst().allSatisfy { (-1...2).contains($0) }
      })
    else { throw WireError.invalid }
  }
}

extension Array where Element == Double {
  fileprivate var rect: CGRect {
    count >= 4
      ? CGRect(x: self[0], y: self[1], width: Swift.max(0, self[2]), height: Swift.max(0, self[3]))
      : .zero
  }
}

private func rgb(_ n: Int, _ alpha: CGFloat = 1) -> NSColor {
  NSColor(
    srgbRed: CGFloat((n >> 16) & 255) / 255, green: CGFloat((n >> 8) & 255) / 255,
    blue: CGFloat(n & 255) / 255, alpha: alpha)
}
private let blue = rgb(0x0C8CE9)
private let pink = rgb(0xE83B89)
private let symbols = ["open", "pinch", "point", "two", "thumb", "fist"]
private let gestures: [String: NSImage] = {
  var result = [String: NSImage]()
  for name in symbols {
    if let path = Bundle.main.path(forResource: name, ofType: "png"),
      let image = NSImage(contentsOfFile: path)
    {
      image.isTemplate = true
      result[name] = image
    }
  }
  return result
}()

struct DesktopView {
  let a: Aim
  let d: Desktop
  let c: CGContext
  var idle = false
  var width: CGFloat { a.viewport.width }
  var height: CGFloat { a.viewport.height }
  var bg: NSColor { d.dark ? rgb(0x2C2C2C) : .white }
  var muted: NSColor { d.dark ? rgb(0xB3B3B3) : rgb(0x666666) }
  var ink: NSColor { d.dark ? .white : rgb(0x1E1E1E) }
  var tile: NSColor { d.dark ? rgb(0x383838) : rgb(0xF5F5F5) }
  var line: NSColor { d.dark ? rgb(0x444444) : rgb(0xE6E6E6) }
  var numeric: Bool { d.phase == 0 && d.mode >= 6 && !d.blocked }
  var choosing: Bool { d.phase == 0 && d.mode == 1 }
  var placingText: Bool { d.phase == 4 && d.shape == 5 }
  var dialog: Bool { (1...3).contains(d.phase) }
  func number(_ n: Double) -> String {
    String(format: "%.2f", n).replacingOccurrences(
      of: "\\.?0+$", with: "", options: .regularExpression)
  }

  func fill(_ rect: CGRect, _ color: NSColor, _ radius: CGFloat = 0) {
    color.setFill()
    NSBezierPath(roundedRect: rect, xRadius: radius, yRadius: radius).fill()
  }
  func border(_ rect: CGRect, _ color: NSColor, _ radius: CGFloat = 0, _ weight: CGFloat = 1) {
    color.setStroke()
    let path = NSBezierPath(roundedRect: rect, xRadius: radius, yRadius: radius)
    path.lineWidth = weight
    path.stroke()
  }
  func dot(_ point: CGPoint, _ size: CGFloat, _ color: NSColor) {
    color.setFill()
    NSBezierPath(
      ovalIn: CGRect(x: point.x - size / 2, y: point.y - size / 2, width: size, height: size)
    ).fill()
  }
  func label(
    _ value: String, _ x: CGFloat, _ mid: CGFloat, _ w: CGFloat, _ color: NSColor? = nil,
    _ size: CGFloat = 11, _ bold: Bool = false, _ align: NSTextAlignment = .left
  ) {
    let style = NSMutableParagraphStyle()
    style.alignment = align
    style.lineBreakMode = .byTruncatingTail
    let text = NSAttributedString(
      string: value,
      attributes: [
        .font: NSFont.systemFont(ofSize: size, weight: bold ? .semibold : .medium),
        .foregroundColor: color ?? ink, .paragraphStyle: style,
      ])
    let h = ceil(text.size().height)
    text.draw(in: CGRect(x: x, y: round(mid - h / 2), width: w, height: h + 1))
  }
  func panel(_ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat, _ draw: () -> Void) {
    c.saveGState()
    c.translateBy(x: round(x), y: round(y))
    let r = CGRect(x: 0, y: 0, width: w, height: h)
    c.setShadow(offset: CGSize(width: 0, height: -3), blur: 13, color: rgb(0, 0.28).cgColor)
    fill(r, bg, 12)
    c.setShadow(offset: .zero, blur: 0, color: nil)
    border(r.insetBy(dx: 0.5, dy: 0.5), rgb(d.dark ? 0xffffff : 0, 0.08), 12)
    draw()
    c.restoreGState()
  }
  func gesture(_ name: String, _ x: CGFloat, _ y: CGFloat, _ size: CGFloat, _ active: Bool = false)
  {
    guard let image = gestures[name] else { return }
    let rect = CGRect(x: x, y: y, width: size, height: size)
    c.saveGState()
    c.beginTransparencyLayer(in: rect, auxiliaryInfo: nil)
    image.draw(
      in: rect, from: .zero, operation: .sourceOver, fraction: 1, respectFlipped: true, hints: nil)
    c.setBlendMode(.sourceIn)
    fill(rect, active ? .white : ink)
    c.endTransparencyLayer()
    c.restoreGState()
  }
  func draw() {
    if dialog {
      c.saveGState()
      c.addRect(CGRect(x: 0, y: 0, width: width, height: height))
      c.addPath(
        CGPath(roundedRect: d.panel.rect, cornerWidth: 12, cornerHeight: 12, transform: nil))
      c.clip(using: .evenOdd)
      fill(CGRect(x: 0, y: 0, width: width, height: height), rgb(0, 0.20))
      c.restoreGState()
    }
    if !dialog && !idle {
      preview()
      targets()
    }
    if !dialog && !placingText && idle && width >= 876
      && (numeric || d.phase >= 4 || !d.local.isEmpty)
    {
      let w: CGFloat = numeric ? 204 : 240
      let h: CGFloat = numeric ? 192 : d.phase >= 4 ? 92 : 153
      panel(width - w - 24, 24, w, h) {
        label("Параметры", 12, 20, w - 24, nil, 12, true)
        fill(CGRect(x: 0, y: 40, width: w, height: 1), line)
        label("Жду данные", 12, 66, w - 24, muted)
      }
    }
    camera()
    if !dialog { dock() }
  }
}

extension DesktopView {
  func camera() {
    let zones = numeric && !d.measure.isEmpty
    let w: CGFloat = 256
    let h: CGFloat = 212
    let size = CGSize(width: w - 24, height: h - 80)
    let y: CGFloat = width < 944 && !dialog ? 132 : 24
    let scale = min(
      1, max(0.38, (height - y - 178) / h),
      dialog ? max(0.38, ((width - d.panel[2]) / 2 - 32) / w) : 1)
    c.saveGState()
    c.translateBy(x: 24, y: y)
    c.scaleBy(x: scale, y: scale)
    defer { c.restoreGState() }
    panel(0, 0, w, h) {
      border(CGRect(x: 13, y: 15, width: 12, height: 10), ink, 2)
      let triangle = NSBezierPath()
      triangle.move(to: CGPoint(x: 25, y: 19))
      triangle.line(to: CGPoint(x: 30, y: 16))
      triangle.line(to: CGPoint(x: 30, y: 24))
      triangle.line(to: CGPoint(x: 25, y: 21))
      triangle.stroke()
      label("Камера", 38, 20, 52, nil, 12, true)
      dot(CGPoint(x: 91, y: 20), 7, rgb(0x66D19E))
      let names = [
        "Ладонь", "Щипок", "Указательный палец", "Два пальца", "Палец вверх", "Кулак", "Кисть",
      ]
      let pose = idle ? "Ожидание" : d.hands.first.map { names[Int($0[0])] } ?? "Покажи руку"
      let count = idle ? "" : ["Нет рук", "1 кисть", "2 кисти"][d.hands.count]
      label(zones ? pose : "", 105, 20, w - 150, muted, 11, false, .right)
      border(CGRect(x: w - 26, y: 19, width: 10, height: 8), muted, 1)
      border(CGRect(x: w - 24, y: 13, width: 6, height: 6), muted, 3)
      c.saveGState()
      c.translateBy(x: 12, y: 40)
      let field = CGRect(origin: .zero, size: size)
      NSBezierPath(roundedRect: field, xRadius: 6, yRadius: 6).addClip()
      fill(field, rgb(0x1F1F1F))
      for x in stride(from: 6, to: Int(size.width), by: 10) {
        for y in stride(from: 6, to: Int(size.height), by: 10) {
          dot(CGPoint(x: x, y: y), 1.2, rgb(0x414141))
        }
      }
      if idle {
        label("Жду кадр", 0, size.height / 2, size.width, rgb(0xBCBCBC), 12, false, .center)
        c.restoreGState()
        label("Отслеживание на паузе", 12, h - 20, w - 24, muted)
        return
      }
      let fw = min(size.width, size.height * d.aspect)
      let fh = fw / d.aspect
      let x0 = (size.width - fw) / 2
      let y0 = (size.height - fh) / 2
      if zones {
        let third = fw / 3
        let zone = CGRect(
          x: x0 + CGFloat(d.mode - 6) * third, y: 0, width: third, height: size.height)
        fill(zone, rgb(0x0C8CE9, 0.18))
        fill(CGRect(x: zone.minX, y: size.height - 2, width: third, height: 2), blue)
        for i in 1...2 {
          fill(
            CGRect(x: x0 + CGFloat(i) * third, y: 0, width: 1, height: size.height), rgb(0x484848))
        }
      } else if choosing || d.phase > 0 {
        let r = CGRect(x: x0 + fw * 0.26, y: y0 + fh * 0.14, width: fw * 0.48, height: fh * 0.44)
        fill(r, rgb(0xb5dfff, 0.06), 4)
        border(r, rgb(0x7ec5ff, 0.5), 4)
        if d.phase == 1 || d.phase == 2 {
          let cols = d.phase == 1 ? 3 : 7
          let rows = d.phase == 1 ? (d.rows ?? 3) : 6
          let cw = r.width / CGFloat(cols)
          let ch = r.height / CGFloat(rows)
          for i in 1..<cols {
            fill(
              CGRect(x: r.minX + CGFloat(i) * cw, y: r.minY, width: 0.6, height: r.height),
              rgb(0x606060))
          }
          for i in 1..<rows {
            fill(
              CGRect(x: r.minX, y: r.minY + CGFloat(i) * ch, width: r.width, height: 0.6),
              rgb(0x606060))
          }
          if d.index >= 0 {
            fill(
              CGRect(
                x: r.minX + CGFloat(d.index % cols) * cw, y: r.minY + CGFloat(d.index / cols) * ch,
                width: cw, height: ch), blue, 2)
          }
        }
      }
      for (i, hand) in d.hands.enumerated() {
        let color = i == 0 ? rgb(0x8FCEFF) : rgb(0x78F2CA)
        let points: [CGPoint?] = (0..<21).map { j in
          let x = hand[1 + 2 * j]
          let y = hand[2 + 2 * j]
          if x == -1 || y == -1 { return nil }
          return CGPoint(x: x0 + fw * x, y: y0 + fh * y)
        }
        handSketch(points, pose: Int(hand[0]), color: color)
      }
      if d.hands.isEmpty {
        label(
          d.edge > 0 ? "Верни руку" : "Покажи руку", 0, size.height / 2, size.width, rgb(0xBCBCBC),
          12, false, .center)
      }
      c.restoreGState()
      if zones {
        for i in 0..<3 {
          label(
            ["Интервал", "Отступы", "Радиус"][i], 12 + CGFloat(i) * (w - 24) / 3, h - 20,
            (w - 24) / 3,
            i == d.mode - 6 ? (d.dark ? rgb(0x80CAFF) : blue) : muted, 11, i == d.mode - 6, .center)
        }
      } else {
        label(pose, 12, h - 20, w - 86)
        label(count, w - 82, h - 20, 70, muted, 11, false, .right)
      }
    }
  }

  func handSketch(_ p: [CGPoint?], pose: Int, color: NSColor) {
    let palm: CGFloat
    if let l = p[5], let r = p[17] {
      palm = max(10, hypot(l.x - r.x, l.y - r.y))
    } else {
      palm = 19
    }
    let path = NSBezierPath()
    path.lineJoinStyle = .round
    path.lineCapStyle = .round
    for chain in [
      [0, 1, 2, 3, 4], [0, 5, 6, 7, 8], [0, 9, 10, 11, 12], [0, 13, 14, 15, 16],
      [0, 17, 18, 19, 20], [1, 5, 9, 13, 17],
    ] {
      for (a, b) in zip(chain, chain.dropFirst()) {
        if let l = p[a], let r = p[b] {
          path.move(to: l)
          path.line(to: r)
        }
      }
    }
    let palmPath = NSBezierPath()
    let pts = [0, 1, 5, 9, 13, 17].compactMap { p[$0] }
    if pts.count == 6 {
      palmPath.move(to: pts[0])
      for pt in pts.dropFirst() { palmPath.line(to: pt) }
      palmPath.close()
    }
    for i in 0...1 {
      let radius = max(3, palm * 0.21) + (i == 0 ? 2 : 0)
      (i == 0 ? color : rgb(0x334558)).set()
      path.lineWidth = radius
      path.stroke()
      palmPath.fill()
      palmPath.lineWidth = radius
      palmPath.stroke()
    }
    for pt in p.compactMap({ $0 }) { dot(pt, 2, color) }
    let tips = pose == 1 ? [4, 8] : pose == 2 ? [8] : pose == 3 ? [8, 12] : pose == 4 ? [4] : []
    for tip in tips {
      if let pt = p[tip] {
        dot(pt, 10, color)
        dot(pt, 8, rgb(0x224870))
        dot(pt, 5, .white)
      }
    }
  }
}

extension DesktopView {
  func dock() {
    let place = d.phase >= 4
    let actions = numeric || place || (d.hot ?? -1) >= 0
    let w: CGFloat = 568
    let h: CGFloat = 84
    let scale = min(1, (width - 24) / w)
    guard scale > 0 else { return }
    c.saveGState()
    c.translateBy(x: round((width - w * scale) / 2), y: round(height - h * scale - 92))
    c.scaleBy(x: scale, y: scale)
    defer { c.restoreGState() }
    panel(0, 0, w, h) {
      if idle {
        label("Жду кадр с камеры", 12, h / 2 - 9, w - 24, nil, 12, true, .center)
        label(
          "Управление продолжится автоматически", 12, h / 2 + 10, w - 24, muted, 11, false, .center)
        return
      }
      if !actions && !choosing {
        let tools = [
          ["open"], ["point"], ["pinch"], ["pinch", "pinch"], ["open", "pinch"], ["thumb"],
          ["open", "point"],
        ]
        let labels = ["Обзор", "Выбор", "Перенос", "Размер", "Поворот", "Копия", "Меню"]
        for i in 0..<7 {
          let x = CGFloat(i * 78 + 8)
          let active = d.mode == i
          if active { fill(CGRect(x: x, y: 8, width: 74, height: 68), blue, 7) }
          let one = tools[i].count == 1
          for (j, name) in tools[i].enumerated() {
            gesture(
              name, x + (one ? 17 : CGFloat(2 + j * 34)), one ? 11 : 13, one ? 40 : 36, active)
          }
          label(labels[i], x, 62, 74, active ? .white : ink, 11, false, .center)
        }
        return
      }
      func item(
        _ x: CGFloat, _ itemWidth: CGFloat, _ icons: [String], _ title: String, _ note: String,
        _ active: Bool = false, _ disabled: Bool = false
      ) {
        if active { fill(CGRect(x: x, y: 8, width: itemWidth, height: h - 16), blue, 7) }
        c.saveGState()
        if disabled { c.setAlpha(0.45) }
        for (i, name) in icons.enumerated() {
          gesture(name, x + 8 + CGFloat(i * 32), h / 2 - 18, 36, active)
        }
        let left = x + CGFloat(icons.count * 32) + 20
        label(title, left, h / 2 - 8, x + itemWidth - left - 4, active ? .white : ink, 12, true)
        label(note, left, h / 2 + 8, x + itemWidth - left - 4, active ? .white : muted)
        c.restoreGState()
      }
      if placingText {
        let ready = d.armed
        item(8, 176, ["point"], "Укажи место", "Один палец", !ready)
        item(190, 198, ["open"], "Разместить", "Раскрой ладонь", ready)
        item(394, 166, ["fist"], "Отмена", "Сожми кулак")
        if ready && d.progress > 0 {
          fill(CGRect(x: 202, y: 69, width: 174 * d.progress, height: 2), .white, 1)
        }
      } else if let hot = d.hot, hot >= 0 {
        let title = ["Перенос", "Размер", "Поворот", "Интервал", "Отступы", "Радиус", "Левый край", "Правый край", "Верхний край", "Нижний край"][hot]
        item(
          8, 176, ["pinch"], title,
          d.preview
            ? (hot == 2 ? "Поверни кисть" : hot == 6 || hot == 7 ? "Влево или вправо" : hot >= 3 ? "Вверх или вниз" : "Веди кисть")
            : "Сделай щипок", true)
        item(190, 198, ["open"], "Сохранить", "Раскрой ладонь")
        item(394, 166, ["fist"], "Отмена", "Сожми кулак")
      } else if choosing {
        item(8, 158, ["point"], "Навести", "Укажи на слой", !d.holding && !a.armed)
        item(172, 172, ["pinch"], "Выбрать", "Сделай щипок", a.armed)
        item(350, 210, ["point", "point"], "Родитель", "Две руки · 0,7 с", d.holding, !d.parent)
        if d.holding { fill(CGRect(x: 358, y: 61, width: 194 * d.progress, height: 2), .white) }
      } else {
        if place {
          let locked = d.phase == 5 && d.holding
          item(
            8, 176, ["pinch"],
            locked ? "Продолжить" : d.phase == 5 ? "Изменить размер" : "Выбрать место",
            locked ? "Повтори щипок" : d.phase == 5 ? "Перемещай кисть" : "Сделай щипок",
            locked || (d.phase == 4 && d.armed))
          item(190, 198, ["open"], "Создать слой", "Раскрой ладонь", d.phase == 5 && !locked)
          item(394, 166, ["fist"], "Отмена", "Сожми кулак")
        } else {
          let edge = d.edge > 0
          let title =
            edge
            ? "Продолжить"
            : d.preview
              ? (d.valid ? "Сохранить " + number(d.value) + " px" : "Без изменений") : "Начать"
          item(
            8, 268, [edge || !d.preview ? "two" : "open"], title,
            edge ? "Верни два пальца" : d.preview ? "Раскрой ладонь" : "Два пальца")
          item(292, 268, ["fist"], "Отменить", "Сожми кулак")
        }
      }
    }
  }
}

extension DesktopView {
  func preview() {
    if d.phase >= 4 {
      placement()
      return
    }
    if choosing {
      inspector()
      return
    }
    let r = d.selected.rect
    if numeric {
      if d.preview && !r.isEmpty { markLayout(r) }
      scalePanel(max(8, width - 228), width >= 876 ? 24 : 132)
    } else if !d.local.isEmpty {
      if d.preview && d.mode >= 3 && d.mode <= 5 && !r.isEmpty {
        c.saveGState()
        c.translateBy(x: r.minX, y: r.minY)
        c.rotate(by: d.selected[4] * .pi / 180)
        let box = CGRect(origin: .zero, size: r.size)
        fill(box, rgb(0x0C8CE9, 0.08))
        border(box, blue, 0, 1.5)
        c.restoreGState()
      }
      if d.mode == 2 && d.preview && !d.original.isEmpty && height >= 414 {
        let dx = d.local[0] - d.original[0]
        let dy = d.local[1] - d.original[1]
        let x = max(8, width - 190)
        let y: CGFloat = 189
        panel(x, y, 166, 36) {
          gesture("pinch", 10, 6, 24)
          label((dx < 0 ? "← " : "→ ") + number(abs(dx)) + " px", 38, 18, 60)
          fill(CGRect(x: 99, y: 10, width: 1, height: 16), line)
          label((dy < 0 ? "↑ " : "↓ ") + number(abs(dy)) + " px", 106, 18, 56)
        }
      }
      inspector()
    }
  }
  func inspector() {
    guard width >= 876, d.local.count == 5 else { return }
    let text = !d.typeface.isEmpty
    panel(width - 264, 24, 240, 153) {
      label(text ? "T   Текст" : "▢   Параметры слоя", 12, 20, 210, nil, 12, true)
      fill(CGRect(x: 0, y: 40, width: 240, height: 1), line)
      label(text ? "Типографика" : "Положение и размер", 12, 61, 215, nil, 11, true)
      for i in 0..<4 {
        let x = CGFloat(12 + (i % 2) * 112)
        let y = CGFloat(77 + (i / 2) * 34)
        fill(CGRect(x: x, y: y, width: 104, height: 28), tile, 6)
        if text {
          let t = d.typeface
          let color =
            t[2] >= 0
            ? String(
              format: "%02X%02X%02X", Int(round(t[2] * 255)), Int(round(t[3] * 255)),
              Int(round(t[4] * 255))) : "Разные"
          let values = [
            t[1] == 1 ? "Inter Regular" : "Другой шрифт",
            t[0] == 0 ? "Разные" : number(t[0]) + " px", color,
            t[2] < 0 ? "—" : number(t[5] * 100) + "%",
          ]
          label(values[i], x + 8, y + 14, 90)
        } else {
          label(["X", "Y", "W", "H"][i], x + 9, y + 14, 15, muted)
          label(number(d.local[i]), x + 26, y + 14, 74)
        }
      }
    }
  }

  func scalePanel(_ x: CGFloat, _ y: CGFloat) {
    panel(x, y, 204, 192) {
      let name = ["Интервал", "Отступы", "Радиус"][d.mode - 6]
      label(name, 12, 20, 105, nil, 12, true)
      label("Шаг " + number(d.step) + " px", 118, 20, 74, muted, 11, false, .right)
      fill(CGRect(x: 0, y: 40, width: 204, height: 1), line)
      for i in 0...2 {
        let current = i == 1
        let y = CGFloat(46 + i * 37)
        fill(CGRect(x: 12, y: y, width: 180, height: current ? 36 : 32), current ? blue : tile, 6)
        let delta = d.value - d.before
        let limit = d.mode == 8 && !d.local.isEmpty ? min(d.local[2], d.local[3]) / 2 : 1e7
        let above = min(limit, d.value + d.step)
        let below = max(d.mode == 6 ? -1e7 : 0, d.value - d.step)
        let lhs = current ? number(d.value) + " px" : i == 0 ? "↑   Выше" : "↓   Ниже"
        let rhs =
          current
          ? (delta > 0 ? "+" : "") + number(delta) + " px" : number(i == 0 ? above : below) + " px"
        label(
          lhs, 24, y + (current ? 18 : 16), 91, current ? .white : ink, current ? 15 : 11, current)
        label(rhs, 115, y + (current ? 18 : 16), 66, current ? .white : ink, 11, true, .right)
      }
      label("Было", 12, 172, 80, muted)
      label(number(d.before) + " px", 90, 172, 102, nil, 11, true, .right)
    }
  }
  func markLayout(_ r: CGRect) {
    c.saveGState()
    defer { c.restoreGState() }
    c.translateBy(x: r.minX, y: r.minY)
    c.rotate(by: d.selected[4] * .pi / 180)
    let w = r.width
    let h = r.height
    let z = d.zoom
    let rect = CGRect(origin: .zero, size: r.size)
    let wash = rgb(0xE83B89, 0.18)
    border(rect, blue, 0, 1.5)
    var at = CGPoint(x: w / 2, y: h / 2)
    if d.mode == 6 && d.children.count == 10 {
      let child = d.children
      let v = d.vertical
      let end = (v ? child[1] + child[3] : child[0] + child[2]) * z
      let g = max(1, abs(d.value * z))
      let start = d.value < 0 ? end - g : end
      let area =
        v
        ? CGRect(x: child[0] * z, y: start, width: child[2] * z, height: g)
        : CGRect(x: start, y: child[1] * z, width: g, height: child[3] * z)
      fill(area, wash)
      at = CGPoint(x: area.midX, y: area.midY)
      fill(
        v
          ? CGRect(x: area.minX + area.width * 0.75, y: area.minY, width: 1, height: g)
          : CGRect(x: start, y: area.midY, width: g, height: 1), pink)
    } else if d.mode == 7 && d.measure.count == 5 {
      let pads = d.measure.dropFirst().map { max(0, ($0 + d.value - d.before) * z) }
      fill(CGRect(x: 0, y: 0, width: w, height: pads[1]), wash)
      fill(CGRect(x: 0, y: h - pads[3], width: w, height: pads[3]), wash)
      fill(CGRect(x: 0, y: pads[1], width: pads[0], height: max(0, h - pads[1] - pads[3])), wash)
      fill(
        CGRect(x: w - pads[2], y: pads[1], width: pads[2], height: max(0, h - pads[1] - pads[3])),
        wash)
      at = CGPoint(x: w / 2, y: pads[1] / 2)
    } else if d.mode == 8 {
      let radius = min(w / 2, h / 2, d.radius * z)
      border(rect, pink, radius, 2)
      for x in [radius, w - radius] {
        for y in [radius, h - radius] {
          dot(CGPoint(x: x, y: y), 8, pink)
          dot(CGPoint(x: x, y: y), 4, .white)
        }
      }
      at = CGPoint(x: radius, y: radius + 18)
    }
    fill(CGRect(x: at.x - 22, y: at.y - 10, width: 44, height: 20), pink, 4)
    label(number(d.value), at.x - 21, at.y, 42, .white, 11, true, .center)
    if d.local.count == 5 {
      fill(CGRect(x: w / 2 - 46, y: h + 10, width: 92, height: 24), blue, 5)
      label(
        number(d.local[2]) + " × " + number(d.local[3]), w / 2 - 44, h + 22, 88, .white, 11, true,
        .center)
    }
  }

  func targets() {
    for (i, shape) in [d.container ?? [], d.insertion ?? []].enumerated() where shape.count == 5 {
      c.saveGState()
      c.translateBy(x: shape[0], y: shape[1])
      c.rotate(by: shape[4] * .pi / 180)
      let rect = CGRect(origin: .zero, size: shape.rect.size)
      if i == 0 {
        fill(rect, rgb(0x0C8CE9, 0.04))
        border(rect, blue, 0, 2)
      } else {
        fill(rect, blue)
        border(rect, blue, 0, 1)
      }
      c.restoreGState()
    }
    guard choosing else { return }
    for mark in d.marks ?? [] {
      let p = CGPoint(x: mark[0], y: mark[1])
      let kind = Int(mark[2])
      let hot = d.hot == kind && hypot(a.point.x - p.x, a.point.y - p.y) < 20
      let color = kind == 3 || kind == 4 ? pink : blue
      if hot { dot(p, 32, color.withAlphaComponent(0.2)) }
      let size: CGFloat = kind == 1 ? 10 : 17
      let box = CGRect(x: p.x - size / 2, y: p.y - size / 2, width: size, height: size)
      let r: CGFloat = kind == 1 ? 2 : 8
      fill(box, hot ? color : .white, r)
      border(box, color, r, 1.5)
      if kind != 1 {
        label(
          ["✥", "", "↻", "↕", "↔", "○", "↔", "↔", "↕", "↕"][kind], box.minX, p.y, size, hot ? .white : color, 12, true,
          .center)
      }
    }
  }

  func placement() {
    if placingText {
      guard d.cursor.count == 2 else { return }
      // Верхний конец каретки совпадает с началом текстового слоя в Figma.
      let x = d.cursor[0].rounded()
      let y = d.cursor[1].rounded()
      let h = max(16, min(56, (29 * d.zoom).rounded()))
      let color = d.armed ? blue : rgb(0x767676)
      for pass in [true, false] {
        let pad: CGFloat = pass ? 1.5 : 0
        let ink: NSColor = pass ? .white : color
        fill(CGRect(x: x - 1 - pad, y: y - pad, width: 2 + 2 * pad, height: h + 2 * pad), ink, 1)
        for edge in [y, y + h - 2] {
          fill(
            CGRect(x: x - 6 - pad, y: edge - pad, width: 12 + 2 * pad, height: 2 + 2 * pad), ink, 1)
        }
      }
      return
    }
    if width >= 876 {
      let r = d.draft.rect
      panel(width - 264, 24, 240, 92) {
        label(
          d.phase == 4
            ? "Начало" : d.holding ? "Размер сохранён" : "Размер",
          12, 20, 216, nil, 12, true)
        fill(CGRect(x: 0, y: 40, width: 240, height: 1), line)
        if d.phase == 4 {
          label(
            d.armed ? "Сделай щипок в этой точке" : "Укажи место на холсте", 12, 66, 216, muted, 12)
        } else {
          for i in 0..<2 {
            let x = CGFloat(12 + i * 112)
            fill(CGRect(x: x, y: 52, width: 104, height: 28), tile, 6)
            label(i == 0 ? "W" : "H", x + 9, 66, 15, muted)
            label(number((i == 0 ? r.width : r.height) / d.zoom), x + 26, 66, 74)
          }
        }
      }
    }
    if d.cursor.count == 2 {
      let p = CGPoint(x: d.cursor[0], y: d.cursor[1])
      dot(p, 16, .white)
      dot(p, 13, blue)
      dot(p, 6, .white)
    } else if !d.draft.isEmpty {
      let r = d.draft.rect
      let path: NSBezierPath
      if d.shape == 2 {
        path = NSBezierPath(ovalIn: r)
      } else if d.shape == 3 || d.shape == 4 {
        path = NSBezierPath()
        let count = d.shape == 3 ? 3 : 10
        for i in 0..<count {
          let angle = Double(i) * 2 * Double.pi / Double(count)
          let f: CGFloat = count == 10 && i % 2 == 1 ? 0.45 : 1
          let p = CGPoint(
            x: r.midX + sin(angle) * r.width / 2 * f, y: r.midY - cos(angle) * r.height / 2 * f)
          if i == 0 { path.move(to: p) } else { path.line(to: p) }
        }
        path.close()
      } else {
        path = NSBezierPath(rect: r)
      }
      rgb(0x0C8CE9, 0.15).setFill()
      path.fill()
      blue.setStroke()
      path.lineWidth = 1.5
      path.stroke()

    }
  }
}
