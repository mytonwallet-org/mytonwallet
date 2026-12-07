import AVFoundation
import UIKit
import WalletContext

/// Draws a video's frames, fitted with its own shape, over its page's picture, the video's first frame, which shows
/// until the video draws
final class MediaViewerPlayerView: UIView {
    override static var layerClass: AnyClass { AVPlayerLayer.self }

    var player: AVPlayer? {
        get { playerLayer.player }
        set { playerLayer.player = newValue }
    }

    private var playerLayer: AVPlayerLayer { layer as! AVPlayerLayer }

    override init(frame: CGRect) {
        super.init(frame: frame)
        playerLayer.videoGravity = .resizeAspect
        isUserInteractionEnabled = false
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }
}

/// Telegram's bar under a video in the media viewer: play or pause, the time played, a seek bar and the length. It plays
/// the shown page's video, which streams its link by byte ranges, so it starts before it has loaded.
@MainActor
final class MediaViewerVideoBar: UIView {
    static let height: CGFloat = 44
    private static let sideInset: CGFloat = 8
    private static let timeWidth: CGFloat = 52

    private(set) var player: AVPlayer?
    /// Runs when the shown video cannot play
    var onFailure: (() -> Void)?

    private let playButton = UIButton(type: .system)
    private let timeLabel = UILabel()
    private let slider = UISlider()
    private let durationLabel = UILabel()
    private var url: URL?
    private var timeObserver: Any?
    private var endObserver: NSObjectProtocol?
    private var statusObservation: NSKeyValueObservation?
    private var isSeeking = false

    override init(frame: CGRect) {
        super.init(frame: frame)
        backgroundColor = UIColor.black.withAlphaComponent(0.5)
        playButton.tintColor = .white
        playButton.addTarget(self, action: #selector(togglePlayback), for: .touchUpInside)
        for label in [timeLabel, durationLabel] {
            label.font = .monospacedDigitSystemFont(ofSize: 13, weight: .medium)
            label.textColor = .white
            label.textAlignment = .center
            label.isAccessibilityElement = false
        }
        slider.minimumTrackTintColor = .white
        slider.maximumTrackTintColor = UIColor.white.withAlphaComponent(0.3)
        slider.setThumbImage(Self.makeThumb(), for: .normal)
        slider.addTarget(self, action: #selector(seekStarted), for: .touchDown)
        slider.addTarget(self, action: #selector(seekMoved), for: .valueChanged)
        slider.addTarget(self, action: #selector(seekEnded), for: [.touchUpInside, .touchUpOutside, .touchCancel])
        for view in [playButton, timeLabel, slider, durationLabel] {
            addSubview(view)
        }
        update()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let height = bounds.height
        playButton.frame = CGRect(x: Self.sideInset, y: 0, width: height, height: height)
        timeLabel.frame = CGRect(x: playButton.frame.maxX, y: 0, width: Self.timeWidth, height: height)
        durationLabel.frame = CGRect(x: bounds.width - Self.sideInset - Self.timeWidth, y: 0, width: Self.timeWidth, height: height)
        slider.frame = CGRect(x: timeLabel.frame.maxX, y: 0, width: max(0, durationLabel.frame.minX - timeLabel.frame.maxX), height: height)
    }

    /// Plays `url` from its start, in place of any other video, and gives its player for the page to draw
    func play(_ url: URL) -> AVPlayer {
        if url == self.url, let player { return player }
        stop()
        let player = AVPlayer(url: url)
        self.url = url
        self.player = player
        timeObserver = player.addPeriodicTimeObserver(
            forInterval: CMTime(value: 1, timescale: 10),
            queue: .main
        ) { [weak self] _ in
            MainActor.assumeIsolated { self?.update() }
        }
        endObserver = NotificationCenter.default.addObserver(
            forName: AVPlayerItem.didPlayToEndTimeNotification,
            object: player.currentItem,
            queue: .main
        ) { [weak self] _ in
            // An ended video stands at its start, for Play to play it again
            MainActor.assumeIsolated {
                self?.player?.seek(to: .zero)
                self?.pause()
            }
        }
        statusObservation = player.currentItem?.observe(\.status) { [weak self] _, _ in
            Task { @MainActor in self?.handleStatus() }
        }
        player.play()
        update()
        return player
    }

    func pause() {
        player?.pause()
        update()
    }

    /// Releases the video, and its first frame shows again
    func stop() {
        if let timeObserver { player?.removeTimeObserver(timeObserver) }
        if let endObserver { NotificationCenter.default.removeObserver(endObserver) }
        statusObservation = nil
        timeObserver = nil
        endObserver = nil
        player?.pause()
        player = nil
        url = nil
        update()
    }

    private func handleStatus() {
        guard player?.currentItem?.status == .failed else {
            update()
            return
        }
        stop()
        onFailure?()
    }

    @objc private func togglePlayback() {
        guard let player else { return }
        if player.rate == 0 { player.play() } else { player.pause() }
        update()
    }

    @objc private func seekStarted() {
        isSeeking = true
    }

    @objc private func seekMoved() {
        timeLabel.text = Self.format(Double(slider.value))
        player?.seek(
            to: CMTime(seconds: Double(slider.value), preferredTimescale: 600),
            toleranceBefore: .zero,
            toleranceAfter: .zero
        )
    }

    @objc private func seekEnded() {
        isSeeking = false
    }

    private var duration: Double? {
        guard let seconds = player?.currentItem?.duration.seconds, seconds.isFinite, seconds > 0 else { return nil }
        return seconds
    }

    private func update() {
        let isPlaying = (player?.rate ?? 0) != 0
        let isReady = duration != nil
        playButton.setImage(UIImage(systemName: isPlaying ? "pause.fill" : "play.fill"), for: .normal)
        playButton.accessibilityLabel = lang(isPlaying ? "Pause" : "Play")
        playButton.isEnabled = isReady
        slider.isEnabled = isReady
        slider.maximumValue = Float(duration ?? 0)
        durationLabel.text = Self.format(duration ?? 0)
        guard !isSeeking else { return }
        let position = player?.currentTime().seconds ?? 0
        slider.value = Float(position.isFinite ? position : 0)
        timeLabel.text = Self.format(position)
    }

    /// A video's length as a player shows it: 0:07, 12:30, 1:02:03
    static func format(_ seconds: Double) -> String {
        let total = Int(seconds.isFinite ? max(0, seconds) : 0)
        let hours = total / 3600
        let minutes = total / 60 % 60
        return hours > 0
            ? String(format: "%d:%02d:%02d", hours, minutes, total % 60)
            : String(format: "%d:%02d", minutes, total % 60)
    }

    /// Telegram's seek bar thumb: a white dot
    private static func makeThumb() -> UIImage {
        let size = CGSize(width: 12, height: 12)
        return UIGraphicsImageRenderer(size: size).image { _ in
            UIColor.white.setFill()
            UIBezierPath(ovalIn: CGRect(origin: .zero, size: size)).fill()
        }
    }
}
