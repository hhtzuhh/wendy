import ARKit
import Vision

enum SurveySurfaceOrientation: String {
    case auto = "any"
    case vertical

    var alignment: ARRaycastQuery.TargetAlignment { self == .vertical ? .vertical : .any }

    func reference(at hit: ARRaycastResult) -> SurveyReferencePlane? {
        let anchor = hit.anchor as? ARPlaneAnchor
        let t = hit.worldTransform.columns.3
        let n = anchor?.transform.columns.1 ?? hit.worldTransform.columns.1
        let normal = SIMD3(n.x, n.y, n.z)
        if self == .vertical {
            guard anchor == nil || anchor?.alignment == .vertical,
                  SurveyReferencePlane.isVertical(normal: normal) else { return nil }
        }
        return SurveyReferencePlane(point: SIMD3(t.x, t.y, t.z), normal: normal)
    }
}

/// Finds a visible outline in one camera image and measures it on an observed ARKit surface.
enum RectangleFinder {
    struct Candidate {
        let points: [SIMD3<Float>]
        let normal: SIMD3<Float>
        let planePoint: SIMD3<Float>
    }

    enum Failure: LocalizedError {
        case tracking, outline, plane

        var errorDescription: String? {
            switch self {
            case .tracking: return "Move the phone slowly across the surface, then try again."
            case .outline: return "Aim at the middle with all four corners in view, or add the corners yourself."
            case .plane: return "Outline found. Move slightly sideways to track the surface, or add its corners manually."
            }
        }
    }

    static func find(in frame: ARFrame, session: ARSession, orientation: UIInterfaceOrientation,
                     viewport: CGSize, aim: CGPoint, surface: SurveySurfaceOrientation = .auto,
                     lockedPlane: SurveyReferencePlane? = nil, completion: @escaping (Result<Candidate, Failure>) -> Void) {
        guard case .normal = frame.camera.trackingState, viewport.width > 0, viewport.height > 0 else {
            completion(.failure(.tracking))
            return
        }
        let display = frame.displayTransform(for: orientation, viewportSize: viewport)
        let normalizedAim = CGPoint(x: aim.x / viewport.width, y: aim.y / viewport.height)
        DispatchQueue.global(qos: .userInitiated).async {
            let request = VNDetectRectanglesRequest()
            request.maximumObservations = 8
            request.minimumSize = 0.12
            request.minimumAspectRatio = 0.18
            request.quadratureTolerance = 40
            let handler = VNImageRequestHandler(cvPixelBuffer: frame.capturedImage, orientation: .up, options: [:])
            let outlines: [[CGPoint]]
            do {
                try handler.perform([request])
                outlines = visibleOutlines(request.results ?? [], display: display, aim: normalizedAim, largestFirst: surface == .vertical)
            } catch {
                DispatchQueue.main.async { completion(.failure(.outline)) }
                return
            }
            DispatchQueue.main.async {
                guard let outline = outlines.first else { completion(.failure(.outline)); return }
                guard case .normal = session.currentFrame?.camera.trackingState else { completion(.failure(.tracking)); return }
                if let result = measure(outline, frame: frame, session: session, surface: surface, lockedPlane: lockedPlane) {
                    completion(.success(result))
                } else {
                    completion(.failure(.plane))
                }
            }
        }
    }

    // Keep the original image coordinates for ARFrame.raycastQuery. Only ranking and clipping use the viewport.
    static func visibleOutlines(_ observations: [VNRectangleObservation], display: CGAffineTransform,
                                aim: CGPoint, largestFirst: Bool = false) -> [[CGPoint]] {
        let viewport = CGRect(x: 0, y: 0, width: 1, height: 1)
        let candidates = observations.compactMap { observation -> (points: [CGPoint], score: CGFloat)? in
            let image = [observation.topLeft, observation.topRight, observation.bottomRight, observation.bottomLeft]
                .map { CGPoint(x: $0.x, y: 1 - $0.y) }
            let screen = image.map { $0.applying(display) }
            guard screen.allSatisfy({ viewport.contains($0) }) else { return nil }
            let outline = CGMutablePath()
            outline.addLines(between: screen)
            outline.closeSubpath()
            guard outline.contains(aim) else { return nil }
            let bounds = outline.boundingBoxOfPath
            if largestFirst {
                // A full cabinet outline may contain several higher-contrast door rectangles.
                let twiceArea = screen.indices.reduce(CGFloat.zero) { sum, index in
                    let next = screen[(index + 1) % screen.count]
                    return sum + screen[index].x * next.y - next.x * screen[index].y
                }
                return (image, abs(twiceArea))
            }
            let offset = hypot(aim.x - bounds.midX, aim.y - bounds.midY)
            return (image, bounds.width * bounds.height * CGFloat(observation.confidence) / (1 + 3 * offset))
        }
        return candidates.sorted { $0.score > $1.score }.map(\.points)
    }

