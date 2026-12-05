import XCTest
import UIKit
@testable import UIComponents
import WalletContext
import WalletCore
import WalletResources

/// A search field records as the Agent's field does, and its transcript becomes the query: there is nothing to send
final class SearchFieldDictationTests: XCTestCase {
    override static func setUp() {
        super.setUp()
        _ = WalletResourcesBundle.bundle.load()
    }

    /// The microphone shows while the field allows it, once the user has allowed the Agent, and not while recording.
    /// The consent is read again each time the field allows it, and until then the consent read last holds, so the
    /// microphone shows at once.
    @MainActor
    func testMicrophoneShowsWhileAllowedOnceTheAgentIsAllowedAndNotWhileRecording() async {
        let fixture = SearchDictationFixture()
        fixture.isConsentGiven = false
        fixture.dictation.isMicrophoneAllowed = true
        await fixture.waitForConsentReads(1)
        XCTAssertFalse(fixture.dictation.isMicrophoneShown, "Without the Agent's consent")

        fixture.dictation.isMicrophoneAllowed = false
        fixture.isConsentGiven = true
        fixture.dictation.isMicrophoneAllowed = true
        await fixture.waitForConsentReads(2)
        XCTAssertTrue(fixture.dictation.isMicrophoneShown)

        fixture.dictation.isMicrophoneAllowed = false
        XCTAssertFalse(fixture.dictation.isMicrophoneShown, "Not while the field isn't edited")
        let otherField = SearchDictationFixture()
        otherField.dictation.isMicrophoneAllowed = true
        XCTAssertTrue(otherField.dictation.isMicrophoneShown, "At once, with the consent another field read last")
        fixture.dictation.isMicrophoneAllowed = true
        XCTAssertTrue(fixture.dictation.isMicrophoneShown, "At once, while the consent is read again")
        await fixture.waitForConsentReads(3)
        XCTAssertTrue(fixture.dictation.isMicrophoneShown)

        await fixture.hold()
        XCTAssertFalse(fixture.dictation.isMicrophoneShown, "The recording circle stands in the microphone's place")
        XCTAssertTrue(fixture.dictation.isRecordingShown, "The recording stands over the field's content")
        fixture.controller.cancel()
        XCTAssertTrue(fixture.dictation.isMicrophoneShown)
        XCTAssertFalse(fixture.dictation.isRecordingShown)
    }

    /// Letting go of the held microphone anywhere short of the cross puts the transcript in the field, also past the
    /// microphone toward the field's end, where the Agent's field would send it
    @MainActor
    func testHeldRecordingPutsItsTranscriptInTheFieldShortOfTheCross() async {
        let fixture = SearchDictationFixture()
        await fixture.hold()
        fixture.controller.touchMoved(x: 200)
        XCTAssertEqual(fixture.controller.state.holdZone, .stop)
        fixture.controller.touchEnded(x: 200)
        XCTAssertEqual(fixture.controller.state.phase, .recognizing)
        XCTAssertFalse(fixture.controller.state.isSending)
        XCTAssertTrue(fixture.dictation.isRecordingShown, "The recognition shows in the field")

        await fixture.answer(text: "toncoin price")
        XCTAssertEqual(fixture.transcripts, ["toncoin price"])
        XCTAssertFalse(fixture.dictation.isRecordingShown)
    }

    /// The held circle travels to the cross at the field's start; let go past halfway to it, the recording is cancelled
    @MainActor
    func testSlidingTheHeldMicrophoneToTheCrossAndLettingGoCancels() async {
        let fixture = SearchDictationFixture()
        await fixture.hold()
        fixture.controller.touchMoved(x: -40)
        XCTAssertEqual(fixture.controller.state.holdZone, .stop, "Short of halfway to the cross")
        fixture.controller.touchMoved(x: -200)
        XCTAssertEqual(fixture.controller.state.holdZone, .cancel)
        fixture.controller.touchEnded(x: -200)

        XCTAssertEqual(fixture.controller.state.phase, .idle)
        XCTAssertEqual(fixture.recorder.cancelCount, 1)
        XCTAssertFalse(fixture.dictation.isRecordingShown)
        await fixture.drainTasks()
        XCTAssertTrue(fixture.requests.isEmpty, "Nothing is transcribed")
        XCTAssertTrue(fixture.transcripts.isEmpty)
    }

    /// However the recording ends, the field takes the focus back, which shows its microphone, but not as the field's
    /// own editing ends it
    @MainActor
    func testEndOfARecordingGivesTheFieldTheFocusUnlessTheFieldEndedIt() async throws {
        let fixture = SearchDictationFixture()
        await fixture.hold()
        fixture.controller.touchEnded()
        XCTAssertEqual(fixture.endCount, 0, "Not while recognizing")
        await fixture.answer(text: "btc")
        XCTAssertEqual(fixture.endCount, 1, "After the transcript")

        fixture.controller.touchBegan()
        await fixture.waitForRecorder(count: 2)
        fixture.controller.touchEnded()
        fixture.tap(try XCTUnwrap(fixture.findCancelButton()))
        XCTAssertEqual(fixture.controller.state.phase, .idle)
        XCTAssertEqual(fixture.endCount, 2, "After the cross")

        fixture.controller.touchBegan()
        await fixture.waitForRecorder(count: 3)
        fixture.dictation.cancel()
        XCTAssertEqual(fixture.controller.state.phase, .idle)
        XCTAssertEqual(fixture.endCount, 2, "The field that ends its editing keeps it ended")
    }

