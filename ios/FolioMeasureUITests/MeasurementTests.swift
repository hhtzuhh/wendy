import XCTest
import Vision

final class SurveyGeometryTests: XCTestCase {
    typealias Point = SIMD3<Float>

    func testFrontWidthAndHeightFollowGravityAtAnyYawAndCornerOrder() throws {
        let bottomLeft = Point(4, -0.6, -3)
        let along = Point(0.6, 0, -0.8)
        let up = Point(0, 1, 0)
        let topLeft = bottomLeft + up * Float(0.9)
        let bottomRight = bottomLeft + along * Float(2.4)
        let corners: [Point] = [bottomLeft, bottomRight, topLeft + along * Float(2), topLeft]
        for indices in [[0, 1, 2, 3], [2, 3, 0, 1], [1, 0, 3, 2]] {
            let geometry = try XCTUnwrap(SurveyGeometry(points: indices.map { corners[$0] }))
            let front = try XCTUnwrap(geometry.frontDimensions)
            XCTAssertEqual(front.widthMeters, 2.4, accuracy: 0.00001)
            XCTAssertEqual(front.heightMeters, 0.9, accuracy: 0.00001)
            XCTAssertEqual(try XCTUnwrap(geometry.area), 1.98, accuracy: 0.00001)
        }
        let x = Point(1, 0, 0)
        for top in [Point(0, 0, 1), Point(0, 1, 1)] {
            let tilted = try XCTUnwrap(SurveyGeometry(points: [.zero, x, x + top, top]))
            XCTAssertNil(tilted.frontDimensions)
        }
        XCTAssertNil(SurveyGeometry(points: [bottomLeft, bottomLeft + along])?.frontDimensions)
    }

    func testPhotoClippingPreservesPointIdentitiesAndAllowsAnInteriorCloseUp() throws {
        let bounds = CGRect(x: 0, y: 0, width: 100, height: 100)
        func overlay(_ points: [Point]) -> SurveyPhotoOverlay? {
            SurveyPhotoOverlay(points: points, bounds: bounds, depth: { $0.z },
                               project: { CGPoint(x: CGFloat($0.x / $0.z), y: CGFloat($0.y / $0.z)) })
        }
        func rectangle(_ left: Float, _ top: Float, _ right: Float, _ bottom: Float) -> [Point] {
            [Point(left, top, 1), Point(right, top, 1), Point(right, bottom, 1), Point(left, bottom, 1)]
        }
        let whole = try XCTUnwrap(overlay(rectangle(20, 20, 60, 80)))
        XCTAssertFalse(whole.isPartial)
        XCTAssertEqual(whole.edges.count, 4)
        let partial = try XCTUnwrap(overlay(rectangle(-30, 20, 60, 80)))
        XCTAssertEqual(partial.markers, [nil, CGPoint(x: 60, y: 20), CGPoint(x: 60, y: 80), nil])
        XCTAssertEqual(partial.edges.count, 3)
        XCTAssertEqual(partial.edges[0].0, CGPoint(x: 0, y: 20))
        XCTAssertEqual(partial.edges[0].1, CGPoint(x: 60, y: 20))
        let interior = try XCTUnwrap(overlay(rectangle(-20, -20, 120, 120)))
        XCTAssertTrue(interior.isPartial)
        XCTAssertTrue(interior.markers.allSatisfy { $0 == nil })
        XCTAssertTrue(interior.edges.isEmpty)
        XCTAssertNil(overlay(rectangle(110, 110, 150, 150)))
        XCTAssertNil(overlay([Point(-20, -20, -1), Point(-60, -20, -1)]))
        let crossing = try XCTUnwrap(overlay([Point(-40, 40, -1), Point(60, 40, 1)]))
        XCTAssertEqual(crossing.markers, [nil, CGPoint(x: 60, y: 40)])
        XCTAssertEqual(crossing.edges.count, 1)
    }

