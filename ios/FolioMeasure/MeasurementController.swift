import ARKit
import CoreImage
import CryptoKit
import SceneKit
import UIKit

final class MeasurementController: UIViewController, ARSessionDelegate {
    enum MeasurementMode { case length, surface }
    enum PhotoMode { case none, original, paired }
    var measurementMode = MeasurementMode.length
    var photoMode = PhotoMode.none
    var surfaceOrientation = SurveySurfaceOrientation.auto
    var spaceKey: String?
    var instructions = ""
    var unit = "m"
    var onCapture: (([String: Any]?) -> Void)?

    private let scene = ARSCNView()
    private let hint = UILabel()
    private let aim = UIImageView(image: UIImage(systemName: "scope"))
    private let aimStatus = UILabel()
    private let surfacePicker = UISegmentedControl(items: ["Auto", "Vertical"])
    private var selectedSurface = SurveySurfaceOrientation.auto
    private let accept = UIButton(type: .system)
    private let reset = UIButton(type: .system)
    private let undo = UIButton(type: .system)
    private let findCorners = UIButton(type: .system)
    private let cancel = UIButton(type: .system)
    private var points = [SIMD3<Float>]()
    private var referencePlane: SurveyReferencePlane?
    private var markers = [SCNNode]()
    private var geometry: SurveyGeometry?
    private var failed = false
    private var restoring = false
    private var saving = false
    private var finderRequest: UUID?
    private var reviewingCorners = false
    private var lastAimUpdate: TimeInterval = 0
    private var pointCount: Int { measurementMode == .length ? 2 : 4 }
    private var awaitingRelocalization: Bool {
        if case .limited(.relocalizing)? = scene.session.currentFrame?.camera.trackingState { return true }
        return restoring
    }
    private var initialHint: String {
        if selectedSurface == .vertical {
            return referencePlane == nil ? "Face the cabinet. Aim at the flat middle of its front and lock the plane." :
                "Add the four outside corners of the whole front in order. You can walk between them."
        }
        return measurementMode == .length ? "Aim at the first endpoint, or tap it on screen." :
            "Aim inside a rectangle to find its corners, or add them in order around an edge."
    }
    private var aimPoint: CGPoint { scene.convert(aim.center, from: view) }
    private var mapURL: URL? {
        guard let spaceKey, !spaceKey.isEmpty,
              let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first else { return nil }
        let digest = SHA256.hash(data: Data(spaceKey.utf8)).map { String(format: "%02x", $0) }.joined()
        return base.appendingPathComponent("SurveySpaces", isDirectory: true).appendingPathComponent(digest + ".armap")
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        selectedSurface = measurementMode == .surface ? surfaceOrientation : .auto
        surfacePicker.selectedSegmentIndex = selectedSurface == .vertical ? 1 : 0
        surfacePicker.accessibilityLabel = "Surface orientation"
        surfacePicker.selectedSegmentTintColor = .white
        surfacePicker.setTitleTextAttributes([.foregroundColor: UIColor.white], for: .normal)
        surfacePicker.setTitleTextAttributes([.foregroundColor: UIColor.black], for: .selected)
        surfacePicker.addTarget(self, action: #selector(changeSurface), for: .valueChanged)
        scene.frame = view.bounds
        scene.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        scene.scene = SCNScene()
        scene.debugOptions = [.showFeaturePoints]
        scene.session.delegate = self
        scene.session.delegateQueue = .main
        scene.addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(tapped(_:))))
        view.addSubview(scene)

