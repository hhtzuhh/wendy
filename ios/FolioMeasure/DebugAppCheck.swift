#if DEBUG
import Foundation
import WebKit

// Xcode development installs load an operator-provisioned file from their own container.
struct DebugAppCheck: Decodable {
    let origin: String
    let appId: String
    let projectNumber: String
    let apiKey: String
    private let debugToken: String

    static func load() -> Self? {
        let files = FileManager.default
        guard let support = try? files.url(for: .applicationSupportDirectory, in: .userDomainMask,
                                           appropriateFor: nil, create: true) else { return nil }
        var file = support.appendingPathComponent("WendyAppCheck.json")
        guard files.fileExists(atPath: file.path) else { return nil }
        var properties = URLResourceValues()
        properties.isExcludedFromBackup = true
        try? file.setResourceValues(properties)
        try? files.setAttributes([.protectionKey: FileProtectionType.complete], ofItemAtPath: file.path)
        guard let data = try? Data(contentsOf: file), let config = try? JSONDecoder().decode(Self.self, from: data),
              config.isValid else { return nil }
        return config
    }

    var isValid: Bool {
        guard canonicalOrigin != nil,
              projectNumber.range(of: #"^[0-9]+$"#, options: .regularExpression) != nil,
              appId.range(of: "^1:\(projectNumber):web:[a-fA-F0-9]+$", options: .regularExpression) != nil,
              !apiKey.isEmpty, UUID(uuidString: debugToken) != nil else { return false }
        return true
    }

    private var canonicalOrigin: String? {
        guard let url = URL(string: origin), ["", "/"].contains(url.path),
              url.query == nil, url.fragment == nil else { return nil }
        return Self.webOrigin(url)
    }

    private static func webOrigin(_ url: URL) -> String? {
        guard let scheme = url.scheme?.lowercased(), ["http", "https"].contains(scheme),
              let host = url.host?.lowercased(), url.user == nil, url.password == nil else { return nil }
        let defaultPort = scheme == "https" ? 443 : 80
        let suffix = url.port.flatMap { $0 == defaultPort ? nil : ":\($0)" } ?? ""
        return "\(scheme)://\(host)\(suffix)"
    }

    func allows(_ url: URL?) -> Bool {
        guard let url, let canonicalOrigin, Self.webOrigin(url) == canonicalOrigin else { return false }
        return ["/workspace", "/workspace/"].contains(url.path)
    }

    func allows(_ frame: WKFrameInfo) -> Bool {
        guard frame.isMainFrame, let url = frame.request.url, allows(url) else { return false }
        let sender = frame.securityOrigin
        let defaultPort = url.scheme == "https" ? 443 : 80
        return sender.protocol == url.scheme && sender.host.lowercased() == url.host?.lowercased() &&
            (sender.port > 0 ? sender.port : defaultPort) == (url.port ?? defaultPort)
    }

    func install(on scripts: WKUserContentController, handler: WKScriptMessageHandlerWithReply) {
        guard let canonicalOrigin, let configuration = try? JSONEncoder().encode(["origin": canonicalOrigin, "appId": appId]),
              let json = String(data: configuration, encoding: .utf8) else { return }
        // Only public identifiers enter the page. The native handler separately verifies every request.
        let script = """
            (() => {
              const config = \(json);
              if (window === window.top && location.origin === config.origin &&
                  ['/workspace', '/workspace/'].includes(location.pathname))
                window.WENDY_DEBUG_FIREBASE_APP_ID = config.appId;
            })();
            """
        scripts.addScriptMessageHandler(handler, contentWorld: .page, name: "wendyAppCheck")
        scripts.addUserScript(WKUserScript(source: script, injectionTime: .atDocumentStart, forMainFrameOnly: true))
    }

    private struct Exchange: Decodable {
        let token: String
        let ttl: String
    }

    enum Failure: Error { case rejected }

    func exchange() async throws -> [String: Any] {
        guard isValid, let canonicalOrigin,
              let url = URL(string: "https://firebaseappcheck.googleapis.com/v1/projects/\(projectNumber)/apps/\(appId):exchangeDebugToken") else { throw Failure.rejected }
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.timeoutInterval = 15
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue(apiKey, forHTTPHeaderField: "X-Goog-Api-Key")
        request.setValue(canonicalOrigin + "/", forHTTPHeaderField: "Referer")
        request.httpBody = try JSONEncoder().encode(["debugToken": debugToken])
        let session = URLSession(configuration: .ephemeral, delegate: FixedEndpoint(), delegateQueue: nil)
        defer { session.finishTasksAndInvalidate() }
        let issued = Date()
        let (data, response) = try await session.data(for: request)
        guard (response as? HTTPURLResponse)?.statusCode == 200,
              let payload = try? JSONDecoder().decode(Exchange.self, from: data),
              !payload.token.isEmpty, payload.ttl.last == "s",
              let seconds = Double(payload.ttl.dropLast()), seconds.isFinite, seconds > 0 else { throw Failure.rejected }
        return ["token": payload.token, "expireTimeMillis": issued.addingTimeInterval(seconds).timeIntervalSince1970 * 1000]
    }
}

private final class FixedEndpoint: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}
#endif
