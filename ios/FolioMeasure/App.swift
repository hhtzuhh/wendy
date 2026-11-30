import UIKit
import WebKit
import ARKit
import AVFoundation

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    var window: UIWindow?
    private let workspace = WorkspaceController()

    func application(_ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        let window = UIWindow(frame: UIScreen.main.bounds)
        window.rootViewController = UINavigationController(rootViewController: workspace)
        self.window = window
        if let url = options?[.url] as? URL { _ = openLink(url) }
        window.makeKeyAndVisible()
        return true
    }

    func application(_ app: UIApplication, open url: URL, options: [UIApplication.OpenURLOptionsKey: Any] = [:]) -> Bool {
        openLink(url)
    }

    func applicationDidEnterBackground(_ application: UIApplication) {
        workspace.rememberCurrentWorkspace()
    }

    private func openLink(_ link: URL) -> Bool {
        guard link.scheme?.lowercased() == "wendymeasure" else { return false }
        return workspace.openAddress(link.absoluteString)
    }
}

final class WorkspaceController: UIViewController, WKNavigationDelegate, WKScriptMessageHandlerWithReply {
    private let connectedWorkspaceKey = "lastConnectedWorkspaceURL"
    private var web: WKWebView!
    private var workspaceURL: URL?
    private var loadedWorkspace = false
    private var measuring = false
    #if DEBUG
    private let debugAppCheck = DebugAppCheck.load()
    #endif

    override func viewDidLoad() {
        super.viewDidLoad()
        title = "Wendy · Field tools"
        navigationItem.rightBarButtonItem = UIBarButtonItem(title: "Workspace", style: .plain, target: self, action: #selector(chooseWorkspace))
        let config = WKWebViewConfiguration()
        config.applicationNameForUserAgent = "WendyMeasure/1"
        let world = WKContentWorld.world(name: "WendySurvey")
        let scripts = config.userContentController
        #if DEBUG
        debugAppCheck?.install(on: scripts, handler: self)
        #endif
        scripts.addScriptMessageHandler(self, contentWorld: world, name: "captureSurvey")
        if let url = Bundle.main.url(forResource: "MeasureBridge", withExtension: "js"),
           let source = try? String(contentsOf: url, encoding: .utf8) {
            scripts.addUserScript(WKUserScript(source: source, injectionTime: .atDocumentEnd, forMainFrameOnly: true, in: world))
        }
        web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = self
        view.backgroundColor = .systemBackground
        view.addSubview(web)
        web.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            web.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            web.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            web.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            web.bottomAnchor.constraint(equalTo: view.bottomAnchor)
        ])