        aim.contentMode = .scaleAspectFit
        aim.tintColor = .white
        aim.layer.shadowOpacity = 0.95
        aim.layer.shadowRadius = 2
        aim.layer.shadowOffset = .zero
        aim.translatesAutoresizingMaskIntoConstraints = false
        aim.isUserInteractionEnabled = false
        view.addSubview(aim)
        aimStatus.font = .preferredFont(forTextStyle: .subheadline)
        aimStatus.textColor = .systemYellow
        aimStatus.numberOfLines = 0
        hint.numberOfLines = 0
        hint.textColor = .white
        hint.font = .preferredFont(forTextStyle: .headline)
        hint.accessibilityTraits = .updatesFrequently
        cancel.setTitle("Cancel", for: .normal)
        cancel.addTarget(self, action: #selector(cancelled), for: .touchUpInside)
        reset.setTitle("Start over", for: .normal)
        reset.addTarget(self, action: #selector(restart), for: .touchUpInside)
        undo.setTitle("Undo", for: .normal)
        undo.addTarget(self, action: #selector(undoPoint), for: .touchUpInside)
        findCorners.setTitle("Find four corners", for: .normal)
        findCorners.addTarget(self, action: #selector(findRectangle), for: .touchUpInside)
        var primary = UIButton.Configuration.filled()
        primary.baseBackgroundColor = .systemYellow
        primary.baseForegroundColor = .black
        primary.cornerStyle = .medium
        accept.configuration = primary
        accept.addTarget(self, action: #selector(accepted), for: .touchUpInside)
        for button in [cancel,reset,undo,findCorners] { button.tintColor = .white }
        let controls = UIStackView(arrangedSubviews: [cancel,undo,reset])
        controls.distribution = .fillEqually
        let panel = UIStackView()
        if !instructions.isEmpty {
            let task = UILabel()
            task.text = instructions
            task.numberOfLines = 2
            task.font = .preferredFont(forTextStyle: .subheadline)
            task.textColor = .white
            panel.addArrangedSubview(task)
        }
        panel.addArrangedSubview(surfacePicker)
        panel.addArrangedSubview(aimStatus)
        panel.addArrangedSubview(hint)
        let actions = UIStackView(arrangedSubviews: [accept,findCorners])
        actions.axis = .horizontal
        actions.distribution = .fillEqually
        actions.spacing = 8
        panel.addArrangedSubview(actions)
        panel.addArrangedSubview(controls)
        panel.axis = .vertical
        panel.spacing = 8
        panel.isLayoutMarginsRelativeArrangement = true
        panel.directionalLayoutMargins = .init(top: 12, leading: 16, bottom: 8, trailing: 16)
        panel.backgroundColor = UIColor.black.withAlphaComponent(0.82)
        panel.layer.cornerRadius = 12
        panel.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(panel)
        // Keep the target steady as guidance text changes. In landscape, lift it clear of the controls.
        let centerAim = aim.centerYAnchor.constraint(equalTo: view.safeAreaLayoutGuide.centerYAnchor)
        centerAim.priority = .defaultLow
        NSLayoutConstraint.activate([
            aim.centerXAnchor.constraint(equalTo: view.centerXAnchor), centerAim,
            aim.bottomAnchor.constraint(lessThanOrEqualTo: panel.topAnchor, constant: -12),
            aim.widthAnchor.constraint(equalToConstant: 38), aim.heightAnchor.constraint(equalTo: aim.widthAnchor),
            accept.heightAnchor.constraint(greaterThanOrEqualToConstant: 48),
            panel.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: 12),
            panel.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -12),
            panel.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor, constant: -12)
        ])
        startSession(restore: true)
    }

    private func startSession(restore: Bool) {
        let config = ARWorldTrackingConfiguration()
        config.planeDetection = [.horizontal,.vertical]
        if restore, let url = mapURL, let data = try? Data(contentsOf: url),
           let map = try? NSKeyedUnarchiver.unarchivedObject(ofClass: ARWorldMap.self, from: data) {
            config.initialWorldMap = map
        }
        restoring = config.initialWorldMap != nil
        lastAimUpdate = 0
        updateControls()
        showAimStatus("Move slowly across the surface to start tracking.", ready: false)
        hint.text = restoring ? "Point at the saved space to relocalize, or tap Start over to scan a new space." : initialHint
        scene.session.run(config, options: [.resetTracking,.removeExistingAnchors])
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        finderRequest = nil
        scene.session.pause()
    }

    func session(_ session: ARSession, cameraDidChangeTrackingState camera: ARCamera) {
        if restoring, case .normal = camera.trackingState {
            restoring = false
            hint.text = "Space restored. " + initialHint
        }
        updateControls()
    }

    private struct Placement {
        let point: SIMD3<Float>
        let plane: SurveyReferencePlane
        let status: String
    }

    @objc private func changeSurface() {
        guard measurementMode == .surface, surfaceOrientation == .auto, points.isEmpty else { return }
        selectedSurface = surfacePicker.selectedSegmentIndex == 1 ? .vertical : .auto
        finderRequest = nil
        referencePlane = nil
        lastAimUpdate = 0
        if awaitingRelocalization {
            startSession(restore: false)
        } else {
            hint.text = initialHint
            showAimStatus(scanHint, ready: false)
            updateControls()
        }
    }

    private func placement(at location: CGPoint) -> Placement? {
        guard let ray = scene.raycastQuery(from: location, allowing: .existingPlaneGeometry, alignment: selectedSurface.alignment) else { return nil }
        let hit = scene.session.raycast(ray).first
        let observed = hit.flatMap(selectedSurface.reference)
        var nearest = observed
        if selectedSurface == .vertical {
            // A vertical-only ray can reach a wall behind a horizontal foreground surface.
            func unrestricted(_ target: ARRaycastQuery.Target) -> SurveyReferencePlane? {
                scene.raycastQuery(from: location, allowing: target, alignment: .any)
                    .flatMap { scene.session.raycast($0).first }.flatMap(SurveySurfaceOrientation.auto.reference)
            }
            nearest = unrestricted(.existingPlaneGeometry)
            if referencePlane == nil, let estimate = unrestricted(.estimatedPlane),
               nearest.map({ simd_distance(ray.origin, estimate.point) < simd_distance(ray.origin, $0.point) }) ?? true {
                nearest = estimate
            }
        }
        func occluded(_ point: SIMD3<Float>) -> Bool {
            guard let nearest else { return false }
            return simd_distance(ray.origin, nearest.point) + 0.06 < simd_distance(ray.origin, point)
        }
        if let referencePlane {
            guard let intersection = referencePlane.intersection(origin: ray.origin, direction: ray.direction),
                  !occluded(intersection) else { return nil }
            if let observed, let point = referencePlane.project(observed.point, normal: observed.normal) {
                return Placement(point: point, plane: referencePlane, status: selectedSurface == .vertical ? "On the locked front" : "On the measured surface")
            }
            return Placement(point: intersection, plane: referencePlane, status: selectedSurface == .vertical ? "Aiming along the locked front" : "Aiming along the measured plane")
        }
        // Estimated planes can come from ARKit feature data before a bounded anchor exists.
        var plane = observed
        if observed == nil || selectedSurface == .vertical {
            let estimate = scene.raycastQuery(from: location, allowing: .estimatedPlane, alignment: selectedSurface.alignment)
                .flatMap { scene.session.raycast($0).first }.flatMap(selectedSurface.reference)
            if let estimate, observed.map({ simd_distance(ray.origin, estimate.point) + 0.06 < simd_distance(ray.origin, $0.point) }) ?? true {
                // The cabinet face may be closer than the already-mapped wall behind it.
                plane = estimate
            }
        }
        guard let plane, !occluded(plane.point),
              plane.intersection(origin: ray.origin, direction: ray.direction) != nil else { return nil }
        if selectedSurface == .vertical, let nearest, !SurveyReferencePlane.isVertical(normal: nearest.normal),
           simd_distance(nearest.point, plane.point) < 0.06 { return nil }
        let status = selectedSurface == .vertical ? "Vertical front found" : observed == nil ? "Estimated surface found" : "Surface found"
        return Placement(point: plane.point, plane: plane, status: status)
    }

    private func trackingHint(_ state: ARCamera.TrackingState?) -> String? {
        if restoring { return "Look around the saved space, or choose Start over." }
        switch state {
        case .normal: return nil
        case .limited(.excessiveMotion): return "Move the phone more slowly."
        case .limited(.insufficientFeatures): return "Move sideways and include a textured edge in the view."
        case .limited(.relocalizing): return "Point at the area you scanned earlier."
        default: return "Move slowly across the surface to start tracking."
        }
    }

    private var scanHint: String {
        if selectedSurface == .vertical {
            return referencePlane == nil ? "Face the vertical front and move slowly sideways." :
                "Keep the cabinet front in view and face it more directly."
        }
        return points.isEmpty ? "Move slowly across the surface, then aim at it from an angle." :
            "Keep the original surface in view. Try a more head-on angle."
    }

    private func showAimStatus(_ text: String, ready: Bool) {
        if aimStatus.text != text { aimStatus.text = text }
        let color: UIColor = ready ? .systemMint : .systemYellow
        aimStatus.textColor = color
        aim.tintColor = color
    }

    func session(_ session: ARSession, didUpdate frame: ARFrame) {
        guard !failed, !saving, geometry == nil, frame.timestamp - lastAimUpdate >= 0.15,
              view.window != nil, scene.bounds.contains(aimPoint) else { return }
        lastAimUpdate = frame.timestamp
        if let text = trackingHint(frame.camera.trackingState) { showAimStatus(text, ready: false) }
        else if let candidate = placement(at: aimPoint) { showAimStatus(candidate.status, ready: true) }
        else { showAimStatus(scanHint, ready: false) }
    }

    @objc private func tapped(_ gesture: UITapGestureRecognizer) {
        addPoint(at: gesture.location(in: scene))
    }

    private func lockFrontPlane() {
        if let message = trackingHint(scene.session.currentFrame?.camera.trackingState) {
            showAimStatus(message, ready: false)
            return
        }
        guard let measured = placement(at: aimPoint) else {
            hint.text = "Sweep sideways across the flat door face until the reticle finds the vertical front."
            return
        }
        referencePlane = measured.plane
        refreshMeasurement()
        showAimStatus("Front plane locked", ready: true)
        UIImpactFeedbackGenerator(style: .light).impactOccurred()
    }

    private func addPoint(at location: CGPoint) {
        guard geometry == nil, !failed, !saving else { return }
        guard selectedSurface != .vertical || referencePlane != nil else {
            hint.text = "Aim at the flat middle of the front and press Lock front plane first."
            return
        }
        if let text = trackingHint(scene.session.currentFrame?.camera.trackingState) {
            showAimStatus(text, ready: false)
            return
        }
        guard let candidate = placement(at: location) else {
            hint.text = points.isEmpty ? "Aim at the first point with a textured edge in view, then try again." :
                "Aim back at the surface of your first point, then add the next point."
            return
        }
        guard points.allSatisfy({ simd_distance($0, candidate.point) >= 0.01 }) else {
            hint.text = "Choose a point at least 1 cm from each previous point."
            return
        }
        let next = points + [candidate.point]
        if next.count == pointCount {
            guard let result = SurveyGeometry(points: next), selectedSurface != .vertical || result.frontDimensions != nil else {
                hint.text = "Place corners in order around the edge. Use Undo to move the previous corner."
                return
            }
            geometry = result
        }
        finderRequest = nil
        referencePlane = candidate.plane
        points = next
        UIImpactFeedbackGenerator(style: .light).impactOccurred()
        refreshMeasurement()
    }

    @objc private func findRectangle() {
        guard measurementMode == .surface, points.isEmpty, !failed, !saving, finderRequest == nil,
              selectedSurface != .vertical || referencePlane != nil else { return }
        guard let frame = scene.session.currentFrame, trackingHint(frame.camera.trackingState) == nil else {
            hint.text = trackingHint(scene.session.currentFrame?.camera.trackingState)
            return
        }
        let request = UUID()
        finderRequest = request
        updateControls()
        hint.text = "Looking for a rectangle around the reticle…"
        let orientation = view.window?.windowScene?.interfaceOrientation ?? .portrait
        RectangleFinder.find(in: frame, session: scene.session, orientation: orientation,
                             viewport: scene.bounds.size, aim: aimPoint, surface: selectedSurface,
                             lockedPlane: referencePlane) { [weak self] result in
            guard let self, self.finderRequest == request else { return }
            self.finderRequest = nil
            self.updateControls()
            switch result {
            case .success(let candidate):
                guard candidate.points.count == 4, let measured = SurveyGeometry(points: candidate.points),
                      self.selectedSurface != .vertical || measured.frontDimensions != nil,
                      let plane = SurveyReferencePlane(point: candidate.planePoint, normal: candidate.normal) else {
                    self.hint.text = "Aim inside a rectangle with all four corners visible, or add corners manually."
                    return
                }
                self.points = candidate.points
                self.referencePlane = plane
                self.geometry = measured
                self.reviewingCorners = true
                self.refreshMeasurement()
            case .failure(let error): self.hint.text = error.localizedDescription
            }
        }
    }

    private func updateControls() {
        let complete = geometry != nil
        let label = measurementMode == .surface ? "Add corner" : "Add point"
        let needsFront = selectedSurface == .vertical && referencePlane == nil
        var config = accept.configuration
        config?.title = reviewingCorners ? "Use these corners" :
            complete ? (photoMode == .none ? "Use result" : "Take photo") : needsFront ? "Lock front plane" : "\(label) \(points.count + 1)"
        accept.configuration = config
        accept.isEnabled = !failed && !saving && !restoring
        reset.isEnabled = !saving && (awaitingRelocalization || failed || referencePlane != nil || finderRequest != nil)
        undo.isEnabled = !failed && !saving && !points.isEmpty
        surfacePicker.isHidden = measurementMode != .surface || !points.isEmpty
        surfacePicker.setEnabled(surfaceOrientation == .auto, forSegmentAt: 0)
        surfacePicker.isEnabled = !saving && !failed
        findCorners.isHidden = measurementMode != .surface || needsFront || !points.isEmpty
        findCorners.isEnabled = !failed && !saving && !restoring && finderRequest == nil
        cancel.isEnabled = !saving
        aim.isHidden = complete || failed
        aimStatus.isHidden = complete || failed
    }

    private func refreshMeasurement() {
        for node in markers { node.removeFromParentNode() }
        markers.removeAll()
        for (index,point) in points.enumerated() {
            if index > 0 { markLine(points[index - 1], point) }
            let dot = SCNNode(geometry: SCNSphere(radius: markerRadius(at: point)))
            dot.simdPosition = point
            mark(dot)
        }
        if let geometry {
            if measurementMode == .surface { markLine(points[3], points[0]) }
            let factor = ["ft":3.280839895, "cm":100.0][unit] ?? 1.0
            let first = String(format:"%.2f %@",geometry.edges[0] * factor,unit)
            var summary = geometry.area.map { String(format:"Edge 1: %@   Area: %.2f %@².",first,$0 * factor * factor,unit) } ?? "Length: " + first + "."
            if selectedSurface == .vertical, let size = geometry.frontDimensions, let area = geometry.area {
                summary = String(format: "Width %.2f %@ · Height %.2f %@ · Area %.2f %@².",
                                 size.widthMeters * factor, unit, size.heightMeters * factor, unit, area * factor * factor, unit)
            }
            let review = selectedSurface == .vertical ?
                "Does the outline cover the whole front? If it follows one door, start over and add the outside corners." :
                "Check that the outline follows the surface. Use Undo or Start over to adjust it."
            hint.text = reviewingCorners ? review : summary + (photoMode == .none ? "" : " Aim at the surface and take the photo.")
        } else if points.isEmpty {
            hint.text = initialHint
        } else {
            hint.text = selectedSurface == .vertical ? "Move to outside corner \(points.count + 1) of 4 on the same front." :
                measurementMode == .surface ? "Aim at corner \(points.count + 1) of 4, or tap it on screen." :
                "Aim at the second endpoint, or tap it on screen."
        }
        updateControls()
    }

    @objc private func undoPoint() {
        guard !saving, !points.isEmpty, !failed else { return }
        points.removeLast()
        geometry = nil
        reviewingCorners = false
        if points.isEmpty && selectedSurface != .vertical { referencePlane = nil }
        refreshMeasurement()
    }

    private func markLine(_ a: SIMD3<Float>, _ b: SIMD3<Float>) {
        let midpoint = (a + b) / 2
        let line = SCNCylinder(radius: markerRadius(at: midpoint) / 3, height: CGFloat(simd_distance(a, b)))
        line.radialSegmentCount = 6
        let node = SCNNode(geometry: line)
        node.simdPosition = midpoint
        node.simdOrientation = simd_quatf(from: SIMD3(0, 1, 0), to: simd_normalize(b - a))
        mark(node)
    }

    private func markerRadius(at point: SIMD3<Float>) -> CGFloat {
        guard let camera = scene.pointOfView else { return 0.006 }
        return CGFloat(max(0.0025, min(0.03, simd_distance(camera.simdWorldPosition, point) * 0.006)))
    }

    private func mark(_ node: SCNNode) {
        let material = SCNMaterial()
        material.lightingModel = .constant
        material.diffuse.contents = UIColor.systemYellow
        node.geometry?.materials = [material]
        scene.scene.rootNode.addChildNode(node)
        markers.append(node)
    }

    @objc private func restart() {
        guard !saving else { return }
        finderRequest = nil
        reviewingCorners = false
        points.removeAll()
        referencePlane = nil
        geometry = nil
        refreshMeasurement()
        if failed || awaitingRelocalization {failed = false; startSession(restore: false)}
    }
    @objc private func cancelled() { finish(nil) }

    @objc private func accepted() {
        guard !saving, !failed else { return }
        if selectedSurface == .vertical && referencePlane == nil { lockFrontPlane(); return }
        if geometry == nil { addPoint(at: aimPoint); return }
        if reviewingCorners {
            reviewingCorners = false
            refreshMeasurement()
            return
        }
        guard let geometry, let frame = scene.session.currentFrame,
              case .normal = frame.camera.trackingState else {
            hint.text = "Move slowly until tracking is stable, then try again."
            return
        }
        var result: [String: Any] = [
            "meters": geometry.edges[0], "edgeMeters":geometry.edges,
            "points":points.map { ["x":Double($0.x),"y":Double($0.y),"z":Double($0.z)] },
            "spaceSaved":false
        ]
        if let area = geometry.area { result["areaSquareMeters"] = area }
        if selectedSurface == .vertical {
            guard let size = geometry.frontDimensions else { return }
            result["surfaceOrientation"] = selectedSurface.rawValue
            result["widthMeters"] = size.widthMeters
            result["heightMeters"] = size.heightMeters
        }
        if photoMode != .none {
            guard let photos = capturePhotos(frame) else {
                hint.text = "Aim at part of the measured surface, then try the photo again."
                return
            }
            result["originalPhoto"] = photos.original
            result["annotatedPhoto"] = photos.annotated
        }
        guard let url = mapURL, frame.worldMappingStatus == .mapped || frame.worldMappingStatus == .extending else {
            finish(result)
            return
        }
        saving = true
        updateControls()
        hint.text = "Saving the measured space on this iPhone…"
        let corners = points
        scene.session.getCurrentWorldMap { [weak self] map, _ in
            guard self != nil else { return }
            var saved = false
            if let map {
                map.anchors.removeAll { $0.name?.hasPrefix("wendy-corner-") == true }
                for (i,p) in corners.enumerated() {
                    var transform = matrix_identity_float4x4
                    transform.columns.3 = SIMD4(p,1)
                    map.anchors.append(ARAnchor(name:"wendy-corner-\(i + 1)",transform:transform))
                }
                do {
                    let data = try NSKeyedArchiver.archivedData(withRootObject:map, requiringSecureCoding:true)
                    try FileManager.default.createDirectory(at:url.deletingLastPathComponent(),withIntermediateDirectories:true)
                    try data.write(to:url, options:[.atomic,.completeFileProtection])
                    saved = true
                } catch { saved = false }
            }
            DispatchQueue.main.async {
                var completed = result
                completed["spaceSaved"] = saved
                self?.finish(completed)
            }
        }
    }

    private func finish(_ result: [String: Any]?) {
        finderRequest = nil
        let completion = onCapture
        onCapture = nil
        completion?(result)
    }

    private func capturePhotos(_ frame: ARFrame) -> (original: String, annotated: String?)? {
        let orientation = view.window?.windowScene?.interfaceOrientation ?? .portrait
        let raw = CIImage(cvPixelBuffer:frame.capturedImage)
        guard let cg = CIContext().createCGImage(raw,from:raw.extent) else { return nil }
        let ratio = min(1,1100.0 / CGFloat(max(cg.width,cg.height)))
        let size = CGSize(width: round(CGFloat(orientation.isPortrait ? cg.height : cg.width) * ratio),
                          height: round(CGFloat(orientation.isPortrait ? cg.width : cg.height) * ratio))
        let bounds = CGRect(origin:.zero,size:size)
        let cameraFromWorld = simd_inverse(frame.camera.transform)
        guard let geometry, let overlay = SurveyPhotoOverlay(points: points, bounds: bounds, depth: {
            -(cameraFromWorld * SIMD4($0, 1)).z
        }, project: {
            frame.camera.projectPoint($0, orientation: orientation, viewportSize: size)
        }) else { return nil }
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = true
        let renderer = UIGraphicsImageRenderer(size:size,format:format)
        // Both images use a single ARFrame and the same full-sensor viewport.
        let original = renderer.image { ctx in
            ctx.cgContext.scaleBy(x:size.width,y:size.height)
            ctx.cgContext.concatenate(frame.displayTransform(for:orientation,viewportSize:size))
            UIImage(cgImage:cg).draw(in:CGRect(x:0,y:0,width:1,height:1))
        }
        guard let plain = jpegDataURL(original) else { return nil }
        guard photoMode == .paired else { return (plain,nil) }
        let annotated = renderer.image { _ in
            original.draw(in:bounds)
            overlay.draw(in: bounds, measuredOutline: geometry.outline)
        }
        guard let marked = jpegDataURL(annotated) else { return nil }
        return (plain,marked)
    }

    private func jpegDataURL(_ image: UIImage) -> String? {
        for quality in [0.82,0.62,0.42,0.22] {
            if let data = image.jpegData(compressionQuality:quality), data.count <= 350_000 {
                return "data:image/jpeg;base64," + data.base64EncodedString()
            }
        }
        return nil
    }

    func session(_ session: ARSession, didFailWithError error: Error) {
        finderRequest = nil
        failed = true
        updateControls()
        hint.text = error.localizedDescription
    }
    func sessionWasInterrupted(_ session: ARSession) {
        finderRequest = nil
        failed = true
        updateControls()
        hint.text = "Camera interrupted. Start over when the camera is available."
    }
    func sessionInterruptionEnded(_ session: ARSession) { restart() }
}
