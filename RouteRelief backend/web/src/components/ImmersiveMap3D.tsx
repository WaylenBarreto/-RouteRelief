import React, { useEffect, useRef, useState } from 'react';
import { ImmersiveMap, ImmersiveMapSettings, dayStyleFile } from '@artembobkin/immersive-map';
import type {
  ActiveShuttleCorridor,
  DatasetManifest,
  GeoCollection,
  JourneyRecord,
  LonLat,
  MaskSummary,
  Phase,
} from '../types';
import { sampleJourneyVehicles } from '../utils';

interface Props {
  manifest: DatasetManifest;
  features: GeoCollection | null;
  maskSummary: MaskSummary | null;
  phase: Phase;
  activeShuttles: ActiveShuttleCorridor[];
  previewShuttles: ActiveShuttleCorridor[];
  selectedJourney: JourneyRecord | null;
  editMode: 'inspect' | 'flood' | 'transit' | 'presets';
  draftPolygon: LonLat[];
  clockSec: number;
  topDown: boolean;
  onWebGPUUnavailable: (msg: string) => void;
  onCoordinatePick: (coord: LonLat) => void;
}

const COLORS: Record<string, [number, number, number, number]> = {
  open: [0.0, 0.43, 0.4, 1],
  underpass: [0.06, 0.48, 0.43, 1],
  closed: [0.85, 0.2, 0.1, 1],
  shuttle: [0.08, 0.3, 0.78, 1],
  journey: [0.71, 0.33, 0.04, 1],
  flood: [0.15, 0.55, 0.92, 0.38],
};

