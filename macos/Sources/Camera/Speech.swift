import AVFoundation
import AppKit
import Speech

// Одна команда за запуск. Все переходы состояния происходят на main.
final class LocalSpeech {
  private var generation = 0
  private var engine: AVAudioEngine?
  private var recognizer: SFSpeechRecognizer?
  private var task: SFSpeechRecognitionTask?
  private var request: SFSpeechAudioBufferRecognitionRequest?
  private var silence: DispatchWorkItem?
  private var send: ((String) -> Void)?
  func stop() {
    generation += 1
    send = nil
    silence?.cancel()
    silence = nil
    if let engine {
      engine.stop()
      engine.inputNode.removeTap(onBus: 0)
    }
    request?.endAudio()
    task?.cancel()
    engine = nil
    request = nil
    task = nil
    recognizer = nil
  }
  private func finish(_ value: String) {
    let report = send
    stop()
    report?(value)
  }
  func listen(_ report: @escaping (String) -> Void) {
    stop()
    send = report
    let epoch = generation
    guard let r = SFSpeechRecognizer(locale: Locale(identifier: "ru-RU")),
      r.supportsOnDeviceRecognition
    else {
      return finish("speechUnavailable")
    }
    recognizer = r
    report("speechRequest")
    SFSpeechRecognizer.requestAuthorization { [weak self] status in
      DispatchQueue.main.async {
        guard let self, self.generation == epoch else { return }
        guard status == .authorized else { return self.finish("speechDenied") }
        AVCaptureDevice.requestAccess(for: .audio) { [weak self] ok in
          DispatchQueue.main.async {
            guard let self, self.generation == epoch else { return }
            guard ok else { return self.finish("speechDenied") }
            self.record(epoch)
          }
        }
      }
    }
  }
  private func record(_ epoch: Int) {
    guard let recognizer, recognizer.supportsOnDeviceRecognition, recognizer.isAvailable,
      NSWorkspace.shared.frontmostApplication?.bundleIdentifier == "com.figma.Desktop"
    else { return finish("speechUnavailable") }
    let req = SFSpeechAudioBufferRecognitionRequest()
    req.requiresOnDeviceRecognition = true
    req.shouldReportPartialResults = true
    req.taskHint = .confirmation
    req.contextualStrings = [
      "автолейаут", "отступы", "радиус", "закругление", "скругление", "на передний план", "фрейм", "интервал", "прямоугольник", "сетка",
    ]
    let audio = AVAudioEngine()
    let input = audio.inputNode
    let format = input.outputFormat(forBus: 0)
    guard format.sampleRate > 0, format.channelCount > 0 else { return finish("speechUnavailable") }
    input.installTap(onBus: 0, bufferSize: 1024, format: format) { buffer, _ in req.append(buffer) }
    engine = audio
    request = req
    do { try audio.start() } catch { return finish("speechUnavailable") }
    send?("speechListening")
    task = recognizer.recognitionTask(with: req) { [weak self] result, error in
      DispatchQueue.main.async {
        guard let self, self.generation == epoch else { return }
        guard let result else {
          if error != nil { self.finish("speechEmpty") }
          return
        }
        let phrase = result.bestTranscription.formattedString
        guard !phrase.isEmpty, phrase.utf16.count <= 160 else { return self.finish("speechEmpty") }
        self.silence?.cancel()
        let end = DispatchWorkItem { [weak self] in
          guard let self, self.generation == epoch else { return }
          self.finish("speech:\(unixMilliseconds()):\(phrase)")
        }
        self.silence = end
        DispatchQueue.main.asyncAfter(deadline: .now() + (result.isFinal ? 0 : 1.05), execute: end)
      }
    }
    DispatchQueue.main.asyncAfter(deadline: .now() + 12) { [weak self] in
      if self?.generation == epoch { self?.finish("speechEmpty") }
    }
  }
}
