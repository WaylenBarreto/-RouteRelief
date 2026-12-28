import React, { useEffect, useState } from 'react';
import { ImmersiveMap, ImmersiveMapSettings, dayStyleFile } from '@artembobkin/immersive-map';
import { apiUrl } from '../api';

type Point = [number, number];
type State = { served: number; shuttles: string[]; links: [string, string, string][]; trips: Record<string, Record<string, number | null>> };
type Phase = 'baseline' | 'disrupted' | 'recovered';
type Result = Record<Phase, State> & { city: { center: Point; nodes: Record<string, Point>; flood: Point[] } };

const phases: Phase[] = ['baseline', 'disrupted', 'recovered'];
const initial = { bridge: false, flood: false, bus: false, fleet: 2 };
const colors: Record<string, [number, number, number, number]> = {
  closed: [0.85, 0.2, 0.1, 1],
  shuttle: [0.1, 0.35, 0.95, 1],
  open: [0, 0.43, 0.4, 1],
};

/** Exact M0 regression view backed by POST /api/demo. */
export const LegacyDemoView: React.FC<{ onBack: () => void }> = ({ onBack }) => {
  const [s, edit] = useState(initial);
  const [phase, select] = useState<Phase>('disrupted');
  const [data, set] = useState<Result>();
  const [map, ready] = useState<ImmersiveMap>();
  const [notice, warn] = useState('');
  const [error, fail] = useState('');

  useEffect(() => {
    const c = new AbortController();
    set(undefined);
    fail('');
    fetch(apiUrl('/api/demo'), { method: 'POST', body: JSON.stringify(s), headers: { 'Content-Type': 'application/json' }, signal: c.signal })
      .then((r) => {
        if (!r.ok) throw Error('API returned ' + r.status);
        return r.json();
      })
      .then((r) => {
        if (!c.signal.aborted) set(r);
      })
      .catch((e) => {
        if (!c.signal.aborted) fail(String(e));
      });
    return () => c.abort();
  }, [s]);

  const city = data?.city;
  const state = data?.[phase];
  const center = city?.center.join(',');

  useEffect(() => {
    if (!city) return;
    let disposed = false;
    let instance: ImmersiveMap | undefined;
    ImmersiveMap.create({
      container: document.getElementById('legacy-map')!,
      camera: { center: city.center, zoom: 15, pitch: 0.85 },
      settings: ImmersiveMapSettings.fromStyleFile(dayStyleFile)
        .tileArchive(apiUrl('/maps/base.pmtiles'))
        .buildingTiles({ archiveURL: apiUrl('/maps/buildings.pmtiles') })
        .modelArchive(null),
    })
      .then((m) => {
        if (disposed) m.destroy();
        else {
          instance = m;
          ready(m);
        }
      })
      .catch(() => warn('3D unavailable. Use the journey table or open in a WebGPU browser.'));
    return () => {
      disposed = true;
      instance?.destroy();
    };
  }, [center]);

  useEffect(() => {
    if (!map || !city || !state) return;
    const layers = [];
    const register = (source: string, type: string, coordinates: any) => {
      const json = JSON.stringify({ type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type, coordinates } }] });
      map.layers.register(source, { identity: json, geoJSON: new TextEncoder().encode(json) });
    };
    if (s.flood && phase !== 'baseline') {
      register('water', 'Polygon', [city.flood]);
      layers.push({ source: 'water', polygonStyle: { fillColor: [0.2, 0.6, 1, 0.45] as [number, number, number, number] } });
    }
    for (const [a, b, k] of state.links) {
      register(a + b, 'LineString', [city.nodes[a], city.nodes[b]]);
      layers.push({ source: a + b, polylineStyle: { widthPoints: 6, color: colors[k] || colors.open } });
    }
    map.layers.set(layers);
  }, [map, city, state, phase, s.flood]);

  return (
    <div className="legacy-layout">
      <aside className="rail">
        <div className="brand-row">
          <small>49 RAPTORS · M0 REGRESSION</small>
          <button className="btn-ghost" onClick={onBack}>District Studio →</button>
        </div>
        <h1>RouteRelief</h1>
        <p className="muted">Legacy 6-zone static fixture (/api/demo). Kept intact for regression verification.</p>
        <h3>Disruptions</h3>
        {(['bridge', 'flood', 'bus'] as const).map((k, i) => (
          <label className="check-row" key={k}>
            <input type="checkbox" checked={s[k]} onChange={() => { edit({ ...s, [k]: !s[k] }); select('disrupted'); }} />
            {['Close bridge A–C', 'Flood road C–D', 'Suspend bus C–E'][i]}
          </label>
        ))}
        <label className="field">
          <span>Available buses</span>
          <select value={s.fleet} onChange={(e) => edit({ ...s, fleet: +e.target.value })}>
            {[0, 1, 2].map((n) => <option key={n}>{n}</option>)}
          </select>
        </label>
        <h3>Reachable journeys</h3>
        <div className="phase-row">
          {phases.map((p) => (
            <button className={`phase-btn ${phase === p ? 'active' : ''}`} key={p} onClick={() => select(p)}>
              <span>{p}</span>
              <strong>{data?.[p].served ?? '–'}/18</strong>
            </button>
          ))}
        </div>
        <p role="status" className="status-line">{error || ('Proposed shuttles: ' + (data?.recovered.shuttles.join(', ') || 'none'))}</p>
        <table className="data-table">
          <caption>Travel time in minutes · × unreachable</caption>
          <thead><tr>{['Zone', 'Hospital', 'School', 'Market'].map((v) => <th key={v}>{v}</th>)}</tr></thead>
          <tbody>
            {Object.entries(state?.trips || {}).map(([n, row]) => (
              <tr key={n}><td><strong>{n}</strong></td>{Object.entries(row).map(([k, v]) => <td key={k}>{v ?? '×'}</td>)}</tr>
            ))}
          </tbody>
        </table>
        <button className="btn-secondary" onClick={() => { edit(initial); select('disrupted'); }}>Reset demo</button>
      </aside>
      <section className="stage">
        <div id="legacy-map" className="map3d-container" />
        <div className="floating-legend">
          <strong>{notice || '3D fixture · drag to explore'}</strong>
          <p className="muted">Top row A · C · E / Bottom B · D · F</p>
          <span className="pill pill-open">Open</span>{' '}
          <span className="pill pill-closed">Closed</span>{' '}
          <span className="pill pill-shuttle">Shuttle</span>
        </div>
        <div className="attribution">Powered by ImmersiveMap · © OpenStreetMap contributors</div>
      </section>
    </div>
  );
};
