use image::{DynamicImage, Rgba, RgbaImage};
use serde_json::Value;

/// Centripetal Catmull-Rom interpolation (alpha = 0.5).
/// Does NOT clamp to control-point bounding box so circles, arcs, and ovals stay round.
pub fn centripetal_catmull_rom(
    points: &[(f64, f64)],
    closed: bool,
    step_px: f64,
) -> Vec<(i32, i32)> {
    // Trim duplicate closing endpoint when closed=true so the seam doesn't kink.
    let mut trimmed = points;
    if closed && trimmed.len() > 2 {
        let first = trimmed[0];
        let last = trimmed[trimmed.len() - 1];
        if (first.0 - last.0).abs() < 1e-4 && (first.1 - last.1).abs() < 1e-4 {
            trimmed = &trimmed[..trimmed.len() - 1];
        }
    }
    let points = trimmed;
    let n = points.len();
    if n == 0 {
        return vec![];
    }
    if n == 1 {
        return vec![(points[0].0.round() as i32, points[0].1.round() as i32)];
    }
    if n == 2 {
        return linear_subdivide(points, closed, step_px);
    }

    let step = step_px.max(2.0);
    let mut out: Vec<(i32, i32)> = Vec::new();
    let seg_count = if closed { n } else { n - 1 };

    for i in 0..seg_count {
        let p0 = if closed {
            points[(i + n - 1) % n]
        } else if i == 0 {
            (2.0 * points[0].0 - points[1].0, 2.0 * points[0].1 - points[1].1)
        } else {
            points[i - 1]
        };
        let p1 = points[i];
        let p2 = points[(i + 1) % n];
        let p3 = if closed {
            points[(i + 2) % n]
        } else if i + 2 >= n {
            (
                2.0 * points[n - 1].0 - points[n - 2].0,
                2.0 * points[n - 1].1 - points[n - 2].1,
            )
        } else {
            points[i + 2]
        };

        let dt = |a: (f64, f64), b: (f64, f64)| -> f64 {
            let d = ((b.0 - a.0).powi(2) + (b.1 - a.1).powi(2)).sqrt();
            d.sqrt().max(1e-4)
        };

        let t0 = 0.0;
        let t1 = t0 + dt(p0, p1);
        let t2 = t1 + dt(p1, p2);
        let t3 = t2 + dt(p2, p3);

        let chord = ((p2.0 - p1.0).powi(2) + (p2.1 - p1.1).powi(2)).sqrt();
        let steps = (chord / step).ceil().clamp(4.0, 64.0) as usize;

        for s in 0..steps {
            let t = t1 + (t2 - t1) * (s as f64 / steps as f64);
            let lerp = |a: (f64, f64), b: (f64, f64), ta: f64, tb: f64| -> (f64, f64) {
                let denom = (tb - ta).max(1e-6);
                let w1 = (tb - t) / denom;
                let w2 = (t - ta) / denom;
                (a.0 * w1 + b.0 * w2, a.1 * w1 + b.1 * w2)
            };
            let a1 = lerp(p0, p1, t0, t1);
            let a2 = lerp(p1, p2, t1, t2);
            let a3 = lerp(p2, p3, t2, t3);
            let b1 = lerp(a1, a2, t0, t2);
            let b2 = lerp(a2, a3, t1, t3);
            let c = lerp(b1, b2, t1, t2);
            let pt = (c.0.round() as i32, c.1.round() as i32);
            if out.last().copied() != Some(pt) {
                out.push(pt);
            }
        }
    }

    let end = if closed { points[0] } else { points[n - 1] };
    let end_pt = (end.0.round() as i32, end.1.round() as i32);
    if out.last().copied() != Some(end_pt) {
        out.push(end_pt);
    }
    out
}

pub fn linear_subdivide(points: &[(f64, f64)], closed: bool, step_px: f64) -> Vec<(i32, i32)> {
    let n = points.len();
    if n == 0 {
        return vec![];
    }
    if n == 1 {
        return vec![(points[0].0.round() as i32, points[0].1.round() as i32)];
    }
    let step = step_px.max(2.0);
    let mut out: Vec<(i32, i32)> = Vec::new();
    let seg_count = if closed { n } else { n - 1 };

    for i in 0..seg_count {
        let a = points[i];
        let b = points[(i + 1) % n];
        let dist = ((b.0 - a.0).powi(2) + (b.1 - a.1).powi(2)).sqrt();
        let steps = (dist / step).ceil().clamp(1.0, 128.0) as usize;
        for s in 0..steps {
            let t = s as f64 / steps as f64;
            let pt = (
                (a.0 + (b.0 - a.0) * t).round() as i32,
                (a.1 + (b.1 - a.1) * t).round() as i32,
            );
            if out.last().copied() != Some(pt) {
                out.push(pt);
            }
        }
    }
    let end = if closed { points[0] } else { points[n - 1] };
    let end_pt = (end.0.round() as i32, end.1.round() as i32);
    if out.last().copied() != Some(end_pt) {
        out.push(end_pt);
    }
    out
}

