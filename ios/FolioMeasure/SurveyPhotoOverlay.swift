import UIKit
import simd

/// Camera-space clipping keeps corners behind the lens from being mirrored into a photo.
struct SurveyPhotoOverlay {
    let markers: [CGPoint?]
    let edges: [(CGPoint, CGPoint)]
    var isPartial: Bool { markers.contains(where: { $0 == nil }) }

    init?(points: [SIMD3<Float>], bounds: CGRect, depth: (SIMD3<Float>) -> Float,
          project: (SIMD3<Float>) -> CGPoint) {
        guard points.count == 2 || points.count == 4 else { return nil }
        let near: Float = 0.02
        let depths = points.map(depth)
        guard depths.allSatisfy(\.isFinite) else { return nil }
        let projected = points.map(project)
        markers = points.indices.map { depths[$0] >= near && bounds.contains(projected[$0]) ? projected[$0] : nil }
        var segments: [(CGPoint, CGPoint)] = []
        let outline = CGMutablePath()
        var started = false
        let count = points.count == 2 ? 1 : 4
        for i in 0..<count {
            let j = (i + 1) % points.count
            guard depths[i] >= near || depths[j] >= near else { continue }
            var a = projected[i]
            var b = projected[j]
            if (depths[i] >= near) != (depths[j] >= near) {
                let t = (near - depths[i]) / (depths[j] - depths[i])
                let nearPoint = project(points[i] + t * (points[j] - points[i]))
                if depths[i] < near { a = nearPoint } else { b = nearPoint }
            }
            guard a.x.isFinite, a.y.isFinite, b.x.isFinite, b.y.isFinite else { return nil }
            if !started { outline.move(to: a); started = true } else { outline.addLine(to: a) }
            outline.addLine(to: b)
            if let segment = Self.clip(a, b, to: bounds) { segments.append(segment) }
        }
        outline.closeSubpath()
        // A close-up of the middle of a large cabinet can contain no corners or edges.
        let coversFrame = points.count == 4 && outline.contains(CGPoint(x: bounds.midX, y: bounds.midY))
        guard markers.contains(where: { $0 != nil }) || !segments.isEmpty || coversFrame else { return nil }
        edges = segments
    }

    private static func clip(_ a: CGPoint, _ b: CGPoint, to bounds: CGRect) -> (CGPoint, CGPoint)? {
        var low: CGFloat = 0
        var high: CGFloat = 1
        let dx = b.x - a.x, dy = b.y - a.y
        for (step, distance) in [(-dx, a.x - bounds.minX), (dx, bounds.maxX - a.x),
                                 (-dy, a.y - bounds.minY), (dy, bounds.maxY - a.y)] {
            if step == 0 {
                if distance < 0 { return nil }
            } else if step < 0 {
                low = max(low, distance / step)
            } else {
                high = min(high, distance / step)
            }
        }
        guard low <= high else { return nil }
        return (CGPoint(x: a.x + low * dx, y: a.y + low * dy),
                CGPoint(x: a.x + high * dx, y: a.y + high * dy))
    }

    func draw(in bounds: CGRect, measuredOutline: [SIMD2<Double>]) {
        let path = UIBezierPath()
        for (a, b) in edges { path.move(to: a); path.addLine(to: b) }
        path.lineWidth = 5
        UIColor.black.setStroke()
        path.stroke()
        path.lineWidth = 3
        UIColor.systemYellow.setStroke()
        path.stroke()
        for (index, point) in markers.enumerated() {
            if let point { Self.marker(index + 1, at: point, radius: 11) }
        }
        if isPartial { drawInset(in: bounds, outline: measuredOutline) }
    }

    private static func marker(_ number: Int, at point: CGPoint, radius: CGFloat) {
        let dot = UIBezierPath(ovalIn: CGRect(x: point.x - radius, y: point.y - radius,
                                             width: radius * 2, height: radius * 2))
        UIColor.systemYellow.setFill()
        dot.fill()
        let text = String(number) as NSString
        let attrs: [NSAttributedString.Key: Any] = [.font: UIFont.boldSystemFont(ofSize: radius * 1.35),
                                                      .foregroundColor: UIColor.black]
        let extent = text.size(withAttributes: attrs)
        text.draw(at: CGPoint(x: point.x - extent.width / 2, y: point.y - extent.height / 2), withAttributes: attrs)
    }

    private func drawInset(in bounds: CGRect, outline: [SIMD2<Double>]) {
        guard outline.count == markers.count else { return }
        let size = CGSize(width: min(250, bounds.width * 0.43), height: min(158, bounds.height * 0.3))
        let visible = markers.compactMap { $0 }
        let boxes = [bounds.minX + 12, bounds.maxX - size.width - 12].flatMap { x in
            [bounds.maxY - size.height - 12, bounds.minY + 12].map { CGRect(origin: CGPoint(x: x, y: $0), size: size) }
        }
        func coveredMarkers(_ box: CGRect) -> Int { visible.filter(box.insetBy(dx: -12, dy: -12).contains).count }
        guard let box = boxes.min(by: { coveredMarkers($0) < coveredMarkers($1) }) else { return }
        UIColor.black.withAlphaComponent(0.84).setFill()
        UIBezierPath(roundedRect: box, cornerRadius: 10).fill()
        let label: [NSAttributedString.Key: Any] = [.font: UIFont.boldSystemFont(ofSize: 15), .foregroundColor: UIColor.white]
        ("Full outline · diagram" as NSString).draw(at: CGPoint(x: box.minX + 12, y: box.minY + 8), withAttributes: label)
        ("\(visible.count) of \(markers.count) points in photo" as NSString)
            .draw(at: CGPoint(x: box.minX + 12, y: box.maxY - 24), withAttributes: label)
        let diagram = CGRect(x: box.minX + 18, y: box.minY + 39, width: box.width - 36, height: box.height - 77)
        guard diagram.width > 0, diagram.height > 0 else { return }
        let low = outline.reduce(outline[0], simd_min), high = outline.reduce(outline[0], simd_max)
        let scale = min(diagram.width / max(CGFloat(high.x - low.x), 0.000001),
                        diagram.height / max(CGFloat(high.y - low.y), 0.000001))
        let center = (low + high) / 2
        let corners = outline.map { CGPoint(x: diagram.midX + CGFloat($0.x - center.x) * scale,
                                           y: diagram.midY - CGFloat($0.y - center.y) * scale) }
        let path = UIBezierPath()
        path.move(to: corners[0])
        for p in corners.dropFirst() { path.addLine(to: p) }
        if corners.count == 4 { path.close() }
        UIColor.white.setStroke()
        path.lineWidth = 2
        path.stroke()
        for (index, point) in corners.enumerated() { Self.marker(index + 1, at: point, radius: 8) }
    }
}
