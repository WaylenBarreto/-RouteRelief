import type { JourneyLeg, JourneyRecord, LonLat } from './types';

export function formatSecHHMM(sec: number | null | undefined): string {
  if (sec === null || sec === undefined || Number.isNaN(sec)) return 'N/A';
  const total = Math.max(0, Math.round(sec));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const suffix = h >= 24 ? ' (+1d)' : '';
  return `${String(h % 24).padStart(2, '0')}:${String(m).padStart(2, '0')}${suffix}`;
}

export function formatMinutes(sec: number | null | undefined): string {
  if (sec === null || sec === undefined || Number.isNaN(sec)) return '×';
  return `${(sec / 60).toFixed(1)} min`;
}

export function failureLabel(code: string): string {
  const labels: Record<string, string> = {
    ok: 'Accessible',
    slow_outbound_but_complete: 'Slow outbound (complete)',
    no_return_trip: 'Missing return trip',
    return_past_deadline: 'Return past deadline',
    no_walk_access: 'No walk access',
    all_routes_suspended: 'All routes suspended',
    no_service_on_date: 'No service on date (holiday)',
    missed_departure: 'Missed departure',
    exceeds_time_budget: 'Exceeds time budget',
    inaccessible_barrier: 'Step-free barrier',
    inaccessible_unknown: 'Unverified accessibility',
    facility_closed_before_return: 'Facility closed before return',
    missing_facility: 'No matching facility',
  };
  return labels[code] || code.replace(/_/g, ' ');
}

/**
 * Interpolate a position along a polyline by normalized progress [0, 1] using cumulative length.
 */
export function interpolateCoords(coords: LonLat[], progress: number): { coord: LonLat; headingDeg: number } | null {
  if (!coords || coords.length === 0) return null;
  if (coords.length === 1) return { coord: coords[0], headingDeg: 0 };
  const clamped = Math.max(0, Math.min(1, progress));
  const cum: number[] = [0];
  for (let i = 1; i < coords.length; i++) {
    const dx = coords[i][0] - coords[i - 1][0];
    const dy = coords[i][1] - coords[i - 1][1];
    cum.push(cum[i - 1] + Math.hypot(dx, dy));
  }
  const total = cum[cum.length - 1];
  if (total <= 1e-9) return { coord: coords[0], headingDeg: 0 };
  const target = clamped * total;
  // Binary search enclosing segment
  let lo = 0;
  let hi = cum.length - 2;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (cum[mid + 1] < target) lo = mid + 1;
    else hi = mid;
  }
  const segLen = cum[lo + 1] - cum[lo];
  const frac = segLen <= 1e-9 ? 0 : (target - cum[lo]) / segLen;
  const a = coords[lo];
  const b = coords[lo + 1];
  const lon = a[0] + (b[0] - a[0]) * frac;
  const lat = a[1] + (b[1] - a[1]) * frac;
  const headingDeg = (Math.atan2(b[0] - a[0], b[1] - a[1]) * 180) / Math.PI;
  return { coord: [lon, lat], headingDeg };
}

export interface MovingVehicle {
  id: string;
  label: string;
  mode: JourneyLeg['mode'];
  coord: LonLat;
  headingDeg: number;
}

/**
 * Compute active moving marker positions along a selected journey (or all active transit/shuttle legs) at clockSec.
 */
export function sampleJourneyVehicles(journey: JourneyRecord | null, clockSec: number): MovingVehicle[] {
  if (!journey) return [];
  const legs = [...(journey.outbound_legs || []), ...(journey.return_legs || [])];
  for (const leg of legs) {
    if (clockSec >= leg.start_sec && clockSec <= leg.end_sec) {
      const dur = Math.max(0.001, leg.end_sec - leg.start_sec);
      const prog = (clockSec - leg.start_sec) / dur;
      const pos = interpolateCoords(leg.coords, prog);
      if (pos) {
        return [
          {
            id: `j-${leg.mode}`,
            label: leg.mode === 'shuttle' ? `Shuttle ${leg.route_name || ''}` : leg.mode === 'ride' ? `Bus ${leg.route_name || ''}` : leg.mode,
            mode: leg.mode,
            coord: pos.coord,
            headingDeg: pos.headingDeg,
          },
        ];
      }
    }
  }
  return [];
}