/// Generate point sequences for high-level geometric primitives in image space.
pub fn primitive_to_points(spec: &Value) -> Result<Vec<(f64, f64)>, String> {
    let kind = spec
        .get("type")
        .or_else(|| spec.get("shape"))
        .and_then(|v| v.as_str())
        .ok_or("Primitive requires 'type' field.")?;

    let num = |k: &str| -> Result<f64, String> {
        spec.get(k)
            .and_then(|v| v.as_f64())
            .ok_or_else(|| format!("Primitive '{kind}' missing numeric field '{k}'."))
    };

    match kind {
        "line" => Ok(vec![(num("x1")?, num("y1")?), (num("x2")?, num("y2")?)]),
        "circle" => {
            let cx = num("cx")?;
            let cy = num("cy")?;
            let r = num("r")?.max(1.0);
            let segs = spec
                .get("segments")
                .and_then(|v| v.as_u64())
                .unwrap_or(36)
                .clamp(12, 120) as usize;
            let mut pts = Vec::with_capacity(segs + 1);
            for i in 0..=segs {
                let a = (i as f64 / segs as f64) * std::f64::consts::TAU;
                pts.push((cx + r * a.cos(), cy + r * a.sin()));
            }
            Ok(pts)
        }
        "ellipse" => {
            let cx = num("cx")?;
            let cy = num("cy")?;
            let rx = num("rx")?.max(1.0);
            let ry = num("ry")?.max(1.0);
            let segs = spec
                .get("segments")
                .and_then(|v| v.as_u64())
                .unwrap_or(40)
                .clamp(12, 120) as usize;
            let mut pts = Vec::with_capacity(segs + 1);
            for i in 0..=segs {
                let a = (i as f64 / segs as f64) * std::f64::consts::TAU;
                pts.push((cx + rx * a.cos(), cy + ry * a.sin()));
            }
            Ok(pts)
        }
        "arc" => {
            let cx = num("cx")?;
            let cy = num("cy")?;
            let rx = spec
                .get("rx")
                .and_then(|v| v.as_f64())
                .or_else(|| spec.get("r").and_then(|v| v.as_f64()))
                .ok_or("arc requires 'r' or 'rx'")?;
            let ry = spec.get("ry").and_then(|v| v.as_f64()).unwrap_or(rx);
            if !rx.is_finite() || rx <= 0.0 || !ry.is_finite() || ry <= 0.0 {
                return Err("arc requires positive finite 'rx'/'ry' (or 'r').".to_string());
            }
            let start_deg = num("start_deg")?;
            let end_deg = num("end_deg")?;
            let span = (end_deg - start_deg).abs();
            let segs = ((span / 8.0).ceil() as usize).clamp(8, 120);
            let mut pts = Vec::with_capacity(segs + 1);
            for i in 0..=segs {
                let deg = start_deg + (end_deg - start_deg) * (i as f64 / segs as f64);
                let a = deg.to_radians();
                pts.push((cx + rx * a.cos(), cy + ry * a.sin()));
            }
            Ok(pts)
        }
        "rect" => {
            let x = num("x")?;
            let y = num("y")?;
            let w = num("w").or_else(|_| num("width"))?;
            let h = num("h").or_else(|_| num("height"))?;
            let r = spec.get("radius").and_then(|v| v.as_f64()).unwrap_or(0.0).max(0.0).min(w.abs().min(h.abs()) / 2.0);
            if r <= 0.5 {
                Ok(vec![(x, y), (x + w, y), (x + w, y + h), (x, y + h), (x, y)])
            } else {
                let mut pts: Vec<(f64, f64)> = Vec::new();
                let corners = [
                    (x + w - r, y + r, -90.0_f64, 0.0_f64),
                    (x + w - r, y + h - r, 0.0, 90.0),
                    (x + r, y + h - r, 90.0, 180.0),
                    (x + r, y + r, 180.0, 270.0),
                ];
                for (cx, cy, a0, a1) in corners {
                    for i in 0..=6 {
                        let a = (a0 + (a1 - a0) * (i as f64 / 6.0)).to_radians();
                        let pt = (cx + r * a.cos(), cy + r * a.sin());
                        let dup = pts
                            .last()
                            .is_some_and(|p| (p.0 - pt.0).abs() < 1e-6 && (p.1 - pt.1).abs() < 1e-6);
                        if !dup {
                            pts.push(pt);
                        }
                    }
                }
                if let Some(&first) = pts.first() {
                    let closed_already = pts
                        .last()
                        .is_some_and(|p| (p.0 - first.0).abs() < 1e-6 && (p.1 - first.1).abs() < 1e-6);
                    if !closed_already {
                        pts.push(first);
                    }
                }
                Ok(pts)
            }
        }
        "star" => {
            let cx = num("cx")?;
            let cy = num("cy")?;
            let outer_r = num("outer_r")?.max(2.0);
            let inner_r = spec
                .get("inner_r")
                .and_then(|v| v.as_f64())
                .unwrap_or(outer_r * 0.42);
            if !inner_r.is_finite() || inner_r <= 0.0 {
                return Err("star requires positive finite 'inner_r'.".to_string());
            }
            let inner_r = inner_r.min(outer_r);
            let spikes = spec.get("points").and_then(|v| v.as_u64()).unwrap_or(5).clamp(3, 24) as usize;
            let mut pts = Vec::with_capacity(spikes * 2 + 1);
            for i in 0..=(spikes * 2) {
                let r = if i % 2 == 0 { outer_r } else { inner_r };
                let a = -std::f64::consts::FRAC_PI_2 + (i as f64) * std::f64::consts::PI / (spikes as f64);
                pts.push((cx + r * a.cos(), cy + r * a.sin()));
            }
            Ok(pts)
        }
        "polygon" => {
            let cx = num("cx")?;
            let cy = num("cy")?;
            let r = num("r")?.max(1.0);
            let sides = spec.get("sides").and_then(|v| v.as_u64()).unwrap_or(6).clamp(3, 48) as usize;
            let rot_deg = spec.get("rotation_deg").and_then(|v| v.as_f64()).unwrap_or(-90.0);
            let mut pts = Vec::with_capacity(sides + 1);
            for i in 0..=sides {
                let a = rot_deg.to_radians() + (i as f64 / sides as f64) * std::f64::consts::TAU;
                pts.push((cx + r * a.cos(), cy + r * a.sin()));
            }
            Ok(pts)
        }
        "bezier" => {
            let x0 = num("x0")?;
            let y0 = num("y0")?;
            let cx1 = num("cx1")?;
            let cy1 = num("cy1")?;
            let cx2 = spec.get("cx2").and_then(|v| v.as_f64());
            let cy2 = spec.get("cy2").and_then(|v| v.as_f64());
            let x1 = num("x1")?;
            let y1 = num("y1")?;
            let segs = 24usize;
            let mut pts = Vec::with_capacity(segs + 1);
            for i in 0..=segs {
                let t = i as f64 / segs as f64;
                let u = 1.0 - t;
                let p = if let (Some(c2x), Some(c2y)) = (cx2, cy2) {
                    (
                        u * u * u * x0 + 3.0 * u * u * t * cx1 + 3.0 * u * t * t * c2x + t * t * t * x1,
                        u * u * u * y0 + 3.0 * u * u * t * cy1 + 3.0 * u * t * t * c2y + t * t * t * y1,
                    )
                } else {
                    (
                        u * u * x0 + 2.0 * u * t * cx1 + t * t * x1,
                        u * u * y0 + 2.0 * u * t * cy1 + t * t * y1,
                    )
                };
                pts.push(p);
            }
            Ok(pts)
        }
        other => Err(format!("Unknown drawing primitive type: '{other}'.")),
    }
}

