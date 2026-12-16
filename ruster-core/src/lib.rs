//! Ruster Ball spatial, electronic-warfare, and maritime kinematic anomaly core.
//!
//! Zero external dependencies so builds stay deterministic and fast across native targets,
//! `cargo test`, and `wasm32` targets.

use std::collections::HashMap;
use std::f64::consts::PI;

const EARTH_RADIUS_KM: f64 = 6371.0;
const KTS_TO_KMH: f64 = 1.852;

/// Great-circle distance between two `(lng, lat)` points in kilometres.
pub fn haversine_km(lng1: f64, lat1: f64, lng2: f64, lat2: f64) -> f64 {
    let d_lat = (lat2 - lat1).to_radians();
    let d_lng = (lng2 - lng1).to_radians();
    let p1 = lat1.to_radians();
    let p2 = lat2.to_radians();
    let h = (d_lat * 0.5).sin().powi(2) + p1.cos() * p2.cos() * (d_lng * 0.5).sin().powi(2);
    2.0 * EARTH_RADIUS_KM * h.clamp(0.0, 1.0).sqrt().asin()
}

/// FFI-safe great-circle distance in kilometres.
#[no_mangle]
pub extern "C" fn rb_haversine_km(lng1: f64, lat1: f64, lng2: f64, lat2: f64) -> f64 {
    haversine_km(lng1, lat1, lng2, lat2)
}

/// Projects `(lng, lat)` forward along `heading_deg` at `speed_kts` over `dt_sec`.
pub fn dead_reckon(lng: f64, lat: f64, heading_deg: f64, speed_kts: f64, dt_sec: f64) -> (f64, f64) {
    if dt_sec <= 0.0 || speed_kts <= 0.0 {
        return (lng, lat);
    }
    let dist_km = speed_kts * KTS_TO_KMH * (dt_sec / 3600.0);
    let d = dist_km / EARTH_RADIUS_KM;
    let h = heading_deg.to_radians();
    let p1 = lat.to_radians();
    let l1 = lng.to_radians();

    let sin_p2 = (p1.sin() * d.cos() + p1.cos() * d.sin() * h.cos()).clamp(-1.0, 1.0);
    let p2 = sin_p2.asin();
    let l2 = l1 + (h.sin() * d.sin() * p1.cos()).atan2(d.cos() - p1.sin() * p2.sin());

    let out_lng = (((l2 * 180.0 / PI) + 540.0).rem_euclid(360.0)) - 180.0;
    let out_lat = p2 * 180.0 / PI;
    (out_lng, out_lat)
}

/// Minimum distance in kilometres from `(px, py)` to segment `(ax, ay)-(bx, by)`
/// using an equirectangular tangent projection centred at `py`.
pub fn point_to_segment_km(px: f64, py: f64, ax: f64, ay: f64, bx: f64, by: f64) -> f64 {
    let km_per_deg_lat = 111.32;
    let km_per_deg_lng = (111.32 * py.to_radians().cos()).max(0.01);

    let ax_k = (ax - px) * km_per_deg_lng;
    let ay_k = (ay - py) * km_per_deg_lat;
    let bx_k = (bx - px) * km_per_deg_lng;
    let by_k = (by - py) * km_per_deg_lat;

    let dx = bx_k - ax_k;
    let dy = by_k - ay_k;
    let len_sq = dx * dx + dy * dy;
    if len_sq <= 1e-12 {
        return (ax_k * ax_k + ay_k * ay_k).sqrt();
    }
    let t = (-(ax_k * dx + ay_k * dy) / len_sq).clamp(0.0, 1.0);
    let cx = ax_k + t * dx;
    let cy = ay_k + t * dy;
    (cx * cx + cy * cy).sqrt()
}

/// FFI-safe point-to-segment distance in kilometres.
#[no_mangle]
pub extern "C" fn rb_point_to_segment_km(
    px: f64,
    py: f64,
    ax: f64,
    ay: f64,
    bx: f64,
    by: f64,
) -> f64 {
    point_to_segment_km(px, py, ax, ay, bx, by)
}

/// Axial-style hexagonal grid binning at `cell_deg` spacing.
pub fn hex_bin(lng: f64, lat: f64, cell_deg: f64) -> (i32, i32) {
    let r = (lat / cell_deg).round() as i32;
    let x_offset = if r.rem_euclid(2) == 1 { 0.5 * cell_deg } else { 0.0 };
    let q = ((lng - x_offset) / cell_deg).round() as i32;
    (q, r)
}

