import simd

/// The surface established by the first ARKit hit, in meters and world coordinates.
struct SurveyReferencePlane {
    let point: SIMD3<Float>
    let normal: SIMD3<Float>

    init?(point: SIMD3<Float>, normal: SIMD3<Float>) {
        guard point.x.isFinite, point.y.isFinite, point.z.isFinite,
              let normal = Self.unitVector(normal) else { return nil }
        self.point = point
        self.normal = normal
    }

    private static func unitVector(_ vector: SIMD3<Float>) -> SIMD3<Float>? {
        let length = simd_length(vector)
        guard length.isFinite, length > 0.000001 else { return nil }
        return vector / length
    }

    static func isVertical(normal: SIMD3<Float>) -> Bool {
        guard let normal = unitVector(normal) else { return false }
        return abs(normal.y) <= 0.25882 // Within 15 degrees of a vertical plane.
    }

    /// A refined or replacement ARKit anchor may flip its normal or move slightly.
    func project(_ observed: SIMD3<Float>, normal observedNormal: SIMD3<Float>) -> SIMD3<Float>? {
        guard let direction = Self.unitVector(observedNormal),
              abs(simd_dot(direction, normal)) >= 0.966 else { return nil } // Within 15 degrees.
        let offset = simd_dot(observed - point, normal)
        guard abs(offset) <= 0.04 else { return nil }
        return observed - normal * offset
    }

    /// Continue past the mapped polygon boundary on the same surface. Near-parallel rays
    /// or distant intersections amplify small tracking errors and produce unusable lengths.
    func intersection(origin: SIMD3<Float>, direction: SIMD3<Float>) -> SIMD3<Float>? {
        guard let ray = Self.unitVector(direction) else { return nil }
        let facing = simd_dot(ray, normal)
        guard abs(facing) >= 0.15 else { return nil }
        let distance = simd_dot(point - origin, normal) / facing
        guard distance >= 0.04, distance <= 8 else { return nil }
        let hit = origin + ray * distance
        guard simd_distance(hit, point) <= 8 else { return nil }
        return hit
    }
}

/// Points and distances are in ARKit world coordinates (meters).
struct SurveyGeometry {
    let edges: [Double]
    let area: Double?
    let frontDimensions: (widthMeters: Double, heightMeters: Double)?
    let outline: [SIMD2<Double>]

    init?(points: [SIMD3<Float>]) {
        guard points.count == 2 || points.count == 4,
              points.allSatisfy({ $0.x.isFinite && $0.y.isFinite && $0.z.isFinite }) else { return nil }
        for i in points.indices {
            for j in points.indices where j > i {
                guard simd_distance(points[i], points[j]) >= 0.01 else { return nil }
            }
        }
        guard points.count == 4 else {
            edges = [Double(simd_distance(points[0], points[1]))]
            area = nil
            frontDimensions = nil
            outline = [.zero, SIMD2(edges[0], 0)]
            return
        }
        edges = points.indices.map { Double(simd_distance(points[$0], points[($0 + 1) % 4])) }
        let baseline = simd_normalize(points[1] - points[0])
        let cross = simd_cross(baseline, points[2] - points[0])
        guard simd_length(cross) > 0.001 else { return nil }
        let normal = simd_normalize(cross)
        guard abs(simd_dot(normal, points[3] - points[0])) < 0.025 else { return nil }
        let axis = simd_cross(normal, baseline)
        let xy = points.map { point -> SIMD2<Double> in
            let offset = point - points[0]
            return SIMD2(Double(simd_dot(offset, baseline)), Double(simd_dot(offset, axis)))
        }
        func det(_ a: SIMD2<Double>, _ b: SIMD2<Double>) -> Double { a.x * b.y - a.y * b.x }
        func turn(_ a: Int, _ b: Int, _ c: Int) -> Double { det(xy[b] - xy[a], xy[c] - xy[a]) }
        let turns = (0..<4).map { turn($0, ($0 + 1) % 4, ($0 + 2) % 4) }
        guard turns.allSatisfy({ abs($0) > 0.00001 }) else { return nil }
        // Opposite edges must not cross. A simple concave quadrilateral is valid.
        func intersects(_ a: Int, _ b: Int, _ c: Int, _ d: Int) -> Bool {
            turn(a,b,c) * turn(a,b,d) < 0 && turn(c,d,a) * turn(c,d,b) < 0
        }
        guard !intersects(0,1,2,3), !intersects(1,2,3,0) else { return nil }
        area = abs(det(xy[1], xy[2]) + det(xy[2], xy[3])) / 2
        if SurveyReferencePlane.isVertical(normal: normal) {
            // In ARKit's gravity-aligned world, Y measures physical height. The horizontal
            // direction runs along the cabinet face even when the cabinet is at an angle.
            let horizontal = simd_normalize(simd_cross(SIMD3<Float>(0, 1, 0), normal))
            let elevation = points.map { point -> SIMD2<Double> in
                let offset = point - points[0]
                return SIMD2(Double(simd_dot(offset, horizontal)), Double(offset.y))
            }
            let min = elevation.reduce(elevation[0], simd_min)
            let max = elevation.reduce(elevation[0], simd_max)
            frontDimensions = (max.x - min.x, max.y - min.y)
            outline = elevation
        } else {
            frontDimensions = nil
            outline = xy
        }
    }
}