const MAX_SVG_POINTS: usize = 20_000;

/// Tokenize an SVG path `d` attribute into commands and float numbers.
/// Handles compact arc flags (`large-arc-flag` and `sweep-flag` are single `0`/`1` digits).
fn tokenize_svg_path(d: &str) -> Vec<String> {
    let mut tokens = Vec::new();
    let chars: Vec<char> = d.chars().collect();
    let mut i = 0;
    let mut current_cmd = ' ';
    let mut param_idx = 0usize;
    while i < chars.len() {
        let c = chars[i];
        if c.is_ascii_whitespace() || c == ',' {
            i += 1;
        } else if c.is_ascii_alphabetic() {
            current_cmd = c;
            param_idx = 0;
            tokens.push(c.to_string());
            i += 1;
        } else if matches!(current_cmd, 'A' | 'a')
            && (param_idx % 7 == 3 || param_idx % 7 == 4)
            && (c == '0' || c == '1')
        {
            tokens.push(c.to_string());
            param_idx += 1;
            i += 1;
        } else if c == '-' || c == '+' || c == '.' || c.is_ascii_digit() {
            let start = i;
            i += 1;
            let mut has_dot = c == '.';
            let mut has_exp = false;
            while i < chars.len() {
                let ch = chars[i];
                if ch.is_ascii_digit() {
                    i += 1;
                } else if ch == '.' && !has_dot && !has_exp {
                    has_dot = true;
                    i += 1;
                } else if (ch == 'e' || ch == 'E') && !has_exp {
                    has_exp = true;
                    i += 1;
                    if i < chars.len() && (chars[i] == '+' || chars[i] == '-') {
                        i += 1;
                    }
                } else {
                    break;
                }
            }
            tokens.push(chars[start..i].iter().collect());
            param_idx += 1;
        } else {
            i += 1;
        }
    }
    tokens
}