/// Returns the `(lng, lat)` centre of hex cell `(q, r)`.
pub fn hex_center(q: i32, r: i32, cell_deg: f64) -> (f64, f64) {
    let x_offset = if r.rem_euclid(2) == 1 { 0.5 * cell_deg } else { 0.0 };
    let lng = (q as f64) * cell_deg + x_offset;
    let lat = (r as f64) * cell_deg;
    (lng.clamp(-180.0, 180.0), lat.clamp(-89.9, 89.9))
}

/// Aggregated EW GNSS degradation cell computed from ADS-B `NIC` and `NACp` values.
#[derive(Debug, Clone, PartialEq)]
pub struct EwCell {
    pub q: i32,
    pub r: i32,
    pub lng: f64,
    pub lat: f64,
    pub degraded: usize,
    pub total: usize,
    pub min_nic: u8,
    pub severity_pct: u8,
}

/// Bins `(lng, lat, nic, nac_p)` aircraft samples and emits cells where at least `min_aircraft`
/// aircraft are present and `>= 35%` exhibit degraded navigation integrity (`nic < 5 || nac_p < 6`).
pub fn aggregate_ew_cells(
    samples: &[(f64, f64, u8, u8)],
    cell_deg: f64,
    min_aircraft: usize,
) -> Vec<EwCell> {
    struct Acc {
        degraded: usize,
        total: usize,
        min_nic: u8,
    }
    let mut bins: HashMap<(i32, i32), Acc> = HashMap::new();
    for &(lng, lat, nic, nac_p) in samples {
        let key = hex_bin(lng, lat, cell_deg);
        let entry = bins.entry(key).or_insert(Acc {
            degraded: 0,
            total: 0,
            min_nic: u8::MAX,
        });
        entry.total += 1;
        if nic < 5 || nac_p < 6 {
            entry.degraded += 1;
        }
        if nic < entry.min_nic {
            entry.min_nic = nic;
        }
    }

    let mut out = Vec::new();
    for ((q, r), acc) in bins {
        if acc.total < min_aircraft {
            continue;
        }
        let pct = (acc.degraded * 100) / acc.total;
        if pct >= 35 {
            let (lng, lat) = hex_center(q, r, cell_deg);
            out.push(EwCell {
                q,
                r,
                lng,
                lat,
                degraded: acc.degraded,
                total: acc.total,
                min_nic: acc.min_nic,
                severity_pct: pct as u8,
            });
        }
    }
    out.sort_by(|a, b| b.severity_pct.cmp(&a.severity_pct).then_with(|| b.degraded.cmp(&a.degraded)));
    out
}