export const ImmersiveMap3D: React.FC<Props> = ({
  manifest,
  features,
  maskSummary,
  phase,
  activeShuttles,
  previewShuttles,
  selectedJourney,
  editMode,
  draftPolygon,
  clockSec,
  topDown,
  onWebGPUUnavailable,
  onCoordinatePick,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<ImmersiveMap | null>(null);
  const [mapReady, setMapReady] = useState(false);

  // Mount ONE persistent map instance per dataset center/archive change
  const centerKey = manifest.center.join(',');
  const archiveKey = manifest.map_assets.base_pmtiles || 'none';

  useEffect(() => {
    const el = containerRef.current;
    if (!el || !manifest.map_assets.base_pmtiles) return;
    let disposed = false;

    const settings = ImmersiveMapSettings.fromStyleFile(dayStyleFile)
      .tileArchive(manifest.map_assets.base_pmtiles)
      .buildingTiles(
        manifest.map_assets.buildings_pmtiles
          ? { archiveURL: manifest.map_assets.buildings_pmtiles }
          : null,
      )
      .modelArchive(null);

    ImmersiveMap.create({
      container: el,
      camera: { center: manifest.center, zoom: manifest.map_assets.zoom || 15, pitch: topDown ? 0.05 : 0.85 },
      settings,
    })
      .then((m) => {
        if (disposed) {
          m.destroy();
          return;
        }
        mapRef.current = m;
        setMapReady(true);
        m.layers.onSourceFailed = (_name, err) => {
          console.warn('ImmersiveMap layer source error:', _name, err);
        };
      })
      .catch(() => {
        if (!disposed) {
          onWebGPUUnavailable('WebGPU 3D unavailable. Switched to interactive 2D projected map and journey table.');
        }
      });

    return () => {
      disposed = true;
      setMapReady(false);
      mapRef.current?.destroy();
      mapRef.current = null;
    };
  }, [centerKey, archiveKey]);

  // Toggle pitch cleanly without unmounting map
  useEffect(() => {
    const m = mapRef.current;
    if (!m || !mapReady) return;
    const cur = m.camera.currentCameraPosition();
    if (!cur) return;
    m.camera.setCameraAngleTarget(0, topDown ? 0.04 : 0.85);
  }, [topDown, mapReady]);

  // Click picking via camera.coordinateAt (rejects null sky coordinates!)
  const handleClick = (ev: React.MouseEvent<HTMLDivElement>) => {
    const m = mapRef.current;
    const el = containerRef.current;
    if (!m || !el) return;
    const rect = el.getBoundingClientRect();
    const coord = m.camera.coordinateAt({ x: ev.clientX - rect.left, y: ev.clientY - rect.top });
    if (!coord) return; // Reject sky/horizon clicks
    onCoordinatePick([coord.longitude, coord.latitude]);
  };

  // Sync ordered vector layers on every state/mask/clock update
  useEffect(() => {
    const m = mapRef.current;
    if (!m || !mapReady || !features) return;

    const layers: any[] = [];
    const register = (source: string, collection: any, revTag: string) => {
      const json = JSON.stringify(collection);
      m.layers.register(source, { identity: `${revTag}:${json.length}:${json.slice(0, 60)}:${json.slice(-40)}`, geoJSON: new TextEncoder().encode(json) });
    };

    const closedSet = new Set<string>();
    if (phase !== 'baseline' && maskSummary) {
      for (const id of maskSummary.closed_walk_segment_ids) closedSet.add(id);
      for (const id of maskSummary.closed_bus_segment_ids) closedSet.add(id);
    }

    // 1. Flood polygons
    if (phase !== 'baseline' && maskSummary?.flood_polygons.length) {
      register(
        'flood',
        {
          type: 'FeatureCollection',
          features: maskSummary.flood_polygons.map((fp, i) => ({
            type: 'Feature',
            id: i + 1,
            properties: {},
            geometry: { type: 'Polygon', coordinates: [fp.polygon] },
          })),
        },
        phase,
      );
      layers.push({ source: 'flood', polygonStyle: { fillColor: COLORS.flood, strokeColor: [0.08, 0.3, 0.78, 1], strokeWidthPoints: 2 } });
    }

    // 2. Draft flood polygon while drawing
    if (editMode === 'flood' && draftPolygon.length >= 2) {
      const isClosed = draftPolygon.length >= 3;
      register(
        'draft_flood',
        {
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              properties: {},
              geometry: isClosed
                ? { type: 'Polygon', coordinates: [[...draftPolygon, draftPolygon[0]]] }
                : { type: 'LineString', coordinates: draftPolygon },
            },
          ],
        },
        `draft-${draftPolygon.length}`,
      );
      layers.push({
        source: 'draft_flood',
        polygonStyle: { fillColor: [0.15, 0.55, 0.92, 0.25], strokeColor: COLORS.shuttle, strokeWidthPoints: 2.5 },
        polylineStyle: { color: COLORS.shuttle, widthPoints: 3 },
      });
    }

    // 3. Open vs closed network segments
    const segs = features.features.filter((f) => f.geometry.type === 'LineString' && f.properties.is_primary_direction);
    const openFeats = segs.filter((f) => {
      const sid = String(f.id || f.properties.id);
      const bid = f.properties.bridge_id as string | null;
      return !(closedSet.has(sid) || (phase !== 'baseline' && bid && maskSummary?.closed_bridge_ids.includes(bid)));
    });
    const closedFeats = segs.filter((f) => !openFeats.includes(f));

    if (openFeats.length) {
      register('roads_open', { type: 'FeatureCollection', features: openFeats }, phase);
      layers.push({ source: 'roads_open', polylineStyle: { widthPoints: 5, color: COLORS.open } });
    }
    if (closedFeats.length) {
      register('roads_closed', { type: 'FeatureCollection', features: closedFeats }, phase);
      layers.push({ source: 'roads_closed', polylineStyle: { widthPoints: 7, color: COLORS.closed } });
    }

    // 4. Shuttles (active or preview)
    const shs = phase === 'recovered' ? activeShuttles : phase === 'disrupted' ? previewShuttles : [];
    if (shs.length) {
      register(
        'shuttles',
        {
          type: 'FeatureCollection',
          features: shs
            .filter((s) => s.outbound_coords?.length >= 2)
            .map((s) => ({
              type: 'Feature',
              properties: {},
              geometry: { type: 'LineString', coordinates: s.outbound_coords },
            })),
        },
        `${phase}-sh`,
      );
      layers.push({ source: 'shuttles', polylineStyle: { widthPoints: 6.5, color: COLORS.shuttle } });
    }

    // 5. Selected journey highlight
    if (selectedJourney) {
      const jFeats = [...selectedJourney.outbound_legs, ...selectedJourney.return_legs]
        .filter((lg) => lg.coords && lg.coords.length >= 2)
        .map((lg) => ({
          type: 'Feature',
          properties: {},
          geometry: { type: 'LineString', coordinates: lg.coords },
        }));
      if (jFeats.length) {
        register('journey', { type: 'FeatureCollection', features: jFeats }, `${selectedJourney.origin_id}-${selectedJourney.service_type}`);
        layers.push({ source: 'journey', polylineStyle: { widthPoints: 8, color: COLORS.journey } });
      }
    }

    // 6. Stops & facilities
    const pts = features.features.filter((f) => f.geometry.type === 'Point');
    if (pts.length) {
      register('nodes', { type: 'FeatureCollection', features: pts }, 'pts');
      layers.push({
        source: 'nodes',
        pointStyle: { color: [0.09, 0.2, 0.22, 1], radiusPoints: 5, strokeColor: [1, 1, 1, 1], strokeWidthPoints: 1.5 },
      });
    }

    // 7. Moving marker on clock
    const vehicles = sampleJourneyVehicles(selectedJourney, clockSec);
    if (vehicles.length) {
      register(
        'vehicles',
        {
          type: 'FeatureCollection',
          features: vehicles.map((v) => ({
            type: 'Feature',
            properties: {},
            geometry: { type: 'Point', coordinates: v.coord },
          })),
        },
        `clk-${Math.round(clockSec)}`,
      );
      layers.push({
        source: 'vehicles',
        pointStyle: { color: COLORS.shuttle, radiusPoints: 8, strokeColor: [1, 1, 1, 1], strokeWidthPoints: 2.5 },
      });
    }

    m.layers.set(layers);
  }, [mapReady, features, maskSummary, phase, activeShuttles, previewShuttles, selectedJourney, editMode, draftPolygon, clockSec]);

  return (
    <div
      ref={containerRef}
      className={`map3d-container ${editMode === 'flood' ? 'cursor-crosshair' : ''}`}
      onClick={handleClick}
    />
  );
};