fn dist(a: (f64, f64), b: (f64, f64)) -> f64 {
    ((b.0 - a.0).powi(2) + (b.1 - a.1).powi(2)).sqrt()
}

fn flatten_cubic(p0: (f64, f64), p1: (f64, f64), p2: (f64, f64), p3: (f64, f64), out: &mut Vec<(f64, f64)>) {
    let poly_len = dist(p0, p1) + dist(p1, p2) + dist(p2, p3);
    let steps = (poly_len / 8.0).ceil().clamp(6.0, 64.0) as usize;
    for i in 1..=steps {
        let t = i as f64 / steps as f64;
        let u = 1.0 - t;
        out.push((
            u * u * u * p0.0 + 3.0 * u * u * t * p1.0 + 3.0 * u * t * t * p2.0 + t * t * t * p3.0,
            u * u * u * p0.1 + 3.0 * u * u * t * p1.1 + 3.0 * u * t * t * p2.1 + t * t * t * p3.1,
        ));
    }
}

fn flatten_quad(p0: (f64, f64), p1: (f64, f64), p2: (f64, f64), out: &mut Vec<(f64, f64)>) {
    let poly_len = dist(p0, p1) + dist(p1, p2);
    let steps = (poly_len / 8.0).ceil().clamp(5.0, 48.0) as usize;
    for i in 1..=steps {
        let t = i as f64 / steps as f64;
        let u = 1.0 - t;
        out.push((
            u * u * p0.0 + 2.0 * u * t * p1.0 + t * t * p2.0,
            u * u * p0.1 + 2.0 * u * t * p1.1 + t * t * p2.1,
        ));
    }
}

/// Approximate an SVG elliptical arc as line segments.
fn flatten_arc(
    p0: (f64, f64),
    mut rx: f64,
    mut ry: f64,
    x_rot_deg: f64,
    large_arc: bool,
    sweep: bool,
    p1: (f64, f64),
    out: &mut Vec<(f64, f64)>,
) {
    if (p0.0 - p1.0).abs() < 1e-6 && (p0.1 - p1.1).abs() < 1e-6 {
        return;
    }
    rx = rx.abs();
    ry = ry.abs();
    if !rx.is_finite() || !ry.is_finite() || !x_rot_deg.is_finite() || rx < 1e-6 || ry < 1e-6 {
        out.push(p1);
        return;
    }
    let phi = x_rot_deg.to_radians();
    let cos_phi = phi.cos();
    let sin_phi = phi.sin();

    let dx2 = (p0.0 - p1.0) / 2.0;
    let dy2 = (p0.1 - p1.1) / 2.0;
    let x1p = cos_phi * dx2 + sin_phi * dy2;
    let y1p = -sin_phi * dx2 + cos_phi * dy2;

    let lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
    if lambda > 1.0 {
        let s = lambda.sqrt();
        rx *= s;
        ry *= s;
    }

    let rx2 = rx * rx;
    let ry2 = ry * ry;
    let x1p2 = x1p * x1p;
    let y1p2 = y1p * y1p;
    let num = (rx2 * ry2 - rx2 * y1p2 - ry2 * x1p2).max(0.0);
    let den = (rx2 * y1p2 + ry2 * x1p2).max(1e-12);
    let sign = if large_arc == sweep { -1.0 } else { 1.0 };
    let coef = sign * (num / den).sqrt();
    let cxp = coef * (rx * y1p / ry);
    let cyp = coef * (-ry * x1p / rx);

    let cx = cos_phi * cxp - sin_phi * cyp + (p0.0 + p1.0) / 2.0;
    let cy = sin_phi * cxp + cos_phi * cyp + (p0.1 + p1.1) / 2.0;

    let angle = |ux: f64, uy: f64, vx: f64, vy: f64| -> f64 {
        let dot = ux * vx + uy * vy;
        let det = ux * vy - uy * vx;
        det.atan2(dot)
    };

    let theta1 = angle(1.0, 0.0, (x1p - cxp) / rx, (y1p - cyp) / ry);
    let mut dtheta = angle(
        (x1p - cxp) / rx,
        (y1p - cyp) / ry,
        (-x1p - cxp) / rx,
        (-y1p - cyp) / ry,
    );
    if !sweep && dtheta > 0.0 {
        dtheta -= std::f64::consts::TAU;
    } else if sweep && dtheta < 0.0 {
        dtheta += std::f64::consts::TAU;
    }

    if !theta1.is_finite() || !dtheta.is_finite() {
        out.push(p1);
        return;
    }

    let steps = ((dtheta.abs() * rx.max(ry)) / 8.0).ceil().clamp(6.0, 64.0) as usize;
    for i in 1..=steps {
        let th = theta1 + dtheta * (i as f64 / steps as f64);
        let px = cx + rx * th.cos() * cos_phi - ry * th.sin() * sin_phi;
        let py = cy + rx * th.cos() * sin_phi + ry * th.sin() * cos_phi;
        out.push((px, py));
    }
}