    func testVisionSelectionUsesTheRotatedCroppedPreviewAndReturnsCameraImageCorners() throws {
        func observation(x: ClosedRange<CGFloat>, y: ClosedRange<CGFloat>) -> VNRectangleObservation {
            VNRectangleObservation(requestRevision: VNDetectRectanglesRequestRevision1,
                                   topLeft: .init(x: x.lowerBound, y: 1 - y.lowerBound),
                                   topRight: .init(x: x.upperBound, y: 1 - y.lowerBound),
                                   bottomRight: .init(x: x.upperBound, y: 1 - y.upperBound),
                                   bottomLeft: .init(x: x.lowerBound, y: 1 - y.upperBound))
        }
        let target = observation(x: 0.25...0.55, y: 0.2...0.45)
        let partiallyCropped = observation(x: 0.2...0.56, y: 0.01...0.5)
        let besideAim = observation(x: 0.75...0.84, y: 0.22...0.44)
        let display = CGAffineTransform(a: 0, b: 1.4, c: -1.4, d: 0, tx: 1.2, ty: -0.2)
        let aim = CGPoint(x: 0.748, y: 0.36)
        let outlines = RectangleFinder.visibleOutlines([besideAim, partiallyCropped, target], display: display, aim: aim)
        XCTAssertEqual(outlines.count, 1)
        let corners = try XCTUnwrap(outlines.first)
        let expected = [CGPoint(x: 0.25, y: 0.2), CGPoint(x: 0.55, y: 0.2),
                        CGPoint(x: 0.55, y: 0.45), CGPoint(x: 0.25, y: 0.45)]
        XCTAssertEqual(corners.count, expected.count)
        for (corner, point) in zip(corners, expected) {
            XCTAssertEqual(corner.x, point.x, accuracy: 0.000001)
            XCTAssertEqual(corner.y, point.y, accuracy: 0.000001)
        }
        XCTAssertTrue(RectangleFinder.visibleOutlines([target], display: display,
                                                      aim: CGPoint(x: 0.4, y: 0.325)).isEmpty)
        let door = observation(x: 0.31...0.53, y: 0.35...0.68)
        let cabinet = observation(x: 0.1...0.9, y: 0.2...0.75)
        let aimWithinBoth = CGPoint(x: 0.4, y: 0.5)
        let selected = RectangleFinder.visibleOutlines([door, cabinet], display: .identity,
                                                      aim: aimWithinBoth, largestFirst: true)
        XCTAssertEqual(selected.count, 2)
        let outerTopLeft = try XCTUnwrap(selected.first?.first)
        XCTAssertEqual(outerTopLeft.x, 0.1, accuracy: 0.000001)
        XCTAssertEqual(outerTopLeft.y, 0.2, accuracy: 0.000001)
    }

    func testCastsFourCornersBeyondTheFirstAnchorOnHorizontalAndVerticalSurfaces() throws {
        for normal in [Point(0, 1, 0), Point(0, 0, 1)] {
            let anchor = Point(0.1, 0.2, -0.3)
            let plane = try XCTUnwrap(SurveyReferencePlane(point: anchor, normal: normal * 2))
            let camera = anchor + normal * 1.5
            let width = Point(2, 0, 0)
            let height = Point(0, normal.z, normal.y)
            let corners = [anchor, anchor + width, anchor + width + height, anchor + height]
            let points = try corners.map { try XCTUnwrap(plane.intersection(origin: camera, direction: ($0 - camera) * 2)) }
            let survey = try XCTUnwrap(SurveyGeometry(points: points))
            XCTAssertEqual(try XCTUnwrap(survey.area), 2, accuracy: 0.00001)
            for (value, expected) in zip(survey.edges, [2.0, 1, 2, 1]) {
                XCTAssertEqual(value, expected, accuracy: 0.00001)
            }
            XCTAssertNil(SurveyGeometry(points: [points[0], points[2], points[1], points[3]]))
        }
    }

    func testProjectsSmallAnchorRefinementsButRejectsDifferentSurfaces() throws {
        let plane = try XCTUnwrap(SurveyReferencePlane(point: .zero, normal: Point(0, 1, 0)))
        XCTAssertEqual(plane.project(Point(1, 0.03, 2), normal: Point(0, -1, 0)), Point(1, 0, 2))
        XCTAssertNil(plane.project(Point(1, 0.20, 2), normal: Point(0, 1, 0)))
        XCTAssertNil(plane.project(Point(1, 0, 2), normal: Point(1, 0, 0)))
        XCTAssertNil(plane.project(Point(.nan, 0, 0), normal: Point(0, 1, 0)))
    }