    /// A tap records hands-free, the circle being the stop, whose tap puts the transcript in the field
    @MainActor
    func testTapRecordsHandsFreeUntilItsStopIsTapped() async throws {
        let fixture = SearchDictationFixture()
        fixture.controller.touchBegan()
        await fixture.waitForRecorder()
        fixture.controller.touchEnded()
        XCTAssertEqual(fixture.controller.state.phase, .handsFree)
        XCTAssertTrue(fixture.dictation.isRecordingShown)
        fixture.scheduler.advance(by: 5)
        XCTAssertEqual(fixture.controller.state.phase, .handsFree, "It records until its stop is tapped")

        let stop = try XCTUnwrap(fixture.host.subviews.compactMap { $0 as? AgentDictationTouchView }.first)
        XCTAssertTrue(stop.accessibilityActivate())
        XCTAssertEqual(fixture.controller.state.phase, .recognizing)
        await fixture.answer(text: "usdt")
        XCTAssertEqual(fixture.transcripts, ["usdt"])
    }
}

@MainActor
private final class SearchDictationFixture {
    let scheduler = AgentDictationTestScheduler()
    let recorder = AgentDictationTestRecorder()
    let host = UIView(frame: CGRect(x: 0, y: 0, width: 320, height: 80))
    var isConsentGiven = true
    private(set) var consentReads = 0
    private(set) var recordingStarts = 0
    private(set) var requests: [ApiAgentV2TranscriptionRequest] = []
    private(set) var transcripts: [String] = []
    private(set) var endCount = 0
    private var transcriptionContinuation: CheckedContinuation<ApiAgentV2TranscriptionResponse, Error>?

    lazy var controller = AgentDictationController(
        scheduler: scheduler,
        requestPermission: { true },
        makeRecorder: { [unowned self] in
            recordingStarts += 1
            return recorder
        },
        transcribe: { [unowned self] request in
            requests.append(request)
            return try await withCheckedThrowingContinuation { transcriptionContinuation = $0 }
        },
        haptic: {},
        gestureFeedback: {},
        failureFeedback: {},
        observeLifecycle: false
    )

    /// A field as wide as the token picker's, with its microphone at its end
    lazy var dictation: SearchFieldDictationView = {
        let field = UIView(frame: CGRect(x: 10, y: 16, width: 300, height: 48))
        let microphone = UIButton(frame: CGRect(x: 260, y: 8, width: 32, height: 32))
        field.addSubview(microphone)
        self.host.addSubview(field)
        let dictation = SearchFieldDictationView(
            field: field,
            content: field,
            overlayHost: self.host,
            microphone: microphone,
            cornerRadius: 24,
            controller: self.controller,
            loadConsent: { [unowned self] in
                consentReads += 1
                return isConsentGiven
            }
        )
        dictation.onTranscript = { [unowned self] in transcripts.append($0) }
        dictation.onEnd = { [unowned self] in endCount += 1 }
        return dictation
    }()

    init() {
        _ = dictation
    }

    /// A touch on the microphone held past a tap's time, recording
    func hold() async {
        controller.touchBegan()
        await waitForRecorder()
        scheduler.advance(by: 1)
        XCTAssertTrue(controller.state.isHeld)
    }

    func waitForRecorder(count: Int = 1) async {
        for _ in 0..<100 where recordingStarts < count { await Task.yield() }
        for _ in 0..<20 { await Task.yield() }
        XCTAssertEqual(recordingStarts, count)
    }

    /// UIAgentTests run without a host app, so UIApplication cannot dispatch a control's target actions
    func tap(_ control: UIControl) {
        for target in control.allTargets {
            for action in control.actions(forTarget: target, forControlEvent: .touchUpInside) ?? [] {
                (target as? NSObject)?.perform(NSSelectorFromString(action), with: control)
            }
        }
    }

    func findCancelButton() -> UIButton? {
        dictation.subviews.compactMap { $0 as? UIButton }.first { $0.accessibilityIdentifier == "search_dictation_cancel" }
    }

    func waitForConsentReads(_ count: Int) async {
        for _ in 0..<100 where consentReads < count { await Task.yield() }
        await drainTasks()
        XCTAssertEqual(consentReads, count)
    }

    func answer(text: String) async {
        for _ in 0..<100 where transcriptionContinuation == nil { await Task.yield() }
        transcriptionContinuation?.resume(returning: .init(outcome: .transcribed, text: text))
        transcriptionContinuation = nil
        await drainTasks()
    }

    func drainTasks() async {
        for _ in 0..<50 { await Task.yield() }
    }
}