/// Parse an SVG path `d` string into one or more polyline strokes.
pub fn parse_svg_path_strokes(d: &str) -> Vec<Vec<(f64, f64)>> {
    let tokens = tokenize_svg_path(d);
    let mut strokes: Vec<Vec<(f64, f64)>> = Vec::new();
    let mut cur_stroke: Vec<(f64, f64)> = Vec::new();
    let mut total_points = 0usize;
    let mut cur = (0.0_f64, 0.0_f64);
    let mut start = (0.0_f64, 0.0_f64);
    let mut last_ctrl: Option<(f64, f64)> = None;
    let mut last_cmd = ' ';
    let mut idx = 0;

    let read_f = |tokens: &[String], idx: &mut usize| -> Option<f64> {
        let v = tokens.get(*idx)?.parse::<f64>().ok()?;
        *idx += 1;
        Some(v)
    };

    let mut cmd = ' ';
    while idx < tokens.len() && total_points + cur_stroke.len() < MAX_SVG_POINTS {
        let t = &tokens[idx];
        if t.len() == 1 && t.chars().next().unwrap().is_ascii_alphabetic() {
            cmd = t.chars().next().unwrap();
            idx += 1;
        }
        match cmd {
            'M' | 'm' => {
                let (Some(x), Some(y)) = (read_f(&tokens, &mut idx), read_f(&tokens, &mut idx)) else {
                    break;
                };
                if cur_stroke.len() >= 2 {
                    total_points += cur_stroke.len();
                    strokes.push(std::mem::take(&mut cur_stroke));
                } else {
                    cur_stroke.clear();
                }
                let nx = if cmd == 'm' { cur.0 + x } else { x };
                let ny = if cmd == 'm' { cur.1 + y } else { y };
                cur = (nx, ny);
                start = cur;
                cur_stroke.push(cur);
                last_ctrl = None;
                last_cmd = cmd;
                cmd = if cmd == 'm' { 'l' } else { 'L' };
            }
            'L' | 'l' => {
                let (Some(x), Some(y)) = (read_f(&tokens, &mut idx), read_f(&tokens, &mut idx)) else {
                    break;
                };
                cur = if cmd == 'l' { (cur.0 + x, cur.1 + y) } else { (x, y) };
                cur_stroke.push(cur);
                last_ctrl = None;
                last_cmd = cmd;
            }
            'H' | 'h' => {
                let Some(x) = read_f(&tokens, &mut idx) else { break };
                cur.0 = if cmd == 'h' { cur.0 + x } else { x };
                cur_stroke.push(cur);
                last_ctrl = None;
                last_cmd = cmd;
            }
            'V' | 'v' => {
                let Some(y) = read_f(&tokens, &mut idx) else { break };
                cur.1 = if cmd == 'v' { cur.1 + y } else { y };
                cur_stroke.push(cur);
                last_ctrl = None;
                last_cmd = cmd;
            }
            'C' | 'c' => {
                let (Some(x1), Some(y1), Some(x2), Some(y2), Some(x), Some(y)) = (
                    read_f(&tokens, &mut idx),
                    read_f(&tokens, &mut idx),
                    read_f(&tokens, &mut idx),
                    read_f(&tokens, &mut idx),
                    read_f(&tokens, &mut idx),
                    read_f(&tokens, &mut idx),
                ) else {
                    break;
                };
                let (c1, c2, end) = if cmd == 'c' {
                    ((cur.0 + x1, cur.1 + y1), (cur.0 + x2, cur.1 + y2), (cur.0 + x, cur.1 + y))
                } else {
                    ((x1, y1), (x2, y2), (x, y))
                };
                flatten_cubic(cur, c1, c2, end, &mut cur_stroke);
                cur = end;
                last_ctrl = Some(c2);
                last_cmd = cmd;
            }
            'S' | 's' => {
                let (Some(x2), Some(y2), Some(x), Some(y)) = (
                    read_f(&tokens, &mut idx),
                    read_f(&tokens, &mut idx),
                    read_f(&tokens, &mut idx),
                    read_f(&tokens, &mut idx),
                ) else {
                    break;
                };
                let c1 = if matches!(last_cmd, 'C' | 'c' | 'S' | 's') {
                    let lc = last_ctrl.unwrap_or(cur);
                    (2.0 * cur.0 - lc.0, 2.0 * cur.1 - lc.1)
                } else {
                    cur
                };
                let (c2, end) = if cmd == 's' {
                    ((cur.0 + x2, cur.1 + y2), (cur.0 + x, cur.1 + y))
                } else {
                    ((x2, y2), (x, y))
                };
                flatten_cubic(cur, c1, c2, end, &mut cur_stroke);
                cur = end;
                last_ctrl = Some(c2);
                last_cmd = cmd;
            }
            'Q' | 'q' => {
                let (Some(x1), Some(y1), Some(x), Some(y)) = (
                    read_f(&tokens, &mut idx),
                    read_f(&tokens, &mut idx),
                    read_f(&tokens, &mut idx),
                    read_f(&tokens, &mut idx),
                ) else {
                    break;
                };
                let (c1, end) = if cmd == 'q' {
                    ((cur.0 + x1, cur.1 + y1), (cur.0 + x, cur.1 + y))
                } else {
                    ((x1, y1), (x, y))
                };
                flatten_quad(cur, c1, end, &mut cur_stroke);
                cur = end;
                last_ctrl = Some(c1);
                last_cmd = cmd;
            }
            'T' | 't' => {
                let (Some(x), Some(y)) = (read_f(&tokens, &mut idx), read_f(&tokens, &mut idx)) else {
                    break;
                };
                let c1 = if matches!(last_cmd, 'Q' | 'q' | 'T' | 't') {
                    let lc = last_ctrl.unwrap_or(cur);
                    (2.0 * cur.0 - lc.0, 2.0 * cur.1 - lc.1)
                } else {
                    cur
                };
                let end = if cmd == 't' { (cur.0 + x, cur.1 + y) } else { (x, y) };
                flatten_quad(cur, c1, end, &mut cur_stroke);
                cur = end;
                last_ctrl = Some(c1);
                last_cmd = cmd;
            }
            'A' | 'a' => {
                let (Some(rx), Some(ry), Some(rot), Some(la), Some(sw), Some(x), Some(y)) = (
                    read_f(&tokens, &mut idx),
                    read_f(&tokens, &mut idx),
                    read_f(&tokens, &mut idx),
                    read_f(&tokens, &mut idx),
                    read_f(&tokens, &mut idx),
                    read_f(&tokens, &mut idx),
                    read_f(&tokens, &mut idx),
                ) else {
                    break;
                };
                let end = if cmd == 'a' { (cur.0 + x, cur.1 + y) } else { (x, y) };
                flatten_arc(cur, rx, ry, rot, la != 0.0, sw != 0.0, end, &mut cur_stroke);
                cur = end;
                last_ctrl = None;
                last_cmd = cmd;
            }
            'Z' | 'z' => {
                if cur_stroke.len() >= 2 {
                    let closed_already = cur_stroke
                        .last()
                        .is_some_and(|p| (p.0 - start.0).abs() < 1e-6 && (p.1 - start.1).abs() < 1e-6);
                    if !closed_already {
                        cur_stroke.push(start);
                    }
                    total_points += cur_stroke.len();
                    strokes.push(std::mem::take(&mut cur_stroke));
                } else {
                    cur_stroke.clear();
                }
                cur = start;
                last_ctrl = None;
                last_cmd = cmd;
                cmd = ' ';
            }
            _ => {
                idx += 1;
            }
        }
    }
    if cur_stroke.len() >= 2 && total_points < MAX_SVG_POINTS {
        let remaining = MAX_SVG_POINTS - total_points;
        if cur_stroke.len() > remaining {
            cur_stroke.truncate(remaining);
        }
        strokes.push(cur_stroke);
    }
    strokes
}