    func testRejectsGrazingBackwardAndDistantIntersections() throws {
        let normal = Point(0, 1, 0)
        let plane = try XCTUnwrap(SurveyReferencePlane(point: .zero, normal: normal))
        XCTAssertNil(SurveyReferencePlane(point: .zero, normal: .zero))
        XCTAssertNil(SurveyReferencePlane(point: Point(0, .infinity, 0), normal: normal))
        XCTAssertNil(plane.intersection(origin: normal, direction: Point(1, -0.01, 0)))
        XCTAssertNil(plane.intersection(origin: normal, direction: normal))
        XCTAssertNil(plane.intersection(origin: normal * 9, direction: -normal))
        XCTAssertNil(plane.intersection(origin: Point(9, 1, 0), direction: -normal))
        XCTAssertNil(plane.intersection(origin: normal, direction: .zero))
        XCTAssertNil(plane.intersection(origin: normal, direction: Point(.nan, -1, 0)))
    }
}

final class MeasurementTests: XCTestCase {
    func testLegacyExperimentAddressOpensWorkspaceChooser() throws {
        let app = XCUIApplication()
        app.launchArguments = ["-lastConnectedWorkspaceURL", "", "-workspaceURL", "http://demo.local:4187/workspace/"]
        app.launch()
        let chooser = app.alerts["Open Wendy workspace"]
        XCTAssertTrue(chooser.waitForExistence(timeout: 8))
        XCTAssertTrue(chooser.textFields.firstMatch.exists)
        XCTAssertTrue(chooser.buttons["Open"].exists)
    }
}

#if targetEnvironment(simulator)
import Network
import WebKit

extension MeasurementTests {
    private func servePage(_ page: String) throws -> NWListener {
        let params = NWParameters.tcp
        params.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: .any)
        let server = try NWListener(using: params)
        let ready = expectation(description: "Local workspace running")
        server.stateUpdateHandler = { if case .ready = $0 { ready.fulfill() } }
        server.newConnectionHandler = { connection in
            connection.start(queue: .global())
            connection.receive(minimumIncompleteLength: 1, maximumLength: 4096) { _,_,_,_ in
                let response = "HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: \(page.utf8.count)\r\nConnection: close\r\n\r\n" + page
                connection.send(content: Data(response.utf8), completion: .contentProcessed { _ in connection.cancel() })
            }
        }
        server.start(queue: .global())
        wait(for: [ready], timeout: 8)
        return server
    }

    func testWorkspaceLinkAndNativeCaptureReply() throws {
        let page = """
        <!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
        <button data-wendy-survey data-mode="surface" data-photos="paired" data-keep-space="true"
          data-workspace-key="0123456789abcdef0123456789abcdef" data-case-id="case-1" data-unit="m">Capture surface</button>
        <p id="status"></p><p id="case"></p><p id="host"></p><p id="workspace"></p>
        <script>
          const status = document.getElementById('status');
          document.getElementById('host').textContent = navigator.userAgent.includes('WendyMeasure/1') ? 'Wendy phone host' : 'Browser';
          const route = new URLSearchParams(location.hash.slice(1));
          document.getElementById('case').textContent = route.get('case') || 'Workspace home';
          document.getElementById('workspace').textContent = route.get('w');
          document.addEventListener('wendy-survey-result', event => {
            try { status.textContent = JSON.parse(event.detail || event.target.getAttribute('data-wendy-survey-result')).error; }
            catch (e) { status.textContent = String(e); }
          });
        </script>
        """
        let server = try servePage(page)
        defer { server.cancel() }
        let port = try XCTUnwrap(server.port)
        let app = XCUIApplication()
        var link = URLComponents(string: "wendymeasure://open")!
        link.queryItems = [.init(name: "url", value: "http://127.0.0.1:\(port)/workspace/#w=0123456789abcdef0123456789abcdef")]
        app.open(try XCTUnwrap(link.url))
        let capture = app.webViews.buttons["Capture surface"]
        XCTAssertTrue(capture.waitForExistence(timeout: 12), app.debugDescription)
        XCTAssertTrue(app.webViews.staticTexts["Wendy phone host"].exists)
        capture.tap()
        XCTAssertTrue(app.webViews.staticTexts["AR measurement requires a compatible physical iPhone."].waitForExistence(timeout: 8), app.debugDescription)
        link.queryItems = [.init(name: "url", value: "http://127.0.0.1:\(port)/workspace/#w=0123456789abcdef0123456789abcdef&case=Second-work-order")]
        app.open(try XCTUnwrap(link.url))
        XCTAssertTrue(app.webViews.staticTexts["Second-work-order"].waitForExistence(timeout: 8), app.debugDescription)
        app.terminate()
        app.launch()
        XCTAssertTrue(app.webViews.staticTexts["Workspace home"].waitForExistence(timeout: 8), app.debugDescription)
        XCTAssertTrue(app.webViews.staticTexts["0123456789abcdef0123456789abcdef"].exists)
    }
}