/// Vessel sample for AIS kinematic anomaly analysis.
#[derive(Debug, Clone)]
pub struct ShipSample {
    pub mmsi: u64,
    pub lng: f64,
    pub lat: f64,
    pub sog_kts: f64,
    pub ship_type: Option<u8>,
    pub prev_lng: Option<f64>,
    pub prev_lat: Option<f64>,
    pub prev_dt_sec: Option<f64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AnomalyKind {
    SpoofingJump,
    CableLoiter,
    DarkStsTransfer,
}

#[derive(Debug, Clone, PartialEq)]
pub struct MaritimeAnomaly {
    pub kind: AnomalyKind,
    pub mmsi: u64,
    pub partner_mmsi: Option<u64>,
    pub lng: f64,
    pub lat: f64,
    pub metric: f64,
}

/// Detects AIS spoofing teleports (`> 55 kn` implied over `dt >= 30s`), subsea cable loitering
/// (`sog_kts <= 2.0` within `3.5 km` of a cable segment), and dark ship-to-ship transfers
/// (two cargo/tanker vessels `ship_type` in `70..=89` within `0.30 km`, both `<= 1.5 kn`).
pub fn detect_ais_anomalies(
    ships: &[ShipSample],
    cables: &[([f64; 2], [f64; 2])],
) -> Vec<MaritimeAnomaly> {
    let mut out = Vec::new();

    for s in ships {
        if let (Some(plng), Some(plat), Some(dt)) = (s.prev_lng, s.prev_lat, s.prev_dt_sec) {
            if dt >= 30.0 {
                let dist_km = haversine_km(plng, plat, s.lng, s.lat);
                let implied_kts = (dist_km / KTS_TO_KMH) / (dt / 3600.0);
                if implied_kts > 55.0 {
                    out.push(MaritimeAnomaly {
                        kind: AnomalyKind::SpoofingJump,
                        mmsi: s.mmsi,
                        partner_mmsi: None,
                        lng: s.lng,
                        lat: s.lat,
                        metric: implied_kts,
                    });
                }
            }
        }

        if s.sog_kts <= 2.0 && !cables.is_empty() {
            let mut min_dist = f64::INFINITY;
            for &(a, b) in cables {
                let d = point_to_segment_km(s.lng, s.lat, a[0], a[1], b[0], b[1]);
                if d < min_dist {
                    min_dist = d;
                }
            }
            if min_dist <= 3.5 {
                out.push(MaritimeAnomaly {
                    kind: AnomalyKind::CableLoiter,
                    mmsi: s.mmsi,
                    partner_mmsi: None,
                    lng: s.lng,
                    lat: s.lat,
                    metric: min_dist,
                });
            }
        }
    }

    // Check cargo/tanker pairs (AIS types 70..=89) for slow offshore STS proximity.
    let candidates: Vec<&ShipSample> = ships
        .iter()
        .filter(|s| s.sog_kts <= 1.5 && matches!(s.ship_type, Some(t) if (70..=89).contains(&t)))
        .collect();

    for i in 0..candidates.len() {
        let a = candidates[i];
        for b in candidates.iter().skip(i + 1) {
            if a.mmsi == b.mmsi || (a.lat - b.lat).abs() > 0.05 || (a.lng - b.lng).abs() > 0.05 {
                continue;
            }
            let d = haversine_km(a.lng, a.lat, b.lng, b.lat);
            if d <= 0.30 {
                out.push(MaritimeAnomaly {
                    kind: AnomalyKind::DarkStsTransfer,
                    mmsi: a.mmsi,
                    partner_mmsi: Some(b.mmsi),
                    lng: (a.lng + b.lng) * 0.5,
                    lat: (a.lat + b.lat) * 0.5,
                    metric: d,
                });
            }
        }
    }

    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn haversine_matches_known_london_paris_distance() {
        let d = haversine_km(-0.1276, 51.5072, 2.3522, 48.8566);
        assert!((d - 343.5).abs() < 3.0, "expected ~343.5 km, got {d}");
    }

    #[test]
    fn dead_reckon_moves_north_accurately() {
        let (lng, lat) = dead_reckon(0.0, 0.0, 0.0, 60.0, 3600.0);
        // 60 knots for 1 hour = 60 nautical miles = 1 degree of latitude.
        assert!(lng.abs() < 1e-6);
        assert!((lat - 1.0).abs() < 0.01, "expected ~1.0 deg, got {lat}");
    }

    #[test]
    fn ew_aggregation_flags_degraded_cells_only() {
        let samples = vec![
            (20.0, 56.0, 2, 3), // degraded
            (20.1, 56.1, 3, 4), // degraded
            (20.2, 56.0, 8, 9), // clean
            (10.0, 50.0, 8, 9), // clean cell
            (10.1, 50.0, 8, 9),
        ];
        let cells = aggregate_ew_cells(&samples, 2.0, 2);
        assert_eq!(cells.len(), 1);
        assert_eq!(cells[0].degraded, 2);
        assert_eq!(cells[0].total, 3);
        assert_eq!(cells[0].min_nic, 2);
        assert_eq!(cells[0].severity_pct, 66);
    }

    #[test]
    fn maritime_anomalies_detect_spoofing_cable_loiter_and_sts() {
        let ships = vec![
            ShipSample {
                mmsi: 111000111,
                lng: 20.0,
                lat: 56.0,
                sog_kts: 0.8,
                ship_type: Some(80),
                prev_lng: Some(19.0),
                prev_lat: Some(56.0),
                prev_dt_sec: Some(60.0), // > 3000 knots implied
            },
            ShipSample {
                mmsi: 222000222,
                lng: 20.001,
                lat: 56.001,
                sog_kts: 0.5,
                ship_type: Some(81),
                prev_lng: None,
                prev_lat: None,
                prev_dt_sec: None,
            },
        ];
        let cables = vec![([19.9, 56.0], [20.1, 56.0])];
        let anomalies = detect_ais_anomalies(&ships, &cables);
        assert!(anomalies.iter().any(|a| a.kind == AnomalyKind::SpoofingJump && a.mmsi == 111000111));
        assert!(anomalies.iter().any(|a| a.kind == AnomalyKind::CableLoiter && a.mmsi == 111000111));
        assert!(anomalies
            .iter()
            .any(|a| a.kind == AnomalyKind::DarkStsTransfer && a.mmsi == 111000111 && a.partner_mmsi == Some(222000222)));
    }
}