/// Map SVG viewBox coordinates into a target canvas rectangle [x1, y1, x2, y2], preserving aspect ratio.
pub fn map_strokes_to_canvas(
    strokes: Vec<Vec<(f64, f64)>>,
    view_box: Option<[f64; 4]>,
    canvas: [f64; 4],
) -> Vec<Vec<(f64, f64)>> {
    let [cx1, cy1, cx2, cy2] = canvas;
    let cw = (cx2 - cx1).max(1.0);
    let ch = (cy2 - cy1).max(1.0);

    let (vx, vy, vw, vh) = if let Some([x, y, w, h]) = view_box {
        (x, y, w.max(1e-3), h.max(1e-3))
    } else {
        let mut min_x = f64::INFINITY;
        let mut max_x = f64::NEG_INFINITY;
        let mut min_y = f64::INFINITY;
        let mut max_y = f64::NEG_INFINITY;
        for s in &strokes {
            for &(px, py) in s {
                min_x = min_x.min(px);
                max_x = max_x.max(px);
                min_y = min_y.min(py);
                max_y = max_y.max(py);
            }
        }
        if !min_x.is_finite() {
            return strokes;
        }
        (min_x, min_y, (max_x - min_x).max(1.0), (max_y - min_y).max(1.0))
    };

    let scale = (cw / vw).min(ch / vh);
    let ox = cx1 + (cw - vw * scale) / 2.0;
    let oy = cy1 + (ch - vh * scale) / 2.0;

    strokes
        .into_iter()
        .map(|s| {
            s.into_iter()
                .map(|(x, y)| (ox + (x - vx) * scale, oy + (y - vy) * scale))
                .collect()
        })
        .collect()
}