        if workspaceURL == nil {
            let defaults = UserDefaults.standard
            if let saved = defaults.string(forKey: connectedWorkspaceKey) {
                workspaceURL = Self.workspaceAddress(saved).flatMap(Self.resumeAddress)
            }
            if workspaceURL == nil, let saved = defaults.string(forKey: "workspaceURL"),
               let url = Self.workspaceAddress(saved), url.port != 4186 && url.port != 4187 {
                // The earlier demo used these ports and saved URLs before connecting.
                workspaceURL = Self.resumeAddress(url)
            }
        }
        if let url = workspaceURL { web.load(URLRequest(url: url)) }
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        if workspaceURL == nil && presentedViewController == nil { chooseWorkspace() }
    }

    private static func workspaceAddress(_ text: String) -> URL? {
        guard let url = URL(string: text.trimmingCharacters(in: .whitespacesAndNewlines)),
              let host = url.host?.lowercased(), url.user == nil, url.password == nil,
              ["/workspace", "/workspace/"].contains(url.path) else { return nil }
        let octets = host.components(separatedBy: ".")
        let bytes = octets.compactMap { UInt8($0) }
        #if !targetEnvironment(simulator)
        if host == "localhost" || host == "[::1]" || host == "::1" ||
            (octets.count == 4 && bytes.count == 4 && bytes[0] == 127) { return nil }
        #endif
        let privateIPv4 = octets.count == 4 && bytes.count == 4 && (bytes[0] == 10 || bytes[0] == 127 ||
            (bytes[0] == 192 && bytes[1] == 168) || (bytes[0] == 172 && (16...31).contains(bytes[1])))
        let local = host.hasSuffix(".local") || host == "localhost" || privateIPv4
        return url.scheme == "https" || (url.scheme == "http" && local) ? url : nil
    }

    private static func resumeAddress(_ url: URL) -> URL? {
        guard var address = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return nil }
        var route = URLComponents()
        route.percentEncodedQuery = address.percentEncodedFragment
        route.queryItems = route.queryItems?.filter { $0.name == "w" }
        address.percentEncodedFragment = route.queryItems?.isEmpty == false ? route.percentEncodedQuery : nil
        return address.url
    }

    @discardableResult
    func openAddress(_ text: String) -> Bool {
        var target = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if let invitation = URLComponents(string: target), invitation.scheme?.lowercased() == "wendymeasure" {
            guard invitation.host?.lowercased() == "open",
                  let address = invitation.queryItems?.first(where: { $0.name == "url" })?.value else { return false }
            target = address
        }
        guard !measuring, let url = Self.workspaceAddress(target) else { return false }
        workspaceURL = url
        loadedWorkspace = false
        if presentedViewController is UIAlertController { dismiss(animated: false) }
        if isViewLoaded {
            if let current = web.url, current.absoluteString.split(separator: "#").first == url.absoluteString.split(separator: "#").first {
                // Launching another tool can change only the fragment. Reopen the workspace
                // so it reads the newly selected case and tool from the handoff.
                web.callAsyncJavaScript("history.replaceState(null, '', address); location.reload()",
                    arguments: ["address": url.absoluteString], in: nil, in: .page) { result in
                    if case .failure = result, self.workspaceURL == url { self.web.load(URLRequest(url: url)) }
                }
            } else {
                web.load(URLRequest(url: url))
            }
        }
        return true
    }

    @objc private func chooseWorkspace() {
        let dialog = UIAlertController(title: "Open Wendy workspace", message: "On your Mac, open My tools and choose Connect iPhone. Scan the QR code with iPhone Camera, or paste your workspace link here.", preferredStyle: .alert)
        dialog.addTextField { field in
            field.keyboardType = .URL
            field.autocapitalizationType = .none
            field.autocorrectionType = .no
            field.placeholder = "http://your-mac.local:8790/workspace/"
            field.text = self.workspaceURL?.absoluteString
            field.clearButtonMode = .whileEditing
        }
        if workspaceURL != nil { dialog.addAction(UIAlertAction(title: "Cancel", style: .cancel)) }
        dialog.addAction(UIAlertAction(title: "Open", style: .default) { [weak self] _ in
            if self?.openAddress(dialog.textFields?.first?.text ?? "") == false {
                self?.showError("Use the HTTPS workspace link or the local Wi-Fi link from your Mac.")
            }
        })
        present(dialog, animated: true)
    }

    private func sameOrigin(_ url: URL?) -> Bool {
        guard let url, let base = workspaceURL else { return false }
        func port(_ u: URL) -> Int { u.port ?? (u.scheme == "https" ? 443 : 80) }
        return url.scheme == base.scheme && url.host?.lowercased() == base.host?.lowercased() && port(url) == port(base)
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if action.targetFrame?.isMainFrame == true && !sameOrigin(action.request.url) {
            decisionHandler(.cancel)
        } else { decisionHandler(.allow) }
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        let failure = error as NSError
        guard !(failure.domain == NSURLErrorDomain && failure.code == NSURLErrorCancelled),
              let url = workspaceURL, var endpoint = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return }
        if let previous = failure.userInfo[NSURLErrorFailingURLErrorKey] as? URL, !sameOrigin(previous) { return }
        endpoint.fragment = nil
        endpoint.query = nil
        showError("\(endpoint.string ?? url.host ?? "Workspace")\n\(error.localizedDescription)\nOn your Mac, open My tools and choose Connect iPhone to scan the current QR code.", retry: url)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        loadedWorkspace = true
        rememberCurrentWorkspace()
    }

    func rememberCurrentWorkspace() {
        if loadedWorkspace, let url = web?.url, sameOrigin(url), Self.workspaceAddress(url.absoluteString) != nil,
           let resume = Self.resumeAddress(url) {
            UserDefaults.standard.set(resume.absoluteString, forKey: connectedWorkspaceKey)
        }
    }

    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse,
                 decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        if response.isForMainFrame, let http = response.response as? HTTPURLResponse,
           !(200..<300).contains(http.statusCode) {
            decisionHandler(.cancel)
            showError("The workspace server returned HTTP \(http.statusCode). On your Mac, open My tools and choose Connect iPhone to find the current workspace link.", retry: workspaceURL)
            return
        }
        decisionHandler(.allow)
    }

    private func showError(_ message: String, retry url: URL? = nil) {
        let dialog = UIAlertController(title: "Workspace unavailable", message: message, preferredStyle: .alert)
        if let url {
            dialog.addAction(UIAlertAction(title: "Retry", style: .default) { [weak self] _ in
                self?.web.load(URLRequest(url: url))
            })
        }
        dialog.addAction(UIAlertAction(title: "Choose workspace", style: .default) { [weak self] _ in self?.chooseWorkspace() })
        present(dialog, animated: true)
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        #if DEBUG
        if message.name == "wendyAppCheck" {
            guard let config = debugAppCheck, message.webView === web, config.allows(message.frameInfo),
                  let url = web.url, sameOrigin(url), config.allows(url),
                  let body = message.body as? [String: String], body["appId"] == config.appId else {
                replyHandler(nil, "App Check is unavailable for this workspace.")
                return
            }
            Task { @MainActor in
                do {
                    let token = try await config.exchange()
                    guard self.web.url == url, self.sameOrigin(url) else {
                        replyHandler(nil, "The workspace changed.")
                        return
                    }
                    replyHandler(token, nil)
                } catch {
                    replyHandler(nil, "Firebase App Check could not verify this development device.")
                }
            }
            return
        }
        #endif
        guard message.name == "captureSurvey", message.frameInfo.isMainFrame, message.webView === web,
              let url = web.url, sameOrigin(url), sameOrigin(message.frameInfo.request.url),
              Self.workspaceAddress(url.absoluteString) != nil,
              let spec = message.body as? [String: Any],
              let mode = spec["mode"] as? String, ["length","surface"].contains(mode),
              let orientation = SurveySurfaceOrientation(rawValue: spec["surfaceOrientation"] as? String ?? "any"),
              let photos = spec["photos"] as? String, ["none","original","paired"].contains(photos),
              let unit = spec["unit"] as? String, ["m","cm","ft"].contains(unit),
              let instructions = spec["instructions"] as? String, instructions.count <= 4096,
              let keepSpace = spec["keepSpace"] as? Bool,
              let key = spec["workspaceKey"] as? String, key.range(of: "^[0-9a-f]{32}$", options: .regularExpression) != nil,
              let caseID = spec["caseId"] as? String, !caseID.isEmpty, caseID.utf8.count <= 256 else {
            replyHandler(nil, "Open this field tool in a Wendy workspace."); return
        }
        guard ARWorldTrackingConfiguration.isSupported else {
            replyHandler(nil, "AR measurement requires a compatible physical iPhone."); return
        }
        guard !measuring, presentedViewController == nil else {
            replyHandler(nil, "A measurement is already open."); return
        }
        measuring = true
        AVCaptureDevice.requestAccess(for: .video) { granted in
            DispatchQueue.main.async {
                guard granted, self.web.url == url, self.presentedViewController == nil else {
                    self.measuring = false
                    replyHandler(nil, granted ? "The workspace changed." : "Allow camera access for Wendy in Settings.")
                    return
                }
                let camera = MeasurementController()
                camera.measurementMode = mode == "length" ? .length : .surface
                camera.surfaceOrientation = mode == "surface" ? orientation : .auto
                camera.photoMode = photos == "paired" ? .paired : photos == "original" ? .original : .none
                camera.unit = unit
                camera.instructions = instructions
                if keepSpace {
                    let port = url.port ?? (url.scheme == "https" ? 443 : 80)
                    camera.spaceKey = [url.scheme ?? "", url.host?.lowercased() ?? "", String(port), key, caseID].joined(separator: "/")
                }
                camera.modalPresentationStyle = .fullScreen
                camera.onCapture = { [weak camera] result in
                    camera?.dismiss(animated: true) {
                        self.measuring = false
                        guard self.web.url == url else { replyHandler(nil, "The workspace changed."); return }
                        if let result { replyHandler(result, nil) } else { replyHandler(NSNull(), nil) }
                    }
                }
                self.present(camera, animated: true)
            }
        }
    }
}
