import AVFoundation
import CoreImage
import Foundation
import Vision

// Запрос, кадр и предварительное изображение остаются в памяти процесса.
enum Adapter {
  static let order: [VNHumanHandPoseObservation.JointName] = [
    .wrist, .thumbCMC, .thumbMP, .thumbIP, .thumbTip,
    .indexMCP, .indexPIP, .indexDIP, .indexTip,
    .middleMCP, .middlePIP, .middleDIP, .middleTip,
    .ringMCP, .ringPIP, .ringDIP, .ringTip,
    .littleMCP, .littlePIP, .littleDIP, .littleTip,
  ]
  static func convert(_ o: VNHumanHandPoseObservation) -> Pose? {
    let side: String
    switch o.chirality {
    case .left: side = "Left"
    case .right: side = "Right"
    default: return nil
    }
    guard let p = try? o.recognizedPoints(.all) else { return nil }
    return pack(side: side) { key in
      guard let j = p[key], j.confidence > 0 else { return nil }
      return (j.location, Double(j.confidence))
    }
  }

  static func pack(
    side: String, point: (VNHumanHandPoseObservation.JointName) -> (CGPoint, Double)?
  ) -> Pose? {
    // Нулевая уверенность обозначает пропуск. Индексы остальных суставов не сдвигаются.
    let joints: [[Double]] = order.map { key in
      guard let (p, score) = point(key), p.x.isFinite, p.y.isFinite, score > 0 else {
        return [0, 0, 0]
      }
      return [p.x, 1 - p.y, score]
    }
    guard joints.contains(where: { $0[2] > 0 }) else { return nil }
    return Pose(side: side, joints: joints)
  }
}
protocol Source: AnyObject {
  func start(event: @escaping (Status) -> Void, frame: @escaping (Observation) -> Void)
  func stop()
  func show(_ visible: Bool)
}
// Все команды идут по очереди сервера. AVFoundation и Vision не блокируют её.
final class Capture: NSObject, Source {
  let control: DispatchQueue
  private let operations = DispatchQueue(label: "camera.capture")
  private let frames = DispatchQueue(label: "camera.vision", qos: .userInitiated)
  private var current: Run?
  init(queue: DispatchQueue) { control = queue }
  func start(event: @escaping (Status) -> Void, frame: @escaping (Observation) -> Void) {
    stop()
    let run = Run(control: control, frames: frames, event: event, frame: frame)
    current = run
    func authorize(_ ok: Bool) {
      control.async { [weak self] in
        guard let self, self.current === run else { return }
        if ok { self.operations.async { run.open() } } else { run.report(.denied) }
      }
    }
    switch AVCaptureDevice.authorizationStatus(for: .video) {
    case .notDetermined:
      event(.permission)
      AVCaptureDevice.requestAccess(for: .video, completionHandler: authorize)
    case .authorized: authorize(true)
    default: authorize(false)
    }
  }
  func stop() {
    guard let run = current else { return }
    current = nil
    run.invalidate()
    operations.async { run.close() }
  }
  func show(_ visible: Bool) { current?.setPreview(visible) }
}
final class Run: NSObject, AVCaptureVideoDataOutputSampleBufferDelegate {
  let session = AVCaptureSession()
  let output = AVCaptureVideoDataOutput()
  let request = VNDetectHumanHandPoseRequest()
  let context = CIContext(options: [.cacheIntermediates: false])
  let control: DispatchQueue
  let frames: DispatchQueue
  let event: (Status) -> Void
  let frame: (Observation) -> Void
  let lock = NSLock()
  private var cancelled = false
  private var preview = false
  private var lastPreview = -Double.infinity
  private var rotation: AnyObject?
  private var observers = [NSObjectProtocol]()
  init(
    control: DispatchQueue, frames: DispatchQueue, event: @escaping (Status) -> Void,
    frame: @escaping (Observation) -> Void
  ) {
    self.control = control
    self.frames = frames
    self.event = event
    self.frame = frame
    request.maximumHandCount = 2
  }
  func invalidate() {
    lock.withLock {
      cancelled = true
      preview = false
    }
  }
  func setPreview(_ b: Bool) { lock.withLock { preview = b } }
  var valid: Bool { lock.withLock { !cancelled } }
  func report(_ s: Status) { control.async { if self.valid { self.event(s) } } }
  func open() {
    guard valid else { return }
    guard let camera = AVCaptureDevice.default(for: .video) else { return report(.missing) }
    guard !camera.isInUseByAnotherApplication else { return report(.busy) }
    do {
      let input = try AVCaptureDeviceInput(device: camera)
      guard session.canAddInput(input) else { return report(.busy) }
      session.addInput(input)
      if session.canSetSessionPreset(.hd1280x720) { session.sessionPreset = .hd1280x720 }
      output.alwaysDiscardsLateVideoFrames = true
      output.videoSettings = [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA]
      output.setSampleBufferDelegate(self, queue: frames)
      guard session.canAddOutput(output) else { return report(.busy) }
      session.addOutput(output)
      if let link = output.connection(with: .video) {
        if link.isVideoMirroringSupported {
          link.automaticallyAdjustsVideoMirroring = false
          link.isVideoMirrored = false
        }
        if #available(macOS 14.0, *) {
          let coordinator = AVCaptureDevice.RotationCoordinator(device: camera, previewLayer: nil)
          let angle = coordinator.videoRotationAngleForHorizonLevelCapture
          if link.isVideoRotationAngleSupported(angle) { link.videoRotationAngle = angle }
          rotation = coordinator
        }
      }
      if camera.activeFormat.videoSupportedFrameRateRanges.contains(where: {
        $0.minFrameRate <= 30 && $0.maxFrameRate >= 30
      }) {
        try camera.lockForConfiguration()
        camera.activeVideoMinFrameDuration = CMTime(value: 1, timescale: 30)
        camera.activeVideoMaxFrameDuration = CMTime(value: 1, timescale: 30)
        camera.unlockForConfiguration()
      }
      for name in [
        AVCaptureSession.runtimeErrorNotification, AVCaptureSession.wasInterruptedNotification,
      ] {
        observers.append(
          NotificationCenter.default.addObserver(forName: name, object: session, queue: nil) {
            [weak self] _ in self?.report(camera.isConnected ? .busy : .missing)
          })
      }
      guard valid else { return }
      session.startRunning()
      guard valid else { return close() }
      report(session.isRunning ? .running : .busy)
    } catch {
      report(AVCaptureDevice.authorizationStatus(for: .video) == .authorized ? .busy : .denied)
    }
  }
  func close() {
    for token in observers { NotificationCenter.default.removeObserver(token) }
    observers.removeAll()
    output.setSampleBufferDelegate(nil, queue: nil)
    if session.isRunning { session.stopRunning() }
  }
  func captureOutput(
    _ output: AVCaptureOutput, didOutput sample: CMSampleBuffer,
    from connection: AVCaptureConnection
  ) {
    autoreleasepool {
      guard valid, let pixel = CMSampleBufferGetImageBuffer(sample) else { return }
      let started = now()
      let pts = CMSampleBufferGetPresentationTimeStamp(sample).seconds
      let lag = CMClockGetTime(CMClockGetHostTimeClock()).seconds - pts
      guard lag.isFinite, lag < 0.2 else { return }
      let image = CIImage(cvPixelBuffer: pixel)
      let width = CVPixelBufferGetWidth(pixel)
      let height = CVPixelBufferGetHeight(pixel)
      // DataOutput выдаёт буфер в ориентации соединения, без отражения.
      var poses = [Pose]()
      do {
        try VNImageRequestHandler(cvPixelBuffer: pixel, orientation: .up).perform([request])
        poses = (request.results ?? []).compactMap(Adapter.convert)
      } catch { poses = [] }
      let stamp = unixMilliseconds()
      guard valid, now() - started + max(0, lag) < 0.2 else { return }
      var sample = Observation(time: stamp, width: width, height: height, hands: poses)
      if lock.withLock({ preview }), started - lastPreview >= 1.0 / 12 {
        lastPreview = started
        let scale = min(480.0 / Double(width), 270.0 / Double(height), 1)
        let small = image.transformed(by: CGAffineTransform(scaleX: scale, y: scale))
        sample.jpeg = context.jpegRepresentation(
          of: small, colorSpace: CGColorSpaceCreateDeviceRGB(),
          options: [kCGImageDestinationLossyCompressionQuality as CIImageRepresentationOption: 0.62]
        )
      }
      let finished = sample
      control.async {
        guard self.valid, now() - started + max(0, lag) < 0.2 else { return }
        self.frame(finished)
      }
    }
  }
}
