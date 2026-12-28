import { useEffect, useMemo, useRef, useState } from 'react';
import type { GeoJSONSource, Map as MapLibreMap } from 'maplibre-gl';
import { Layers3, Navigation, Search, X } from 'lucide-react';
import type { NetworkLayerKey } from './networkData';
import type { LiveFeatureCollection, LiveManifest, LiveSnapshot } from './liveSimulationApi';

const EMPTY: any = { type: 'FeatureCollection', features: [] };
const LAYER_IDS: Partial<Record<NetworkLayerKey, string[]>> = {
  roads: ['rr-roads-line'], bridges: ['rr-bridges-line'], transit: ['rr-transit-line'],
  stops: ['rr-assets-stops'], hospitals: ['rr-assets-hospitals'], schools: ['rr-assets-schools'],
  markets: ['rr-assets-markets'], neighbourhoods: ['rr-assets-neighbourhoods'],
  flood: ['rr-flood-fill', 'rr-flood-outline'], recovery: ['rr-recovery-line'],
};

function createMapData(features: LiveFeatureCollection | null, snapshot: LiveSnapshot | null) {
  if (!features) return { roads: EMPTY, routes: EMPTY, assets: EMPTY, floods: EMPTY };
  const closedIds = new Set([...(snapshot?.mask_summary.closed_walk_segment_ids ?? []), ...(snapshot?.mask_summary.closed_bus_segment_ids ?? [])]);
  const closedBridges = new Set(snapshot?.mask_summary.closed_bridge_ids ?? []);
  const roads = features.features.filter((feature) => feature.geometry.type === 'LineString' && feature.properties.is_primary_direction !== false).map((feature) => ({
    ...feature,
    properties: { ...feature.properties, closed: closedIds.has(String(feature.properties.id)) || Boolean(feature.properties.bridge_id && closedBridges.has(String(feature.properties.bridge_id))) },
  }));
  const routes = (snapshot?.featured_routes ?? []).map((route: any, index) => ({
    type: 'Feature', id: `route-${route.route_id}-${index}`,
    properties: { name: route.route_name, route_id: route.route_id, id: route.route_id, feature_kind: 'route', status: route.status, is_shuttle: Boolean(route.is_shuttle), color: `#${String(route.route_color || '39845c').replace(/^#/, '')}` },
    geometry: { type: 'LineString', coordinates: route.coords },
  }));
  const assets = features.features.filter((feature) => feature.geometry.type === 'Point');
  const floods = (snapshot?.mask_summary.flood_polygons ?? []).filter((flood) => flood.polygon.length >= 3).map((flood, index) => ({
    type: 'Feature', id: `flood-${index}`, properties: { name: flood.label },
    geometry: { type: 'Polygon', coordinates: [[...flood.polygon, flood.polygon[0]]] },
  }));
  return {
    roads: { type: 'FeatureCollection', features: roads },
    routes: { type: 'FeatureCollection', features: routes },
    assets: { type: 'FeatureCollection', features: assets },
    floods: { type: 'FeatureCollection', features: floods },
  };
}