#if DEBUG
private final class AppCheckProbe: NSObject, WKScriptMessageHandlerWithReply {
    var observed: ((WKScriptMessage) -> Void)?

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        observed?(message)
        replyHandler(nil, nil)
    }
}

extension MeasurementTests {
    @MainActor
    func testAppCheckWorkspaceAndFrameScope() throws {
        let page = """
        <!doctype html><body><script>
          webkit.messageHandlers.wendyAppCheck.postMessage(window.WENDY_DEBUG_FIREBASE_APP_ID || 'absent');
          if (window === window.top && location.hash === '#include-frame') {
            const frame = document.createElement('iframe'); frame.src = '/workspace/'; document.body.append(frame);
          }
        </script>
        """
        let trusted = try servePage(page)
        let other = try servePage(page)
        defer { trusted.cancel(); other.cancel() }
        let origin = "http://127.0.0.1:\(try XCTUnwrap(trusted.port))"
        let otherOrigin = "http://127.0.0.1:\(try XCTUnwrap(other.port))"
        let appId = "1:1:web:abcd"
        let fixture = [
            "origin": origin + "/", "appId": appId, "projectNumber": "1",
            "apiKey": "fixture-only", "debugToken": UUID().uuidString
        ]
        func decode(_ fields: [String: String]) throws -> DebugAppCheck {
            try JSONDecoder().decode(DebugAppCheck.self, from: JSONEncoder().encode(fields))
        }
        let config = try decode(fixture)
        XCTAssertTrue(config.isValid)
        for invalid in [origin + "/workspace", origin + "?x", origin + "#y", "http://u@host.local"] {
            var fields = fixture
            fields["origin"] = invalid
            XCTAssertFalse(try decode(fields).isValid)
        }
        var mixedCase = fixture
        mixedCase["origin"] = "http://My-Mac.local:8790/"
        XCTAssertTrue(try decode(mixedCase).allows(URL(string: "http://my-mac.local:8790/workspace/")))
        let webConfig = WKWebViewConfiguration()
        let probe = AppCheckProbe()
        config.install(on: webConfig.userContentController, handler: probe)
        let script = try XCTUnwrap(webConfig.userContentController.userScripts.first)
        XCTAssertFalse(script.source.contains(try XCTUnwrap(fixture["debugToken"])))
        let web = WKWebView(frame: .zero, configuration: webConfig)
        for (address, paired) in [(origin + "/workspace/#include-frame", true), (origin + "/other", false),
                                  (otherOrigin + "/workspace/", false)] {
            let received = expectation(description: "Frame eligibility")
            received.expectedFulfillmentCount = paired ? 2 : 1
            probe.observed = { message in
                let eligible = paired && message.frameInfo.isMainFrame
                XCTAssertEqual(message.body as? String, eligible ? appId : "absent")
                XCTAssertEqual(config.allows(message.frameInfo), eligible)
                received.fulfill()
            }
            web.load(URLRequest(url: try XCTUnwrap(URL(string: address))))
            wait(for: [received], timeout: 12)
        }
    }
}
#endif
#endif