    private static func measure(_ corners: [CGPoint], frame: ARFrame, session: ARSession,
                                surface: SurveySurfaceOrientation, lockedPlane: SurveyReferencePlane?) -> Candidate? {
        let center = CGPoint(x: corners.map(\.x).reduce(0, +) / 4, y: corners.map(\.y).reduce(0, +) / 4)
        func samples(towardCorners fraction: CGFloat) -> [CGPoint] {
            corners.map { CGPoint(x: center.x + fraction * ($0.x - center.x), y: center.y + fraction * ($0.y - center.y)) }
        }
        let interior = [center] + samples(towardCorners: 0.55)
        let samples = interior + samples(towardCorners: 0.2)
        var support: [UUID: [ARRaycastResult]] = [:]
        for sample in samples {
            let query = frame.raycastQuery(from: sample, allowing: .existingPlaneGeometry, alignment: surface.alignment)
            if let hit = session.raycast(query).first, let id = hit.anchor?.identifier, surface.reference(at: hit) != nil {
                support[id, default: []].append(hit)
            }
        }
        let observed: SurveyReferencePlane
        if let hits = support.values.max(by: { $0.count < $1.count }), hits.count >= 2,
           let first = hits.first, let mapped = surface.reference(at: first) {
            // ARKit can split one flat surface into several anchors. Only reject conflicting geometry.
            for group in support.values where group.count >= 2 {
                guard let sample = group.first.flatMap(surface.reference),
                      mapped.project(sample.point, normal: sample.normal) != nil else { return nil }
            }
            observed = mapped
        } else {
            // Before ARKit maps a polygon, require independent depth estimates around the outline to agree.
            let estimates = interior.compactMap { point -> SurveyReferencePlane? in
                let query = frame.raycastQuery(from: point, allowing: .estimatedPlane, alignment: surface.alignment)
                return session.raycast(query).first.flatMap(surface.reference)
            }
            guard estimates.count >= 3, let first = estimates.first,
                  estimates.allSatisfy({ first.project($0.point, normal: $0.normal) != nil }) else { return nil }
            for hit in support.values.compactMap(\.first) {
                guard let sample = surface.reference(at: hit), first.project(sample.point, normal: sample.normal) != nil else { return nil }
            }
            observed = first
        }
        let plane = lockedPlane ?? observed
        guard plane.project(observed.point, normal: observed.normal) != nil else { return nil }
        if surface == .vertical {
            // A floor or counter can occlude a vertical wall farther down a vertical-only ray.
            for sample in interior {
                let ray = frame.raycastQuery(from: sample, allowing: .existingPlaneGeometry, alignment: .any)
                guard let intended = plane.intersection(origin: ray.origin, direction: ray.direction) else { return nil }
                if let first = session.raycast(ray).first.flatMap(SurveySurfaceOrientation.auto.reference),
                   simd_distance(ray.origin, first.point) + 0.06 < simd_distance(ray.origin, intended) { return nil }
            }
        }
        let points = corners.compactMap { screen -> SIMD3<Float>? in
            let ray = frame.raycastQuery(from: screen, allowing: .existingPlaneGeometry, alignment: surface.alignment)
            return plane.intersection(origin: ray.origin, direction: ray.direction)
        }
        guard points.count == 4, SurveyGeometry(points: points)?.area != nil else { return nil }
        return Candidate(points: points, normal: plane.normal, planePoint: plane.point)
    }

}
