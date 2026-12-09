use serde::{Deserialize, Serialize};
use solidcore::curve::curve::Curve as KernelCurve;
use solidcore::curve::line::Line as KernelLine;
use solidcore::math::Point3;
use solidcore::primitive::api_trim_ops::create_planar_faces;
use solidcore_ops::body::Body;
use solidcore_ops::boolean::{boolean, BooleanOp};
use solidcore_ops::prism::extrude_planar_regions;
use solidcore_ops::session::run as run_kernel;
use solidcore_ops::stitch::sew;
use solidcore_record::brep::{Brep, Curve, Loop, Shell, Surface};
use solidcore_record::{Loop2, Plane, Region2, Seg2, Vec2, Vec3};
use solidcore_tess::{Mesh, MeshTolerance};
use wasm_bindgen::prelude::*;

pub const SOLIDCORE_REV: &str = "2672f47adae568fcfa22ab9efd653f849ac5dd37";

#[derive(Serialize)]
struct KernelInfo {
    name: &'static str,
    rev: &'static str,
    crate_version: &'static str,
}

#[derive(Deserialize)]
struct PlaneInput {
    origin: [f64; 3],
    x_dir: [f64; 3],
    y_dir: [f64; 3],
}

impl From<PlaneInput> for Plane {
    fn from(p: PlaneInput) -> Self {
        Plane {
            origin: Vec3::new(p.origin[0], p.origin[1], p.origin[2]),
            x: Vec3::new(p.x_dir[0], p.x_dir[1], p.x_dir[2]),
            y: Vec3::new(p.y_dir[0], p.y_dir[1], p.y_dir[2]),
        }
    }
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum Seg2Input {
    Line {
        a: [f64; 2],
        b: [f64; 2],
    },
    Arc {
        center: [f64; 2],
        radius: f64,
        start: f64,
        sweep: f64,
    },
}

impl From<Seg2Input> for Seg2 {
    fn from(seg: Seg2Input) -> Self {
        match seg {
            Seg2Input::Line { a, b } => Seg2::Line {
                a: Vec2::new(a[0], a[1]),
                b: Vec2::new(b[0], b[1]),
            },
            Seg2Input::Arc {
                center,
                radius,
                start,
                sweep,
            } => Seg2::Arc {
                center: Vec2::new(center[0], center[1]),
                radius,
                start,
                sweep,
            },
        }
    }
}

#[derive(Deserialize)]
struct RegionInput {
    #[serde(default)]
    points: Option<Vec<[f64; 2]>>,
    #[serde(default)]
    segs: Option<Vec<Seg2Input>>,
    #[serde(default)]
    holes: Vec<HoleInput>,
}

#[derive(Deserialize)]
struct HoleInput {
    #[serde(default)]
    points: Option<Vec<[f64; 2]>>,
    #[serde(default)]
    segs: Option<Vec<Seg2Input>>,
}

#[derive(Deserialize)]
struct PlanarFaceInput {
    outer: Vec<[f64; 3]>,
    #[serde(default)]
    holes: Vec<Vec<[f64; 3]>>,
}

#[derive(Serialize)]
struct PlanarFaceOutput {
    normal: [f64; 3],
    origin: [f64; 3],
    outer: Vec<[f64; 3]>,
    holes: Vec<Vec<[f64; 3]>>,
}

fn loop_from_input(
    points: Option<Vec<[f64; 2]>>,
    segs: Option<Vec<Seg2Input>>,
) -> Result<Loop2, String> {
    if let Some(segs) = segs {
        if segs.is_empty() {
            return Err("loop segments cannot be empty".into());
        }
        return Ok(Loop2 {
            segs: segs.into_iter().map(Into::into).collect(),
        });
    }
    if let Some(pts) = points {
        if pts.len() < 3 {
            return Err("polygon loop needs at least 3 points".into());
        }
        let pts2: Vec<Vec2> = pts.into_iter().map(|p| Vec2::new(p[0], p[1])).collect();
        return Ok(Loop2::polygon(&pts2));
    }
    Err("loop requires either `points` or `segs`".into())
}

fn region_from_input(input: RegionInput) -> Result<Region2, String> {
    let outer = loop_from_input(input.points, input.segs)?;
    let mut holes = Vec::with_capacity(input.holes.len());
    for h in input.holes {
        holes.push(loop_from_input(h.points, h.segs)?);
    }
    Ok(Region2 { outer, holes })
}

#[derive(Deserialize)]
struct ExtrudeRequest {
    plane: PlaneInput,
    regions: Vec<RegionInput>,
    start: f64,
    end: f64,
    #[serde(default)]
    tessellate: bool,
    #[serde(default)]
    extract_planar_faces: bool,
}

#[derive(Deserialize)]
struct BooleanRequest {
    op: String,
    a: Brep,
    b: Brep,
    #[serde(default)]
    tessellate: bool,
    #[serde(default)]
    extract_planar_faces: bool,
}

#[derive(Deserialize)]
struct BooleanPlanarBodyRequest {
    op: String,
    target_faces: Vec<PlanarFaceInput>,
    cutter_plane: PlaneInput,
    cutter_regions: Vec<RegionInput>,
    cutter_start: f64,
    cutter_end: f64,
    #[serde(default)]
    tessellate: bool,
}

#[derive(Deserialize)]
struct CurvedWallOpeningInput {
    start_deg: f64,
    end_deg: f64,
    #[serde(default)]
    sill: f64,
    head: f64,
}

#[derive(Deserialize)]
struct CurvedWallRequest {
    center: [f64; 2],
    radius: f64,
    start_deg: f64,
    end_deg: f64,
    thickness: f64,
    height: f64,
    #[serde(default)]
    elevation: f64,
    #[serde(default)]
    openings: Vec<CurvedWallOpeningInput>,
    #[serde(default = "default_true")]
    tessellate: bool,
}

fn default_true() -> bool {
    true
}

#[derive(Deserialize)]
struct TessellateRequest {
    record: Brep,
    #[serde(default)]
    size_hint: Option<f64>,
}

#[derive(Serialize)]
struct SolidResponse {
    ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    record: Option<Brep>,
    #[serde(skip_serializing_if = "Option::is_none")]
    volume: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    face_count: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    edge_count: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    mesh: Option<Mesh>,
    #[serde(skip_serializing_if = "Option::is_none")]
    planar_faces: Option<Vec<PlanarFaceOutput>>,
}

fn err_response(msg: impl Into<String>) -> String {
    serde_json::to_string(&SolidResponse {
        ok: false,
        error: Some(msg.into()),
        record: None,
        volume: None,
        face_count: None,
        edge_count: None,
        mesh: None,
        planar_faces: None,
    })
    .unwrap_or_else(|_| r#"{"ok":false,"error":"serialization failure"}"#.into())
}

fn estimate_size(record: &Brep) -> f64 {
    let mut min = [f64::INFINITY; 3];
    let mut max = [f64::NEG_INFINITY; 3];
    for v in &record.vertices {
        for i in 0..3 {
            if v.point[i] < min[i] {
                min[i] = v.point[i];
            }
            if v.point[i] > max[i] {
                max[i] = v.point[i];
            }
        }
    }
    let dx = (max[0] - min[0]).max(0.0);
    let dy = (max[1] - min[1]).max(0.0);
    let dz = (max[2] - min[2]).max(0.0);
    let diag = (dx * dx + dy * dy + dz * dz).sqrt();
    if diag.is_finite() && diag > 1.0 {
        diag
    } else {
        1000.0
    }
}

fn tessellate_brep(record: &Brep, size_hint: Option<f64>) -> Result<Mesh, String> {
    let size = size_hint.unwrap_or_else(|| estimate_size(record));
    let tol = MeshTolerance::display_of(size);
    let (plan, _stats) = solidcore_tess::plan(record, &tol, size)
        .map_err(|e| format!("tessellation failed: {e:?}"))?;
    let (mesh, _refused) = plan.evaluate();
    Ok(mesh)
}

fn cross3(a: [f64; 3], b: [f64; 3]) -> [f64; 3] {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}

fn normalize3(v: [f64; 3]) -> [f64; 3] {
    let len = (v[0] * v[0] + v[1] * v[1] + v[2] * v[2]).sqrt();
    if len > 1e-12 {
        [v[0] / len, v[1] / len, v[2] / len]
    } else {
        [0.0, 0.0, 1.0]
    }
}

fn near3(a: [f64; 3], b: [f64; 3]) -> bool {
    let dx = a[0] - b[0];
    let dy = a[1] - b[1];
    let dz = a[2] - b[2];
    (dx * dx + dy * dy + dz * dz) < 1e-8
}

/// Extract planar face loops from a Solidcore B-rep record in outward-normal orientation.
fn extract_planar_faces(record: &Brep) -> Result<Vec<PlanarFaceOutput>, String> {
    let mut out = Vec::new();
    for shell in &record.shells {
        let Shell::Faces { faces, .. } = shell else {
            continue;
        };
        for of in faces {
            let Some(face) = record.faces.get(of.face as usize) else {
                continue;
            };
            let (origin, raw_normal) = match &face.surface {
                Surface::Plane {
                    origin,
                    u_axis,
                    v_axis,
                } => (*origin, normalize3(cross3(*u_axis, *v_axis))),
                Surface::PlaneThrough {
                    origin,
                    u_point,
                    v_point,
                } => {
                    let u = [
                        u_point[0] - origin[0],
                        u_point[1] - origin[1],
                        u_point[2] - origin[2],
                    ];
                    let v = [
                        v_point[0] - origin[0],
                        v_point[1] - origin[1],
                        v_point[2] - origin[2],
                    ];
                    (*origin, normalize3(cross3(u, v)))
                }
                _ => {
                    return Err("result contains non-planar surface".into());
                }
            };
            let normal = if of.forward {
                raw_normal
            } else {
                [-raw_normal[0], -raw_normal[1], -raw_normal[2]]
            };

            let mut loops_pts: Vec<Vec<[f64; 3]>> = Vec::with_capacity(face.loops.len());
            for lp in &face.loops {
                let Loop::Edges { edges } = lp else {
                    continue;
                };
                let mut pts: Vec<[f64; 3]> = Vec::new();
                for oe in edges {
                    let Some(edge) = record.edges.get(oe.edge as usize) else {
                        return Err("edge index out of bounds".into());
                    };
                    match &edge.curve {
                        Curve::Line { .. } => {
                            let v_idx = if oe.forward {
                                edge.vertices[0]
                            } else {
                                edge.vertices[1]
                            };
                            let Some(v) = record.vertices.get(v_idx as usize) else {
                                return Err("vertex index out of bounds".into());
                            };
                            if pts.last().map_or(true, |prev| !near3(*prev, v.point)) {
                                pts.push(v.point);
                            }
                        }
                        Curve::Polyline { points } if points.len() >= 2 => {
                            let iter: Vec<[f64; 3]> = if oe.forward {
                                points[..points.len() - 1].to_vec()
                            } else {
                                points[1..].iter().rev().copied().collect()
                            };
                            for p in iter {
                                if pts.last().map_or(true, |prev| !near3(*prev, p)) {
                                    pts.push(p);
                                }
                            }
                        }
                        _ => {
                            return Err("result contains curved edge".into());
                        }
                    }
                }
                if pts.len() >= 2 && near3(pts[0], *pts.last().unwrap()) {
                    pts.pop();
                }
                if !of.forward {
                    pts.reverse();
                }
                if pts.len() >= 3 {
                    loops_pts.push(pts);
                }
            }
            if loops_pts.is_empty() {
                continue;
            }
            let outer = loops_pts.remove(0);
            out.push(PlanarFaceOutput {
                normal,
                origin,
                outer,
                holes: loops_pts,
            });
        }
    }
    Ok(out)
}

/// Build a closed Solidcore `Body` from planar faces (outer + hole loops).
fn brep_from_planar_faces(faces: &[PlanarFaceInput]) -> Result<Body, String> {
    if faces.len() < 4 {
        return Err("a closed solid requires at least 4 faces".into());
    }
    let mut sheet_bodies: Vec<Body> = Vec::with_capacity(faces.len());
    for (fi, face) in faces.iter().enumerate() {
        if face.outer.len() < 3 {
            return Err(format!("face {fi} outer loop has fewer than 3 vertices"));
        }
        let mut all_loops: Vec<&[[f64; 3]]> = Vec::with_capacity(1 + face.holes.len());
        all_loops.push(&face.outer);
        for hole in &face.holes {
            if hole.len() >= 3 {
                all_loops.push(hole);
            }
        }
        let sheet = run_kernel("create_planar_faces", |k| {
            let mut curves: Vec<KernelCurve> = Vec::new();
            for lp in &all_loops {
                let n = lp.len();
                for i in 0..n {
                    let a = lp[i];
                    let b = lp[(i + 1) % n];
                    if near3(a, b) {
                        continue;
                    }
                    let line = KernelLine::create_line_segment(
                        3,
                        Point3::new(a[0], a[1], a[2]),
                        Point3::new(b[0], b[1], b[2]),
                        None,
                    )?;
                    curves.push(KernelCurve::from(line));
                }
            }
            create_planar_faces(k, &curves)
        })
        .map_err(|e| format!("face {fi} sheet build failed: {e:?}"))?;
        sheet_bodies.push(Body::new(sheet));
    }
    let refs: Vec<&Body> = sheet_bodies.iter().collect();
    let sewn = sew(&refs, 1e-2).map_err(|e| format!("sew planar body failed: {e:?}"))?;
    if !sewn.closed {
        return Err(format!(
            "sewn body is not closed ({} open edges)",
            sewn.open_edges.len()
        ));
    }
    Ok(sewn.body)
}

fn body_response(body: &Body, tessellate: bool, with_planar: bool) -> String {
    let (record, _order) = match body.to_record() {
        Ok(r) => r,
        Err(e) => return err_response(format!("to_record failed: {e:?}")),
    };
    let volume = body.volume(1e-4).ok();
    let face_count = record.faces.len();
    let edge_count = record.edges.len();
    let mesh = if tessellate {
        match tessellate_brep(&record, None) {
            Ok(m) => Some(m),
            Err(e) => return err_response(e),
        }
    } else {
        None
    };
    let planar_faces = if with_planar {
        match extract_planar_faces(&record) {
            Ok(pf) => Some(pf),
            Err(e) => return err_response(e),
        }
    } else {
        None
    };
    serde_json::to_string(&SolidResponse {
        ok: true,
        error: None,
        record: Some(record),
        volume,
        face_count: Some(face_count),
        edge_count: Some(edge_count),
        mesh,
        planar_faces,
    })
    .unwrap_or_else(|e| err_response(format!("json encode failed: {e}")))
}

#[wasm_bindgen]
pub fn kernel_info() -> String {
    serde_json::to_string(&KernelInfo {
        name: "solidcore",
        rev: SOLIDCORE_REV,
        crate_version: env!("CARGO_PKG_VERSION"),
    })
    .unwrap_or_else(|_| "{}".into())
}

#[wasm_bindgen]
pub fn extrude_region(request_json: &str) -> String {
    let req: ExtrudeRequest = match serde_json::from_str(request_json) {
        Ok(r) => r,
        Err(e) => return err_response(format!("invalid extrude request: {e}")),
    };
    let plane: Plane = req.plane.into();
    let mut regions = Vec::with_capacity(req.regions.len());
    for r in req.regions {
        match region_from_input(r) {
            Ok(reg) => regions.push(reg),
            Err(e) => return err_response(e),
        }
    }
    match extrude_planar_regions(&plane, &regions, req.start, req.end) {
        Ok(body) => body_response(&body, req.tessellate, req.extract_planar_faces),
        Err(e) => err_response(format!("extrude failed: {e:?}")),
    }
}

#[wasm_bindgen]
pub fn boolean_op(request_json: &str) -> String {
    let req: BooleanRequest = match serde_json::from_str(request_json) {
        Ok(r) => r,
        Err(e) => return err_response(format!("invalid boolean request: {e}")),
    };
    let op = match req.op.as_str() {
        "union" => BooleanOp::Union,
        "subtract" => BooleanOp::Subtract,
        "intersect" => BooleanOp::Intersect,
        other => return err_response(format!("unknown boolean op: {other}")),
    };
    let (body_a, _) = match Body::from_record(&req.a, false) {
        Ok(b) => b,
        Err(e) => return err_response(format!("invalid operand A: {e:?}")),
    };
    let (body_b, _) = match Body::from_record(&req.b, false) {
        Ok(b) => b,
        Err(e) => return err_response(format!("invalid operand B: {e:?}")),
    };
    match boolean(body_a, body_b, op) {
        Ok(Some(result)) => body_response(&result, req.tessellate, req.extract_planar_faces),
        Ok(None) => serde_json::to_string(&SolidResponse {
            ok: true,
            error: None,
            record: None,
            volume: Some(0.0),
            face_count: Some(0),
            edge_count: Some(0),
            mesh: None,
            planar_faces: Some(Vec::new()),
        })
        .unwrap_or_else(|e| err_response(format!("json encode failed: {e}"))),
        Err(e) => err_response(format!("boolean failed: {e:?}")),
    }
}

#[wasm_bindgen]
pub fn boolean_planar_body(request_json: &str) -> String {
    let req: BooleanPlanarBodyRequest = match serde_json::from_str(request_json) {
        Ok(r) => r,
        Err(e) => return err_response(format!("invalid boolean_planar_body request: {e}")),
    };
    let op = match req.op.as_str() {
        "union" => BooleanOp::Union,
        "subtract" => BooleanOp::Subtract,
        "intersect" => BooleanOp::Intersect,
        other => return err_response(format!("unknown boolean op: {other}")),
    };
    let target = match brep_from_planar_faces(&req.target_faces) {
        Ok(b) => b,
        Err(e) => return err_response(e),
    };
    let cutter_plane: Plane = req.cutter_plane.into();
    let mut regions = Vec::with_capacity(req.cutter_regions.len());
    for r in req.cutter_regions {
        match region_from_input(r) {
            Ok(reg) => regions.push(reg),
            Err(e) => return err_response(e),
        }
    }
    let cutter = match extrude_planar_regions(&cutter_plane, &regions, req.cutter_start, req.cutter_end) {
        Ok(b) => b,
        Err(e) => return err_response(format!("cutter extrude failed: {e:?}")),
    };
    match boolean(target, cutter, op) {
        Ok(Some(result)) => body_response(&result, req.tessellate, true),
        Ok(None) => serde_json::to_string(&SolidResponse {
            ok: true,
            error: None,
            record: None,
            volume: Some(0.0),
            face_count: Some(0),
            edge_count: Some(0),
            mesh: None,
            planar_faces: Some(Vec::new()),
        })
        .unwrap_or_else(|e| err_response(format!("json encode failed: {e}"))),
        Err(e) => err_response(format!("boolean failed: {e:?}")),
    }
}

/// Build an exact curved Hallenschale wall (Y-up venue coordinates: plan x/z, vertical y)
/// with arbitrary door/window openings subtracted via Solidcore B-rep Booleans.
#[wasm_bindgen]
pub fn build_curved_wall(request_json: &str) -> String {
    let req: CurvedWallRequest = match serde_json::from_str(request_json) {
        Ok(r) => r,
        Err(e) => return err_response(format!("invalid build_curved_wall request: {e}")),
    };
    let half = req.thickness / 2.0;
    if !(req.radius > half + 1.0) {
        return err_response("radius must be larger than half thickness");
    }
    if !(req.height >= 1.0 && req.thickness >= 1.0) {
        return err_response("height and thickness must be at least 1 mm");
    }
    let start_rad = req.start_deg.to_radians();
    let end_rad = req.end_deg.to_radians();
    let sweep = end_rad - start_rad;
    if sweep.abs() < 1e-6 {
        return err_response("arc sweep must be non-zero");
    }
    let (a0, a1) = if sweep > 0.0 {
        (start_rad, end_rad)
    } else {
        (end_rad, start_rad)
    };
    let span = a1 - a0;
    let r_in = req.radius - half;
    let r_out = req.radius + half;
    let cx = req.center[0];
    let cz = req.center[1];

    // Floor plane in StageHarbour Y-up coordinates: x_dir = +X, y_dir = -Z => normal = x × y = +Y!
    // Map venue plan (x, z) into plane (u = x, v = -z).
    let to_uv = |angle: f64, r: f64| -> Vec2 {
        let wx = cx + angle.cos() * r;
        let wz = cz + angle.sin() * r;
        Vec2::new(wx, -wz)
    };
    // Because v = -z, increasing angle in (x, z) decreases angle in (u, v): angle_uv = -angle.
    let center_uv = Vec2::new(cx, -cz);
    let outer = Loop2 {
        segs: vec![
            Seg2::Arc {
                center: center_uv,
                radius: r_out,
                start: -a1,
                sweep: span,
            },
            Seg2::Line {
                a: to_uv(a0, r_out),
                b: to_uv(a0, r_in),
            },
            Seg2::Arc {
                center: center_uv,
                radius: r_in,
                start: -a0,
                sweep: -span,
            },
            Seg2::Line {
                a: to_uv(a1, r_in),
                b: to_uv(a1, r_out),
            },
        ],
    };
    let floor_plane = Plane {
        origin: Vec3::new(0.0, req.elevation, 0.0),
        x: Vec3::new(1.0, 0.0, 0.0),
        y: Vec3::new(0.0, 0.0, -1.0),
    };
    let mut wall = match extrude_planar_regions(
        &floor_plane,
        &[Region2 {
            outer,
            holes: Vec::new(),
        }],
        0.0,
        req.height,
    ) {
        Ok(b) => b,
        Err(e) => return err_response(format!("curved wall extrude failed: {e:?}")),
    };

    for (idx, op) in req.openings.iter().enumerate() {
        let o0 = op.start_deg.to_radians().min(op.end_deg.to_radians());
        let o1 = op.start_deg.to_radians().max(op.end_deg.to_radians());
        if o0 <= a0 + 1e-6 || o1 >= a1 - 1e-6 {
            return err_response(format!("opening {idx} must lie strictly inside the wall arc"));
        }
        let sill = op.sill.max(0.0);
        let head = op.head.min(req.height);
        if !(head > sill + 1.0) {
            return err_response(format!("opening {idx} head must be above sill"));
        }
        let pad = req.thickness + 200.0;
        let cut_in = (r_in - pad).max(1.0);
        let cut_out = r_out + pad;
        let cut_span = o1 - o0;
        let cut_loop = Loop2 {
            segs: vec![
                Seg2::Arc {
                    center: center_uv,
                    radius: cut_out,
                    start: -o1,
                    sweep: cut_span,
                },
                Seg2::Line {
                    a: to_uv(o0, cut_out),
                    b: to_uv(o0, cut_in),
                },
                Seg2::Arc {
                    center: center_uv,
                    radius: cut_in,
                    start: -o0,
                    sweep: -cut_span,
                },
                Seg2::Line {
                    a: to_uv(o1, cut_in),
                    b: to_uv(o1, cut_out),
                },
            ],
        };
        let cut_start = if sill <= 1e-6 { -50.0 } else { sill };
        let cut_end = if head >= req.height - 1e-6 {
            req.height + 50.0
        } else {
            head
        };
        let cutter = match extrude_planar_regions(
            &floor_plane,
            &[Region2 {
                outer: cut_loop,
                holes: Vec::new(),
            }],
            cut_start,
            cut_end,
        ) {
            Ok(b) => b,
            Err(e) => return err_response(format!("opening {idx} cutter failed: {e:?}")),
        };
        wall = match boolean(wall, cutter, BooleanOp::Subtract) {
            Ok(Some(res)) => res,
            Ok(None) => return err_response(format!("opening {idx} removed entire wall")),
            Err(e) => return err_response(format!("opening {idx} boolean failed: {e:?}")),
        };
    }

    body_response(&wall, req.tessellate, false)
}

#[wasm_bindgen]
pub fn tessellate_record(request_json: &str) -> String {
    let req: TessellateRequest = match serde_json::from_str(request_json) {
        Ok(r) => r,
        Err(e) => return err_response(format!("invalid tessellate request: {e}")),
    };
    match tessellate_brep(&req.record, req.size_hint) {
        Ok(mesh) => serde_json::to_string(&SolidResponse {
            ok: true,
            error: None,
            record: None,
            volume: None,
            face_count: Some(req.record.faces.len()),
            edge_count: Some(req.record.edges.len()),
            mesh: Some(mesh),
            planar_faces: None,
        })
        .unwrap_or_else(|e| err_response(format!("json encode failed: {e}"))),
        Err(e) => err_response(e),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn boolean_planar_body_notch_and_recess() {
        // 1000 x 1000 x 100 box built from planar faces (simulating GeometryDocument)
        let faces = vec![
            // bottom (y=0, normal -Y)
            PlanarFaceInput {
                outer: vec![
                    [0.0, 0.0, 0.0],
                    [1000.0, 0.0, 0.0],
                    [1000.0, 0.0, 100.0],
                    [0.0, 0.0, 100.0],
                ],
                holes: vec![],
            },
            // top (y=1000, normal +Y)
            PlanarFaceInput {
                outer: vec![
                    [0.0, 1000.0, 0.0],
                    [0.0, 1000.0, 100.0],
                    [1000.0, 1000.0, 100.0],
                    [1000.0, 1000.0, 0.0],
                ],
                holes: vec![],
            },
            // front (z=100)
            PlanarFaceInput {
                outer: vec![
                    [0.0, 0.0, 100.0],
                    [1000.0, 0.0, 100.0],
                    [1000.0, 1000.0, 100.0],
                    [0.0, 1000.0, 100.0],
                ],
                holes: vec![],
            },
            // back (z=0)
            PlanarFaceInput {
                outer: vec![
                    [0.0, 0.0, 0.0],
                    [0.0, 1000.0, 0.0],
                    [1000.0, 1000.0, 0.0],
                    [1000.0, 0.0, 0.0],
                ],
                holes: vec![],
            },
            // left (x=0)
            PlanarFaceInput {
                outer: vec![
                    [0.0, 0.0, 0.0],
                    [0.0, 0.0, 100.0],
                    [0.0, 1000.0, 100.0],
                    [0.0, 1000.0, 0.0],
                ],
                holes: vec![],
            },
            // right (x=1000)
            PlanarFaceInput {
                outer: vec![
                    [1000.0, 0.0, 0.0],
                    [1000.0, 1000.0, 0.0],
                    [1000.0, 1000.0, 100.0],
                    [1000.0, 0.0, 100.0],
                ],
                holes: vec![],
            },
        ];

        // Subtract an edge-meeting notch (200x300 at x=0..200, y=0..300)
        let req = serde_json::json!({
            "op": "subtract",
            "target_faces": faces.iter().map(|f| serde_json::json!({"outer": f.outer, "holes": f.holes})).collect::<Vec<_>>(),
            "cutter_plane": { "origin": [0, 0, 0], "x_dir": [1, 0, 0], "y_dir": [0, 1, 0] },
            "cutter_regions": [{ "points": [[-50, -50], [200, -50], [200, 300], [-50, 300]] }],
            "cutter_start": -50,
            "cutter_end": 150,
            "tessellate": false
        });
        let res: serde_json::Value =
            serde_json::from_str(&boolean_planar_body(&req.to_string())).expect("json");
        assert_eq!(res["ok"], true, "boolean_planar_body failed: {res}");
        let expected_vol = 1000.0 * 1000.0 * 100.0 - 200.0 * 300.0 * 100.0;
        let vol = res["volume"].as_f64().unwrap();
        assert!(
            (vol - expected_vol).abs() < 10.0,
            "expected {expected_vol}, got {vol}"
        );
        let planar = res["planar_faces"].as_array().unwrap();
        assert_eq!(planar.len(), 8, "notched box should have 8 planar faces");
    }

    #[test]
    fn curved_wall_with_door_and_window() {
        let req = serde_json::json!({
            "center": [5000, 7000],
            "radius": 3500,
            "start_deg": -60,
            "end_deg": 60,
            "thickness": 200,
            "height": 4000,
            "elevation": 0,
            "openings": [
                { "start_deg": -20, "end_deg": -5, "sill": 0, "head": 2200 },
                { "start_deg": 10, "end_deg": 25, "sill": 1000, "head": 2200 }
            ],
            "tessellate": true
        });
        let res: serde_json::Value =
            serde_json::from_str(&build_curved_wall(&req.to_string())).expect("json");
        assert_eq!(res["ok"], true, "build_curved_wall failed: {res}");
        assert!(!res["mesh"]["triangles"].as_array().unwrap().is_empty());
    }
}