/// Draw a subtle, crisp cursor ring + crosshair dot onto a screenshot.
pub fn draw_cursor_marker(img: &mut DynamicImage, cx: i32, cy: i32) {
    let w = img.width() as i32;
    let h = img.height() as i32;
    if cx < 0 || cy < 0 || cx >= w || cy >= h {
        return;
    }
    if img.as_rgba8().is_none() {
        *img = DynamicImage::ImageRgba8(img.to_rgba8());
    }
    let Some(rgba) = img.as_mut_rgba8() else {
        return;
    };
    let blend = |rgba: &mut RgbaImage, px: i32, py: i32, color: Rgba<u8>| {
        if px >= 0 && py >= 0 && px < w && py < h {
            rgba.put_pixel(px as u32, py as u32, color);
        }
    };
    let dark = Rgba([10, 12, 18, 255]);
    let bright = Rgba([255, 92, 92, 255]);
    let white = Rgba([255, 255, 255, 255]);

    for angle_deg in (0..360).step_by(6) {
        let a = (angle_deg as f64).to_radians();
        for &(r, col) in &[(10.0, dark), (9.0, bright), (8.0, white)] {
            let px = (cx as f64 + r * a.cos()).round() as i32;
            let py = (cy as f64 + r * a.sin()).round() as i32;
            blend(rgba, px, py, col);
        }
    }
    for d in -5..=5 {
        blend(rgba, cx + d, cy, bright);
        blend(rgba, cx, cy + d, bright);
    }
    blend(rgba, cx, cy, white);
}

fn glyph_3x5(ch: char) -> [u8; 5] {
    match ch {
        '0' => [0b111, 0b101, 0b101, 0b101, 0b111],
        '1' => [0b010, 0b110, 0b010, 0b010, 0b111],
        '2' => [0b111, 0b001, 0b111, 0b100, 0b111],
        '3' => [0b111, 0b001, 0b111, 0b001, 0b111],
        '4' => [0b101, 0b101, 0b111, 0b001, 0b001],
        '5' => [0b111, 0b100, 0b111, 0b001, 0b111],
        '6' => [0b111, 0b100, 0b111, 0b101, 0b111],
        '7' => [0b111, 0b001, 0b001, 0b010, 0b010],
        '8' => [0b111, 0b101, 0b111, 0b101, 0b111],
        '9' => [0b111, 0b101, 0b111, 0b001, 0b111],
        _ => [0, 0, 0, 0, 0],
    }
}

fn draw_label(rgba: &mut RgbaImage, x: i32, y: i32, text: &str) {
    let w = rgba.width() as i32;
    let h = rgba.height() as i32;
    let pad_w = (text.len() as i32) * 4 + 2;
    for dy in 0..7 {
        for dx in 0..pad_w {
            let px = x + dx;
            let py = y + dy;
            if px >= 0 && py >= 0 && px < w && py < h {
                let p = rgba.get_pixel_mut(px as u32, py as u32);
                let a = 0.72_f32;
                p[0] = (p[0] as f32 * (1.0 - a)) as u8;
                p[1] = (p[1] as f32 * (1.0 - a)) as u8;
                p[2] = (p[2] as f32 * (1.0 - a)) as u8;
                p[3] = 255;
            }
        }
    }
    let mut cx = x + 1;
    for ch in text.chars() {
        let rows = glyph_3x5(ch);
        for (ry, row) in rows.iter().enumerate() {
            for rx in 0..3 {
                if (row >> (2 - rx)) & 1 == 1 {
                    let px = cx + rx;
                    let py = y + 1 + ry as i32;
                    if px >= 0 && py >= 0 && px < w && py < h {
                        rgba.put_pixel(px as u32, py as u32, Rgba([255, 240, 120, 255]));
                    }
                }
            }
        }
        cx += 4;
    }
}

/// Overlay a faint coordinate grid and ruler labels in image space (great for Paint & precise clicks).
pub fn draw_coordinate_grid(img: &mut DynamicImage, spacing: u32) {
    let step = spacing.clamp(50, 400);
    if img.as_rgba8().is_none() {
        *img = DynamicImage::ImageRgba8(img.to_rgba8());
    }
    let Some(rgba) = img.as_mut_rgba8() else {
        return;
    };
    let w = rgba.width();
    let h = rgba.height();

    let blend_px = |rgba: &mut RgbaImage, x: u32, y: u32| {
        let p = rgba.get_pixel_mut(x, y);
        let a = 0.24_f32;
        p[0] = (p[0] as f32 * (1.0 - a) + 255.0 * a) as u8;
        p[1] = (p[1] as f32 * (1.0 - a) + 220.0 * a) as u8;
        p[2] = (p[2] as f32 * (1.0 - a) + 80.0 * a) as u8;
    };

    let mut x = step;
    while x < w {
        for y in 0..h {
            blend_px(rgba, x, y);
        }
        draw_label(rgba, x as i32 + 2, 2, &x.to_string());
        x += step;
    }

    let mut y = step;
    while y < h {
        for x in 0..w {
            blend_px(rgba, x, y);
        }
        draw_label(rgba, 2, y as i32 + 2, &y.to_string());
        y += step;
    }
}

