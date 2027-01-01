import Foundation

// Только геометрия в логических пикселях редактора. Начало координат сверху слева.
struct Aim: Equatable {
  let time: Int64
  let window, viewport, target: CGRect
  let point: CGPoint
  let density, angle, radius: CGFloat
  let armed: Bool
  var desktop: Desktop?

  init(_ n: [Double]) throws {
    guard n.count == 19, let stamp = Int64(exactly: n[0]), stamp > 0,
      n.dropFirst().allSatisfy({ $0.isFinite && abs($0) <= 1e7 }),
      n[3] > 0, n[4] > 0, (0.4...10).contains(n[5]), n[8] > 0, n[9] > 0,
      n[10] >= 0, n[10] <= n[8] + 0.5, n[11] >= 0, n[11] <= n[9] + 0.5,
      n[14] >= 0, n[15] >= 0, abs(n[16]) <= 180, n[17] >= 0,
      n[18] == 0 || n[18] == 1
    else { throw WireError.invalid }
    time = stamp
    window = CGRect(x: n[1], y: n[2], width: n[3], height: n[4])
    density = n[5]
    viewport = CGRect(x: n[6], y: n[7], width: n[8], height: n[9])
    point = CGPoint(x: n[10], y: n[11])
    target = CGRect(x: n[12], y: n[13], width: n[14], height: n[15])
    angle = n[16]
    radius = n[17]
    armed = n[18] == 1
  }

  static func samePosition(_ a: CGRect, _ b: CGRect) -> Bool {
    abs(a.minX - b.minX) <= 1 && abs(a.minY - b.minY) <= 1 && abs(a.width - b.width) <= 1
      && abs(a.height - b.height) <= 1
  }

  func fresh(at t: Int64) -> Bool { time >= t - 200 && time <= t + 50 }

  enum Presentation { case live, panels, hidden }
  func presentation(at t: Int64) -> Presentation {
    if fresh(at: t) { return .live }
    // Отдельное кольцо гаснет. Панели живут до команды скрытия или закрытия канала.
    return desktop != nil && t >= time ? .panels : .hidden
  }
  func sameWindow(_ frame: CGRect) -> Bool {
    abs(frame.minX - window.minX) <= 3 && abs(frame.minY - window.minY) <= 3
      && abs(frame.width - window.width) <= 3 && abs(frame.height - window.height) <= 3
  }
  func canvas(in frame: CGRect, backing: CGFloat) -> CGRect? {
    // Не показываем указатель в соседнем окне Figma или во время его перемещения.
    guard sameWindow(frame), backing > 0 else { return nil }
    let scale = density / backing
    // Вкладки Desktop находятся над редактором. Нижняя граница холста совпадает с окном.
    let rect = CGRect(
      x: frame.minX + viewport.minX * scale, y: frame.maxY - viewport.height * scale,
      width: viewport.width * scale, height: viewport.height * scale)
    guard frame.insetBy(dx: -3, dy: -3).contains(rect), rect.width >= 32, rect.height >= 32
    else { return nil }
    return rect
  }
}