export function LiveNetworkMap({
  manifest, features, snapshot, large = false, layers = true, visibleLayers, onToggleLayer, onSelect, selectedName,
}: {
  manifest: LiveManifest | null;
  features: LiveFeatureCollection | null;
  snapshot: LiveSnapshot | null;
  large?: boolean;
  layers?: boolean;
  visibleLayers?: Record<NetworkLayerKey, boolean>;
  onToggleLayer?: (key: NetworkLayerKey, checked: boolean) => void;
  onSelect?: (name: string, id?: string, kind?: string) => void;
  selectedName?: string;
}) {
  const mapElement = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState('');
  const [showLayers, setShowLayers] = useState(false);
  const data = useMemo(() => createMapData(features, snapshot), [features, snapshot]);
  const layerState = visibleLayers ?? {
    roads: true, bridges: true, transit: true, stops: true, hospitals: true, schools: true,
    markets: true, neighbourhoods: true, flood: true, recovery: true,
  };

  useEffect(() => {
    if (selectedName === undefined) return;
    setSelected(selectedName);
    const feature = features?.features.find((item) => String(item.properties.name ?? '') === selectedName);
    if (!feature || !mapRef.current) return;
    const coords = feature.geometry.type === 'Point'
      ? feature.geometry.coordinates as [number, number]
      : (feature.geometry.coordinates as [number, number][])[0];
    mapRef.current.easeTo({ center: coords, zoom: 14, duration: 450 });
  }, [selectedName, features]);

  useEffect(() => {
    if (!mapElement.current || mapRef.current) return;
    let cancelled = false;
    let map: MapLibreMap | null = null;
    void import('maplibre-gl').then(({ default: maplibregl }) => {
      if (cancelled || !mapElement.current) return;
      map = new maplibregl.Map({
        container: mapElement.current,
        style: { version: 8, sources: {}, layers: [{ id: 'rr-background', type: 'background', paint: { 'background-color': '#edf4ee' } }] },
        center: manifest?.center ?? [73.83, 15.5], zoom: 12.8, attributionControl: false,
      });
      mapRef.current = map;
      map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-right');
      map.on('load', () => {
        if (cancelled || !map) return;
        map.addSource('rr-roads', { type: 'geojson', data: data.roads as any });
        map.addSource('rr-routes', { type: 'geojson', data: data.routes as any });
        map.addSource('rr-assets', { type: 'geojson', data: data.assets as any });
        map.addSource('rr-flood', { type: 'geojson', data: data.floods as any });
        map.addLayer({ id: 'rr-roads-line', type: 'line', source: 'rr-roads', filter: ['!=', ['get', 'feature_kind'], 'bridge'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['case', ['==', ['get', 'closed'], true], '#c95550', ['==', ['get', 'kind'], 'steps'], '#b28b61', '#37865c'], 'line-width': ['interpolate', ['linear'], ['zoom'], 11, 0.8, 15, 3], 'line-opacity': 0.9 } });
        map.addLayer({ id: 'rr-bridges-line', type: 'line', source: 'rr-roads', filter: ['==', ['get', 'feature_kind'], 'bridge'], layout: { 'line-cap': 'round' }, paint: { 'line-color': ['case', ['==', ['get', 'closed'], true], '#c95550', '#43835a'], 'line-width': ['interpolate', ['linear'], ['zoom'], 11, 2, 15, 5] } });
        map.addLayer({ id: 'rr-transit-line', type: 'line', source: 'rr-routes', filter: ['!=', ['get', 'is_shuttle'], true], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['case', ['==', ['get', 'status'], 'suspended'], '#c95550', ['get', 'color']], 'line-width': 3.5, 'line-opacity': 0.9 } });
        map.addLayer({ id: 'rr-recovery-line', type: 'line', source: 'rr-routes', filter: ['==', ['get', 'is_shuttle'], true], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#d58b30', 'line-width': 4.5, 'line-dasharray': [3, 2] } });
        map.addLayer({ id: 'rr-flood-fill', type: 'fill', source: 'rr-flood', paint: { 'fill-color': '#4b9fd0', 'fill-opacity': 0.23 } });
        map.addLayer({ id: 'rr-flood-outline', type: 'line', source: 'rr-flood', paint: { 'line-color': '#287fb0', 'line-width': 2, 'line-dasharray': [4, 3] } });
        map.addLayer({ id: 'rr-asset-selected', type: 'circle', source: 'rr-assets', filter: ['==', ['get', 'name'], ''], paint: { 'circle-radius': 12, 'circle-color': 'rgba(46, 125, 74, 0.18)', 'circle-stroke-color': '#2e7d4a', 'circle-stroke-width': 2 } });
        map.addLayer({ id: 'rr-assets-hospitals', type: 'circle', source: 'rr-assets', filter: ['in', ['get', 'service_type'], ['literal', ['hospital', 'clinic']]], paint: { 'circle-radius': 6, 'circle-color': '#c94f49', 'circle-stroke-color': '#fff', 'circle-stroke-width': 1.5 } });
        map.addLayer({ id: 'rr-assets-schools', type: 'circle', source: 'rr-assets', filter: ['==', ['get', 'service_type'], 'school'], paint: { 'circle-radius': 5, 'circle-color': '#528cba', 'circle-stroke-color': '#fff', 'circle-stroke-width': 1.5 } });
        map.addLayer({ id: 'rr-assets-markets', type: 'circle', source: 'rr-assets', filter: ['==', ['get', 'service_type'], 'market'], paint: { 'circle-radius': 4.5, 'circle-color': '#428558', 'circle-stroke-color': '#fff', 'circle-stroke-width': 1.25 } });
        map.addLayer({ id: 'rr-assets-stops', type: 'circle', source: 'rr-assets', filter: ['==', ['get', 'feature_kind'], 'stop'], paint: { 'circle-radius': 2.7, 'circle-color': '#d49438', 'circle-stroke-color': '#fff', 'circle-stroke-width': 0.8 } });
        map.addLayer({ id: 'rr-assets-neighbourhoods', type: 'symbol', source: 'rr-assets', filter: ['==', ['get', 'feature_kind'], 'origin'], layout: { 'text-field': ['get', 'name'], 'text-size': 10, 'text-offset': [0, 1.1], 'text-allow-overlap': false }, paint: { 'text-color': '#35523f', 'text-halo-color': '#f5faf5', 'text-halo-width': 1.4 } });
        for (const layerId of ['rr-roads-line', 'rr-bridges-line', 'rr-transit-line', 'rr-recovery-line', 'rr-assets-hospitals', 'rr-assets-schools', 'rr-assets-markets', 'rr-assets-stops', 'rr-assets-neighbourhoods']) {
          map.on('mouseenter', layerId, () => { if (map) map.getCanvas().style.cursor = 'pointer'; });
          map.on('mouseleave', layerId, () => { if (map) map.getCanvas().style.cursor = ''; });
          map.on('click', layerId, (event) => {
            const feature = event.features?.[0];
            const name = feature?.properties?.name as string | undefined;
            if (name) {
              const kind = String(feature?.properties?.feature_kind ?? '');
              const id = String(kind === 'bridge' ? feature?.properties?.bridge_id ?? feature?.properties?.id : feature?.properties?.id ?? feature?.id ?? '');
              setSelected(name); onSelect?.(name, id, kind);
            }
          });
        }
        setLoaded(true);
      });
    });
    return () => { cancelled = true; setLoaded(false); map?.remove(); mapRef.current = null; };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !loaded) return;
    (map.getSource('rr-roads') as GeoJSONSource | undefined)?.setData(data.roads as any);
    (map.getSource('rr-routes') as GeoJSONSource | undefined)?.setData(data.routes as any);
    (map.getSource('rr-assets') as GeoJSONSource | undefined)?.setData(data.assets as any);
    (map.getSource('rr-flood') as GeoJSONSource | undefined)?.setData(data.floods as any);
    if (manifest) map.easeTo({ center: manifest.center, zoom: 12.8, duration: 300 });
  }, [data, loaded, manifest]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !loaded) return;
    for (const [key, ids] of Object.entries(LAYER_IDS) as [NetworkLayerKey, string[]][]) {
      for (const id of ids) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', layerState[key] ? 'visible' : 'none');
    }
  }, [layerState, loaded]);

  useEffect(() => {
    const map = mapRef.current;
    if (map?.getLayer('rr-asset-selected')) map.setFilter('rr-asset-selected', ['==', ['get', 'name'], selected]);
  }, [selected, loaded]);

  const search = () => {
    const match = features?.features.find((feature) => String(feature.properties.name ?? '').toLowerCase().includes(query.trim().toLowerCase()));
    if (!match) return;
    const coords = match.geometry.type === 'Point' ? match.geometry.coordinates as [number, number] : (match.geometry.coordinates as [number, number][])[0];
    setSelected(String(match.properties.name));
    const kind = String(match.properties.feature_kind ?? '');
    const id = String(kind === 'bridge' ? match.properties.bridge_id ?? match.properties.id : match.properties.id ?? match.id ?? '');
    onSelect?.(String(match.properties.name), id, kind);
    mapRef.current?.flyTo({ center: coords, zoom: 14, duration: 500 });
  };
  const selectedFeature = features?.features.find((feature) => String(feature.properties.name ?? '') === selected);
  const resetView = () => mapRef.current?.flyTo({ center: manifest?.center ?? [73.83, 15.5], zoom: 12.8, duration: 450 });

  return <div className={`map-wrap ${large ? 'map-large' : ''}`}>
    <div ref={mapElement} className="maplibre" />
    <div className="map-search"><Search size={14}/><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={`Search ${manifest?.name ?? 'city network'}`} onKeyDown={(event) => event.key === 'Enter' && search()} /></div>
    {layers && <div className="map-tools"><button title="Layers" className="icon-button" onClick={() => setShowLayers(!showLayers)}><Layers3 size={15}/></button><button title="Reset view" className="icon-button" onClick={resetView}><Navigation size={14}/></button></div>}
    {layers && showLayers && <div className="layer-flyout">{(Object.keys(LAYER_IDS) as NetworkLayerKey[]).map((key) => <label key={key}><input type="checkbox" checked={layerState[key]} onChange={(event) => onToggleLayer?.(key, event.target.checked)}/>{key[0].toUpperCase() + key.slice(1)}</label>)}</div>}
    {selected && <div className="map-popup"><button className="popup-close" aria-label="Close popup" onClick={() => setSelected('')}><X size={14}/></button><span className="eyebrow">{String(selectedFeature?.properties.feature_kind ?? 'NETWORK ASSET').toUpperCase()}</span><strong>{selected}</strong><small>{selectedFeature?.properties.service_type ?? selectedFeature?.properties.kind ?? manifest?.name ?? 'Live city network'} · simulation dataset</small></div>}
    {layers && <div className="map-legend"><b>Shared scenario status</b><span><i className="dot green"/>Active</span><span><i className="dot red"/>Blocked</span><span><i className="dot orange"/>Recovery</span><span><i className="dot blue"/>Flood</span><span><i className="dot yellow"/>Transit</span></div>}
    <div className="map-credit">{manifest?.name ?? 'RouteRelief'} · backend network and scenario</div>
  </div>;
}