/// Compute percent of pixels that changed between two frames using a fast 64x36 grayscale downsample.
pub fn compute_frame_diff_pct(prev: &DynamicImage, next: &DynamicImage) -> f64 {
    let a = prev.resize_exact(64, 36, image::imageops::FilterType::Triangle).to_luma8();
    let b = next.resize_exact(64, 36, image::imageops::FilterType::Triangle).to_luma8();
    let total = (64 * 36) as f64;
    let mut changed = 0usize;
    for (pa, pb) in a.pixels().zip(b.pixels()) {
        if (pa[0] as i32 - pb[0] as i32).abs() > 12 {
            changed += 1;
        }
    }
    ((changed as f64) / total * 100.0 * 10.0).round() / 10.0
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::RgbaImage;

    #[test]
    fn centripetal_catmull_rom_does_not_flatten_closed_circle() {
        let pts = vec![(100.0, 0.0), (0.0, 100.0), (-100.0, 0.0), (0.0, -100.0)];
        let res = centripetal_catmull_rom(&pts, true, 12.0);
        assert!(res.len() >= 20);
        assert_eq!(res.first().copied(), res.last().copied());
    }

    #[test]
    fn primitive_circle_and_star_generate_closed_loops() {
        let c = primitive_to_points(&serde_json::json!({ "type": "circle", "cx": 200, "cy": 150, "r": 50 })).unwrap();
        assert!(c.len() >= 30);
        assert!((c[0].0 - c.last().unwrap().0).abs() < 1e-6);

        let s = primitive_to_points(&serde_json::json!({ "type": "star", "cx": 200, "cy": 150, "outer_r": 60, "points": 5 })).unwrap();
        assert_eq!(s.len(), 11);
    }

    #[test]
    fn svg_path_parser_handles_moves_lines_curves_and_arcs() {
        let d = "M 10 10 L 90 10 C 110 10 110 90 90 90 Q 50 120 10 90 Z";
        let strokes = parse_svg_path_strokes(d);
        assert_eq!(strokes.len(), 1);
        assert!(strokes[0].len() > 20);

        // Regression: trailing numeric token after Z must terminate cleanly instead of looping forever.
        let tricky = parse_svg_path_strokes("M 0 0 L 10 10 Z 5 M 10 10 Z");
        assert_eq!(tricky.len(), 1);

        let mapped = map_strokes_to_canvas(strokes, Some([0.0, 0.0, 120.0, 120.0]), [100.0, 100.0, 340.0, 340.0]);
        assert!((mapped[0][0].0 - 120.0).abs() < 1.0);
        assert!((mapped[0][0].1 - 120.0).abs() < 1.0);
    }

    #[test]
    fn frame_diff_detects_change() {
        let a = DynamicImage::ImageRgba8(RgbaImage::from_pixel(200, 100, Rgba([0, 0, 0, 255])));
        let mut b_raw = RgbaImage::from_pixel(200, 100, Rgba([0, 0, 0, 255]));
        for y in 0..50 {
            for x in 0..200 {
                b_raw.put_pixel(x, y, Rgba([255, 255, 255, 255]));
            }
        }
        let b = DynamicImage::ImageRgba8(b_raw);
        assert_eq!(compute_frame_diff_pct(&a, &a), 0.0);
        let pct = compute_frame_diff_pct(&a, &b);
        assert!(pct > 45.0 && pct < 55.0);
    }

    #[test]
    fn svg_arc_concatenated_flags_are_split() {
        let tokens = tokenize_svg_path("M0 0 A25 25 0 01 50 50");
        assert_eq!(tokens, vec!["M", "0", "0", "A", "25", "25", "0", "0", "1", "50", "50"]);

        let strokes = parse_svg_path_strokes("M 0 0 A 25 25 0 0150 0");
        assert_eq!(strokes.len(), 1);
        assert!(strokes[0].len() >= 6);
        let end = strokes[0].last().unwrap();
        assert!((end.0 - 50.0).abs() < 1e-3 && end.1.abs() < 1e-3);
    }

    #[test]
    fn bezier_loop_uses_control_polygon_length() {
        let mut pts = Vec::new();
        flatten_cubic((100.0, 100.0), (100.0, 0.0), (200.0, 0.0), (100.0, 100.0), &mut pts);
        assert!(pts.len() >= 20, "expected dense sampling for loop curve, got {}", pts.len());
        let max_y_delta = pts.iter().map(|p| (100.0 - p.1).abs()).fold(0.0_f64, f64::max);
        assert!(max_y_delta > 40.0);
    }
}
