import { createContext, lazy, Suspense, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import 'maplibre-gl/dist/maplibre-gl.css';
import { horizonDestinationUri, supportsAndroidNavigationHandoff } from './horizonMaps';
import type { LiveWorkspacePage } from './LiveWorkspacePages';
import { liveSimulationApi, type LiveFeatureCollection, type LiveManifest, type LiveScenario, type LiveSnapshot } from './liveSimulationApi';
import {
  ASSETS_GEOJSON, BRIDGES_GEOJSON, createAssetMarkerImage, DEFAULT_NETWORK_LAYERS, findNetworkAsset,
  FLOOD_GEOJSON, LAYER_CONTROLS, LAYER_ID_MAP, NEIGHBOURHOOD_ZONES_GEOJSON, NETWORK_ASSETS,
  NETWORK_CENTER, NETWORK_ZOOM, type NetworkLayerKey, RECOVERY_GEOJSON, ROADS_GEOJSON, TONE_HEX, TRANSIT_GEOJSON
} from './networkData';
import {
  Activity, AlertTriangle, ArrowDownRight, ArrowLeft, ArrowRight, ArrowUpRight, BarChart3, Bell,
  Bike, Bus, Check, ChevronDown, ChevronRight, CircleHelp, Clock3, CloudRain, Download, FileText,
  GitCompareArrows, Hospital, Layers3, Map as MapIcon, MapPin, Menu, Minus, Navigation, Plus,
  Moon, Route, Search, Shield, SlidersHorizontal, Sun, TrainFront, Trash2, Undo2, Users, X, Zap, GripVertical, MoveUp, MoveDown
} from 'lucide-react';

type Page = 'landing'|'home'|'network'|'simulator'|'impact'|'journey'|'recovery'|'compare'|'stress'|'intelligence'|'reports'|'data'|'settings';
const isHomePage = (page: Page) => page === 'home';
const isLegacyPage = (current: Page, target: Page) => current === target;
const NAV: { id: Page; label: string; icon: typeof MapIcon; group?: string }[] = [
  {id:'home',label:'Overview',icon:Activity}, {id:'network',label:'City network',icon:MapIcon},
  {id:'simulator',label:'Disaster simulator',icon:CloudRain}, {id:'impact',label:'Impact analysis',icon:BarChart3},
  {id:'journey',label:'Journey planner',icon:Route}, {id:'recovery',label:'Recovery planner',icon:Bus},
  {id:'compare',label:'Plan comparison',icon:GitCompareArrows}, {id:'stress',label:'Stress testing',icon:Zap},
  {id:'intelligence',label:'Infrastructure',icon:Shield}, {id:'reports',label:'Reports',icon:FileText},
];
const chartData = [
  {time:'06:00',value:94},{time:'08:00',value:92},{time:'10:00',value:89},{time:'12:00',value:83},
  {time:'14:00',value:78},{time:'16:00',value:81},{time:'18:00',value:86},{time:'Now',value:88}
];
const TrendChart = lazy(()=>import('./TrendChart'));
const LiveNetworkMap = lazy(()=>import('./LiveNetworkMap').then((module)=>({default:module.LiveNetworkMap})));
const LiveWorkspacePages = lazy(()=>import('./LiveWorkspacePages').then((module)=>({default:module.LiveWorkspacePages})));
const LiveMapContext = createContext<{manifest:LiveManifest|null;features:LiveFeatureCollection|null;snapshot:LiveSnapshot|null}>({manifest:null,features:null,snapshot:null});
const CLICKABLE_ASSET_LAYERS = [
  'rr-assets-bridges',
  'rr-assets-hospitals',
  'rr-assets-stops',
  'rr-assets-schools',
  'rr-assets-markets',
  'rr-assets-neighbourhoods',
  'rr-bridges-line',
];

function LegacyMapPanel({
  large = false,
  layers = true,
  onSelect,
  visibleLayers,
  onToggleLayer,
  selectedName,
}: {
  large?: boolean;
  layers?: boolean;
  onSelect?: (x: string) => void;
  visibleLayers?: Record<NetworkLayerKey, boolean>;
  onToggleLayer?: (key: NetworkLayerKey, checked: boolean) => void;
  selectedName?: string;
}) {
  const mapRef = useRef<HTMLDivElement>(null), mapObj = useRef<maplibregl.Map | null>(null), onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const [internalLayer, setInternalLayer] = useState<Record<NetworkLayerKey, boolean>>(() => ({ ...DEFAULT_NETWORK_LAYERS }));
  const activeLayers = visibleLayers ?? internalLayer;
  const activeLayersRef = useRef(activeLayers);
  activeLayersRef.current = activeLayers;
  const [mapLoaded, setMapLoaded] = useState(false);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState('');
  const [full, setFull] = useState(false);
  const [layerMenu, setLayerMenu] = useState(false);

  const toggleLayer = (key: NetworkLayerKey, checked: boolean) => {
    if (onToggleLayer) onToggleLayer(key, checked);
    else setInternalLayer(v => ({ ...v, [key]: checked }));
  };

  useEffect(() => {
    if (selectedName === undefined) return;
    setSelected(selectedName);
    const asset = findNetworkAsset(selectedName);
    if (asset && mapObj.current) {
      mapObj.current.easeTo({ center: asset.coords, duration: 500 });
    }
  }, [selectedName]);

  useEffect(() => {
    if (!mapRef.current || mapObj.current) return;
    let cancelled = false;
    let map: import('maplibre-gl').Map | undefined;
    void import('maplibre-gl').then(({ default: maplibregl }) => {
      if (cancelled || !mapRef.current) return;
      map = new maplibregl.Map({
        container: mapRef.current,
        style: {
          version: 8,
          sources: {
            osm: {
              type: 'raster',
              tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
              tileSize: 256,
              attribution: '© OpenStreetMap contributors',
            },
          },
          layers: [{ id: 'osm', type: 'raster', source: 'osm' }],
        },
        center: NETWORK_CENTER,
        zoom: NETWORK_ZOOM,
        attributionControl: { compact: true },
      });
      map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-right');
      map.on('load', () => {
        if (cancelled || !map) return;

        const kinds: Array<'bridges' | 'hospitals' | 'stops' | 'schools' | 'markets' | 'neighbourhoods'> = [
          'bridges', 'hospitals', 'stops', 'schools', 'markets', 'neighbourhoods',
        ];
        for (const kind of kinds) {
          for (const [tone, hex] of Object.entries(TONE_HEX)) {
            const imgId = `rr-icon-${kind}-${tone}`;
            if (!map.hasImage(imgId)) {
              map.addImage(imgId, createAssetMarkerImage(kind, hex), { pixelRatio: 2 });
            }
          }
        }

        map.addSource('rr-neighbourhoods', { type: 'geojson', data: NEIGHBOURHOOD_ZONES_GEOJSON });
        map.addSource('rr-flood', { type: 'geojson', data: FLOOD_GEOJSON });
        map.addSource('rr-roads', { type: 'geojson', data: ROADS_GEOJSON });
        map.addSource('rr-bridges', { type: 'geojson', data: BRIDGES_GEOJSON });
        map.addSource('rr-transit', { type: 'geojson', data: TRANSIT_GEOJSON });
        map.addSource('rr-recovery', { type: 'geojson', data: RECOVERY_GEOJSON });
        map.addSource('rr-assets', { type: 'geojson', data: ASSETS_GEOJSON });

        map.addLayer({
          id: 'rr-neighbourhoods-fill',
          type: 'fill',
          source: 'rr-neighbourhoods',
          paint: { 'fill-color': ['get', 'fill'], 'fill-opacity': 0.13 },
        });
        map.addLayer({
          id: 'rr-neighbourhoods-outline',
          type: 'line',
          source: 'rr-neighbourhoods',
          paint: { 'line-color': ['get', 'fill'], 'line-width': 1.6, 'line-dasharray': [4, 3], 'line-opacity': 0.55 },
        });
        map.addLayer({
          id: 'rr-roads-casing',
          type: 'line',
          source: 'rr-roads',
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: { 'line-color': '#fffdf8', 'line-width': ['match', ['get', 'kind'], 'primary', 7.5, 5.5] },
        });
        map.addLayer({
          id: 'rr-roads-line',
          type: 'line',
          source: 'rr-roads',
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: { 'line-color': '#cec1a6', 'line-width': ['match', ['get', 'kind'], 'primary', 4.5, 3] },
        });
        map.addLayer({
          id: 'rr-flood-fill',
          type: 'fill',
          source: 'rr-flood',
          filter: ['==', ['geometry-type'], 'Polygon'],
          paint: { 'fill-color': '#cf513a', 'fill-opacity': 0.2 },
        });
        map.addLayer({
          id: 'rr-flood-outline',
          type: 'line',
          source: 'rr-flood',
          paint: { 'line-color': '#cf513a', 'line-width': 3.5, 'line-dasharray': [5, 4] },
        });
        map.addLayer({
          id: 'rr-transit-line',
          type: 'line',
          source: 'rr-transit',
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: { 'line-color': '#4e7a3a', 'line-width': 3.5, 'line-opacity': 0.9 },
        });
        map.addLayer({
          id: 'rr-recovery-line',
          type: 'line',
          source: 'rr-recovery',
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: { 'line-color': '#3f6fa1', 'line-width': 3.5, 'line-dasharray': [4, 3] },
        });
        map.addLayer({
          id: 'rr-bridges-line',
          type: 'line',
          source: 'rr-bridges',
          layout: { 'line-cap': 'round' },
          paint: { 'line-color': ['get', 'colorHex'], 'line-width': 7 },
        });
        map.addLayer({
          id: 'rr-asset-selected',
          type: 'circle',
          source: 'rr-assets',
          filter: ['==', ['get', 'name'], ''],
          paint: {
            'circle-radius': 17,
            'circle-color': 'rgba(78, 122, 58, 0.16)',
            'circle-stroke-width': 2.5,
            'circle-stroke-color': '#1e2124',
          },
        });

        for (const kind of kinds) {
          map.addLayer({
            id: `rr-assets-${kind}`,
            type: 'symbol',
            source: 'rr-assets',
            filter: ['==', ['get', 'layerKey'], kind],
            layout: {
              'icon-image': ['concat', `rr-icon-${kind}-`, ['get', 'tone']],
              'icon-size': 1,
              'icon-allow-overlap': true,
            },
          });
        }

        for (const layerId of CLICKABLE_ASSET_LAYERS) {
          map.on('mouseenter', layerId, () => { if (map) map.getCanvas().style.cursor = 'pointer'; });
          map.on('mouseleave', layerId, () => { if (map) map.getCanvas().style.cursor = ''; });
          map.on('click', layerId, e => {
            const name = e.features?.[0]?.properties?.name as string | undefined;
            if (!name) return;
            setSelected(name);
            onSelectRef.current?.(name);
          });
        }

        for (const [key, layerIds] of Object.entries(LAYER_ID_MAP) as [NetworkLayerKey, string[]][]) {
          const vis = activeLayersRef.current[key] ? 'visible' : 'none';
          for (const id of layerIds) {
            if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', vis);
          }
        }
        setMapLoaded(true);
      });
      mapObj.current = map;
    });
    return () => {
      cancelled = true;
      setMapLoaded(false);
      map?.remove();
      mapObj.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapObj.current;
    if (!map || !mapLoaded) return;
    for (const [key, layerIds] of Object.entries(LAYER_ID_MAP) as [NetworkLayerKey, string[]][]) {
      const vis = activeLayers[key] ? 'visible' : 'none';
      for (const id of layerIds) {
        if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', vis);
      }
    }
  }, [activeLayers, mapLoaded]);

  useEffect(() => {
    const map = mapObj.current;
    if (!map || !mapLoaded || !map.getLayer('rr-asset-selected')) return;
    map.setFilter('rr-asset-selected', ['==', ['get', 'name'], selected || '']);
  }, [selected, mapLoaded]);

  useEffect(() => {
    const id = window.setTimeout(() => mapObj.current?.resize(), 60);
    return () => window.clearTimeout(id);
  }, [full, large]);

  const handleMapSearch = () => {
    const match = findNetworkAsset(query);
    if (match) {
      if (!activeLayers[match.layerKey]) toggleLayer(match.layerKey, true);
      setSelected(match.name);
      onSelect?.(match.name);
      mapObj.current?.flyTo({ center: match.coords, zoom: 13.6, duration: 600 });
    } else {
      const fallback = query.trim() || 'Elm Park station';
      setSelected(fallback);
      onSelect?.(fallback);
    }
  };

  const popupAsset = findNetworkAsset(selected);

  return <div className={`map-wrap ${large ? 'map-large' : ''} ${full ? 'map-full' : ''}`}>
    <div ref={mapRef} className="maplibre" />
    <div className="map-search"><Search size={15}/><input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search asset or corridor" onKeyDown={e => e.key === 'Enter' && handleMapSearch()} /></div>
    {layers && <div className="map-tools"><button title="Layers" className="icon-button" onClick={() => setLayerMenu(!layerMenu)}><Layers3 size={16}/></button><button title="Fullscreen" className="icon-button" onClick={() => setFull(!full)}>{full ? <X size={16}/> : <Plus size={16}/>}</button><button title="Reset view" className="icon-button" onClick={() => mapObj.current?.flyTo({ center: NETWORK_CENTER, zoom: NETWORK_ZOOM })}><Navigation size={15}/></button></div>}
    {layerMenu && <div className="layer-flyout">{LAYER_CONTROLS.filter(c => ['roads', 'bridges', 'transit', 'hospitals', 'flood', 'recovery'].includes(c.key)).map(({ key, label }) => <label key={key}><input type="checkbox" checked={activeLayers[key]} onChange={e => toggleLayer(key, e.target.checked)} />{label}</label>)}</div>}
    {layers && <div className="map-legend"><b>Network status</b><span><i className="dot green"/>Operational</span><span><i className="dot yellow"/>Delayed</span><span><i className="dot orange"/>Disrupted</span><span><i className="dot red"/>Failed</span><span><i className="dot blue"/>Recovery route</span></div>}
    {selected && <div className="map-popup"><button className="popup-close" aria-label="Close popup" onClick={() => setSelected('')}><X size={14}/></button><span className="eyebrow">{popupAsset ? popupAsset.category.toUpperCase() : 'NETWORK ASSET'}</span><div className="popup-title-row"><strong>{selected}</strong>{popupAsset && <span className={`state-tag ${popupAsset.tone}`}>{popupAsset.status}</span>}</div><small>{popupAsset ? `${popupAsset.corridor} · Updated ${popupAsset.updated}` : 'Illustrative sample location'}</small><button className="text-link" onClick={() => onSelect?.(selected)}>Inspect details <ArrowRight size={13}/></button><HorizonAction destination={selected}/></div>}
    {layers && <div className="map-credit">Elm Park · illustrative GeoJSON network</div>}
  </div>;
}

function MapPanel(props: {large?:boolean;layers?:boolean;onSelect?:(name:string)=>void;visibleLayers?:Record<NetworkLayerKey,boolean>;onToggleLayer?:(key:NetworkLayerKey,checked:boolean)=>void;selectedName?:string}) {
  const live=useContext(LiveMapContext);
  return <Suspense fallback={<div className="chart-loading">Loading live network map…</div>}><LiveNetworkMap {...props} manifest={live.manifest} features={live.features} snapshot={live.snapshot}/></Suspense>;
}

export default function App(){
  const [page,setPage]=useState<Page>(()=>new URLSearchParams(window.location.search).has('scenario_id')?'network':'landing'); const [scenario,setScenario]=useState('Bridge 04 failure');
  const [dashboardTheme,setDashboardTheme]=useState<'light'|'dark'>(()=>window.localStorage.getItem('routerelief-dashboard-theme')==='dark'?'dark':'light');
  useEffect(()=>{window.localStorage.setItem('routerelief-dashboard-theme',dashboardTheme)},[dashboardTheme]);
  const [ran,setRan]=useState(false); const [plans,setPlans]=useState(false); const [notice,setNotice]=useState(''); const [undoAction,setUndoAction]=useState<null|(()=>void)>(null); const toastTimer=useRef<number|undefined>(undefined); const [selectedAsset,setSelectedAsset]=useState(()=>new URLSearchParams(window.location.search).get('selected_asset_name')??'');
  const [resources,setResources]=useState({buses:12,drivers:18,capacity:42,distance:8,hours:10,walk:600});
  const [failure,setFailure]=useState('Bridge failure'); const [severity,setSeverity]=useState('Major');
  const [search,setSearch]=useState('');
  const [liveManifest,setLiveManifest]=useState<LiveManifest|null>(null);
  const [liveFeatures,setLiveFeatures]=useState<LiveFeatureCollection|null>(null);
  const [liveScenario,setLiveScenario]=useState<LiveScenario|null>(null);
  const [liveSnapshot,setLiveSnapshot]=useState<LiveSnapshot|null>(null);
  const [liveBaseline,setLiveBaseline]=useState<LiveSnapshot|null>(null);
  const [liveFleetCount,setLiveFleetCount]=useState<number|null>(null);
  const [liveLoading,setLiveLoading]=useState(true);
  const [liveError,setLiveError]=useState('');
  const [lastSyncAt,setLastSyncAt]=useState<string|null>(null);
  const [selectedAssetId,setSelectedAssetId]=useState(()=>new URLSearchParams(window.location.search).get('selected_asset_id')??''); const [selectedAssetKind,setSelectedAssetKind]=useState(()=>new URLSearchParams(window.location.search).get('selected_asset_kind')??'');
  const [livePlan,setLivePlan]=useState<any>(null);
  const [livePlanBusy,setLivePlanBusy]=useState(false);
  const liveRef=useRef<{manifest:LiveManifest|null;scenario:LiveScenario|null;snapshot:LiveSnapshot|null}>({manifest:null,scenario:liveScenario,snapshot:liveSnapshot});
  liveRef.current={manifest:liveManifest,scenario:liveScenario,snapshot:liveSnapshot};
  const [networkLayers,setNetworkLayers]=useState<Record<NetworkLayerKey,boolean>>(()=>({...DEFAULT_NETWORK_LAYERS}));
  const toggleNetworkLayer=(key:NetworkLayerKey,checked:boolean)=>setNetworkLayers(v=>({...v,[key]:checked}));
  const selectedAssetInfo=useMemo(()=>findNetworkAsset(selectedAsset),[selectedAsset]);
  const [planOrder,setPlanOrder]=useState<string[]>([]); const [intelSort,setIntelSort]=useState<'criticality'|'name'>('criticality'); const [intelAscending,setIntelAscending]=useState(false);
  useEffect(()=>{const handler=(e:Event)=>toast((e as CustomEvent<string>).detail);window.addEventListener('rr-toast',handler);return()=>window.removeEventListener('rr-toast',handler)},[]);
  const go=(p:Page)=>{setPage(p);window.scrollTo({top:0,behavior:'smooth'});};
  const openNewSimulation=()=>{
    const simulationUrl=new URL(import.meta.env.VITE_SIMULATION_URL?.trim()||'http://127.0.0.1:8000/');
    const scenarioId=liveRef.current.scenario?.scenario_id;
    if(scenarioId)simulationUrl.searchParams.set('scenario_id',scenarioId);
    if(selectedAssetId)simulationUrl.searchParams.set('selected_asset_id',selectedAssetId);
    if(selectedAssetKind)simulationUrl.searchParams.set('selected_asset_kind',selectedAssetKind);
    if(selectedAsset)simulationUrl.searchParams.set('selected_asset_name',selectedAsset);
    window.location.assign(simulationUrl.toString());
  };
  useEffect(()=>{
    let cancelled=false;
    const boot=async()=>{
      setLiveLoading(true);setLiveError('');
      let recoveryNote='';
      try{
        const storedId=new URLSearchParams(window.location.search).get('scenario_id')||window.localStorage.getItem('routerelief-live-scenario');
        const [manifest,initialScenario]=await Promise.all([
          liveSimulationApi.getDataset(),
          storedId
            ? liveSimulationApi.getScenario(storedId).catch(()=>{window.localStorage.removeItem('routerelief-live-scenario');recoveryNote='The saved scenario was unavailable. Opened the active Panjim scenario.';return null;})
            : liveSimulationApi.getActiveScenario().then(res=>res.scenario).catch(()=>null),
        ]);
        const featuresPromise=liveSimulationApi.getFeatures(manifest.dataset_id);
        setResources(current=>({...current,buses:manifest.defaults.max_buses,drivers:manifest.defaults.max_drivers,capacity:manifest.defaults.bus_capacity,hours:manifest.defaults.max_bus_hours}));
        let scenario:LiveScenario|null=initialScenario&&initialScenario.dataset_id===manifest.dataset_id?initialScenario:null;
        if(!scenario){
          const active=await liveSimulationApi.getActiveScenario().then(res=>res.scenario).catch(()=>null);
          if(active&&active.dataset_id===manifest.dataset_id)scenario=active;
        }
        if(!scenario){
          const created=await liveSimulationApi.createScenario(manifest);
          scenario=await liveSimulationApi.getScenario(created.scenario_id);
        }
        window.localStorage.setItem('routerelief-live-scenario',scenario.scenario_id);
        const loadSnapshots=async(current:LiveScenario)=>{
          const latestId=current.latest_snapshot_id||current.baseline_snapshot_id;
          const [latest,baseline]=await Promise.all([
            latestId?liveSimulationApi.getSnapshot(latestId):Promise.resolve(null),
            current.baseline_snapshot_id&&current.baseline_snapshot_id!==latestId?liveSimulationApi.getSnapshot(current.baseline_snapshot_id):Promise.resolve(null),
          ]);
          return {latest,baseline:baseline??latest};
        };
        let snapshots:{latest:LiveSnapshot|null;baseline:LiveSnapshot|null};
        const fleetPromise=liveSimulationApi.getResponseFleet(manifest.dataset_id,scenario.scenario_id).catch(()=>null);
        try{snapshots=await loadSnapshots(scenario);}
        catch(error){
          const message=error instanceof Error?error.message:'';
          if(!message.includes('Snapshot payload file missing'))throw error;
          const created=await liveSimulationApi.createScenario(manifest);
          scenario=await liveSimulationApi.getScenario(created.scenario_id);
          window.localStorage.setItem('routerelief-live-scenario',scenario.scenario_id);
          snapshots=await loadSnapshots(scenario);
          recoveryNote='A saved snapshot was missing. A fresh Panjim scenario is ready.';
        }
        const [features,fleet]=await Promise.all([featuresPromise,fleetPromise]);
        if(cancelled)return;
        setLiveManifest(manifest);setLiveFeatures(features);setLiveScenario(scenario);setLiveSnapshot(snapshots.latest);setLiveBaseline(snapshots.baseline);
        setLiveFleetCount(fleet?.fleet.filter(vehicle=>vehicle.status==='available').length??fleet?.fleet.length??null);
        setLiveError('');if(recoveryNote)toast(recoveryNote);setLastSyncAt(new Date().toISOString());
      }catch(error){if(!cancelled)setLiveError(error instanceof Error?error.message:'Backend connection failed');}
      finally{if(!cancelled)setLiveLoading(false);}
    };
    void boot();
    return()=>{cancelled=true;};
  },[]);
  useEffect(()=>{
    if(!liveScenario)return;
    let cancelled=false;
    let inFlight=false;
    const refresh=async()=>{
      if(inFlight)return;
      inFlight=true;
      try{
        const next=await liveSimulationApi.getScenario(liveScenario.scenario_id);
        if(cancelled)return;
        setLiveScenario(next);
        if(next.latest_snapshot_id&&next.latest_snapshot_id!==liveRef.current.scenario?.latest_snapshot_id){
          const snapshot=await liveSimulationApi.getSnapshot(next.latest_snapshot_id);
          if(!cancelled)setLiveSnapshot(snapshot);
        }
        if(!cancelled){setLiveError('');setLastSyncAt(new Date().toISOString());}
      }catch(error){if(!cancelled)setLiveError(error instanceof Error?error.message:'Live refresh failed');}
      finally{inFlight=false;}
    };
    const timer=window.setInterval(()=>{if(document.visibilityState==='visible')void refresh();},6000);
    const focus=()=>{if(document.visibilityState==='visible')void refresh();};
    document.addEventListener('visibilitychange',focus);
    return()=>{cancelled=true;window.clearInterval(timer);document.removeEventListener('visibilitychange',focus);};
  },[liveScenario?.scenario_id]);
  const refreshLiveScenario=async()=>{
    const current=liveRef.current.scenario;
    if(!current)throw new Error('No active scenario is loaded yet.');
    const next=await liveSimulationApi.getScenario(current.scenario_id);setLiveScenario(next);
    const latestId=next.latest_snapshot_id||next.baseline_snapshot_id;
    if(latestId&&latestId!==liveRef.current.snapshot?.snapshot_id)setLiveSnapshot(await liveSimulationApi.getSnapshot(latestId));
    setLiveError('');setLastSyncAt(new Date().toISOString());
  };
  const selectLiveAsset=(name:string,id?:string,kind?:string)=>{
    setSelectedAsset(name);setSelectedAssetId(id??'');setSelectedAssetKind(kind??'');
    if(id&&liveScenario)window.localStorage.setItem('routerelief-selected-asset',JSON.stringify({scenarioId:liveScenario.scenario_id,id,name,kind,at:Date.now()}));
  };
  useEffect(()=>{
    const syncSelection=(raw:string|null)=>{if(!raw)return;try{const selection=JSON.parse(raw) as {scenarioId?:string;id?:string;name?:string;kind?:string};if(selection.scenarioId&&selection.scenarioId!==liveRef.current.scenario?.scenario_id)return;setSelectedAsset(selection.name??'');setSelectedAssetId(selection.id??'');setSelectedAssetKind(selection.kind??'');}catch{/* Ignore malformed cross-tab selection. */}};
    syncSelection(window.localStorage.getItem('routerelief-selected-asset'));
    const onStorage=(event:StorageEvent)=>{if(event.key==='routerelief-selected-asset')syncSelection(event.newValue);};window.addEventListener('storage',onStorage);return()=>window.removeEventListener('storage',onStorage);
  },[]);
  const generateLivePlan=async()=>{
    if(!liveSnapshot){toast('The live simulation snapshot is still loading.');return;}
    setLivePlanBusy(true);
    try{const result=await liveSimulationApi.createPlan(liveSnapshot.snapshot_id,{buses:resources.buses,drivers:resources.drivers,capacity:resources.capacity,hours:resources.hours});setLivePlan(result.plan);toast('Recovery options generated from the live Panjim simulation.');}
    catch(error){toast(`Recovery planning failed: ${error instanceof Error?error.message:'Backend error'}`);}
    finally{setLivePlanBusy(false);}
  };
  const toast=(s:string,undo?:()=>void)=>{setNotice(s);setUndoAction(()=>undo??(s==='Scenario reset.'?()=>{setRan(ran);setScenario(scenario)}:null));if(toastTimer.current)window.clearTimeout(toastTimer.current);toastTimer.current=window.setTimeout(()=>{setNotice('');setUndoAction(null)},4000)};
  const metricAdjustment=ran? -7:0;
  const updateResource=(key:keyof typeof resources,value:number)=>setResources(v=>({...v,[key]:value}));
  const liveTrendData=useMemo(()=>[
    ...(liveBaseline?[{time:'Baseline',value:liveBaseline.metrics.complete_pct}]:[]),
    ...(liveSnapshot?[{time:liveSnapshot.phase==='baseline'?'Current':'Now',value:liveSnapshot.metrics.complete_pct}]:[]),
  ],[liveBaseline,liveSnapshot]);
  const routePlans=useMemo<Array<{name:string;tag:string;buses:number;drivers:number;hours:number;connected:number;effect:number}>>(()=>livePlan?.options?.map((option:any)=>({
    name:option.candidate_names?.join(' + ')||(option.is_control?'Existing service':`Option ${option.rank??''}`),
    tag:option.is_control?'Current network':option.rank===1?'Best live result':'Alternative',
    buses:option.buses_used??0,drivers:option.drivers_used??0,hours:option.bus_hours??0,
    connected:option.metrics?.complete_served??0,effect:option.metrics?.complete_pct??0,
  }))??[],[livePlan]);
  const orderedPlans=useMemo(()=>[...routePlans].sort((a,b)=>{const ai=planOrder.indexOf(a.name),bi=planOrder.indexOf(b.name);return (ai<0?99:ai)-(bi<0?99:bi)}),[routePlans,planOrder]);
  const reorderPlan=(from:string,to:string)=>{if(from===to)return;const names=orderedPlans.map(p=>p.name);const a=names.indexOf(from),b=names.indexOf(to);if(a<0||b<0)return;names.splice(b,0,names.splice(a,1)[0]);setPlanOrder(names)};
  useEffect(()=>{if(page!=='recovery')return;const cards=[...document.querySelectorAll<HTMLElement>('.plan-card')];const getName=(card:HTMLElement)=>card.querySelector('.plan-name')?.textContent?.split(' Recommended')[0]?.trim()??'';for(const card of cards){card.draggable=true;card.ondragstart=e=>{e.dataTransfer?.setData('text/plain',getName(card));card.classList.add('is-dragging')};card.ondragend=()=>card.classList.remove('is-dragging');card.ondragover=e=>e.preventDefault();card.ondrop=e=>{e.preventDefault();reorderPlan(e.dataTransfer?.getData('text/plain')??'',getName(card))}};return()=>{for(const card of cards){card.ondragstart=null;card.ondragend=null;card.ondragover=null;card.ondrop=null;card.draggable=false}}},[page,orderedPlans]);
  const spotlight=(e:React.PointerEvent<HTMLDivElement>)=>{const panel=(e.target as HTMLElement).closest<HTMLElement>('[data-spotlight]');if(!panel)return;const r=panel.getBoundingClientRect();panel.style.setProperty('--spot-x',`${e.clientX-r.left}px`);panel.style.setProperty('--spot-y',`${e.clientY-r.top}px`)};

  if(page==='landing') return <Landing enter={()=>go('home')} />;
  return <LiveMapContext.Provider value={{manifest:liveManifest,features:liveFeatures,snapshot:liveSnapshot}}><div className="app-shell" data-dashboard-theme={dashboardTheme}>
    <a className="skip-link" href="#main">Skip to content</a>
    <div className="app-main" onPointerMove={spotlight}>
      <header className="topbar">
        <button className="dashboard-brand" onClick={()=>go('home')} aria-label="RouteRelief overview">
          <span className="brand-mark"><Route size={19}/></span>
          <span><b>RouteRelief</b><small>Mobility operations</small></span>
        </button>
        <div className="crumb">
          <span>{liveManifest?.name??'Connecting to live city'}</span>
          <ChevronRight size={14}/>
          <b>{NAV.find(n=>n.id===page)?.label??(page==='data'?'Data management':'Settings')}</b>
          <span className="top-sample">{liveError?'OFFLINE':liveLoading?'SYNCING':'LIVE DATA'}</span>
        </div>
        <div className="top-actions">
          <QuickSearch go={go}/>
          <span className="status-pill">
            <i className={liveError?'offline':''}/>
            {liveError?'Backend offline':liveLoading?'Syncing simulation':'Simulation connected'}
          </span>
          <button
            className="theme-toggle"
            type="button"
            aria-label={`Switch to ${dashboardTheme==='dark'?'light':'dark'} mode`}
            aria-pressed={dashboardTheme==='dark'}
            title={`Switch to ${dashboardTheme==='dark'?'light':'dark'} mode`}
            onClick={()=>setDashboardTheme(theme=>theme==='dark'?'light':'dark')}
          >
            {dashboardTheme==='dark'?<Sun size={15}/>:<Moon size={15}/>}
            <span>{dashboardTheme==='dark'?'Light':'Dark'}</span>
          </button>
          <button className="icon-button notif" title="Notifications" onClick={()=>toast(liveScenario?.events.length?`${liveScenario.events.length} active simulation events.`:'No active simulation events.')}><Bell size={17}/><i/></button>
          <button className="top-profile" onClick={()=>toast(`Dataset ${liveManifest?.dataset_id??'not connected'}`)}><span className="profile-avatar">RR</span><ChevronDown size={14}/></button>
          <button className="button button-primary top-new" disabled={!liveScenario} onClick={openNewSimulation} onPointerMove={magneticMove} onPointerLeave={magneticReset}><Plus size={16}/> New simulation</button>
        </div>
      </header>
      <PillTaskbar page={page} go={go}/>
      <main key={page} id="main" className="content">
        {isHomePage(page) ? <>
        {page==='home'&&<div className="home-dashboard">
          <section className="welcome-row"><div><div className="eyebrow">{liveManifest?.service_date??'CONNECTING TO SIMULATION'} <span className="sample-badge">{liveError?'BACKEND OFFLINE':liveLoading?'SYNCING':'LIVE SIMULATION'}</span></div><h1>Urban mobility<br className="mobile-break"/> operations.</h1><p className="welcome-sub">Live city network, disruptions and access metrics from the {liveManifest?.name??'RouteRelief simulation'}.</p>{liveManifest&&<small className="provenance-line">{liveManifest.is_synthetic?'Synthetic/estimated dataset':'Mapped source data'} · all incidents and response outcomes are simulated · {liveManifest.data_gaps?.length??0} known data gaps</small>}</div><button className="button button-outline" onClick={()=>liveSnapshot&&window.open(liveSimulationApi.reportUrl(liveSnapshot.snapshot_id,'pdf'),'_blank','noopener,noreferrer')} disabled={!liveSnapshot}><Download size={15}/> Export live report</button></section>
          <div className="scenario-strip"><span className="scenario-dot"/><div><small>ACTIVE BACKEND SCENARIO · REVISION {liveScenario?.revision??'—'}</small><b>{liveScenario?.name??(liveLoading?'Loading scenario…':'No active scenario')}</b></div><span className="scenario-update"><Clock3 size={13}/> {liveSnapshot?`${liveSnapshot.phase} · ${liveSnapshot.snapshot_id.slice(0,8)}${lastSyncAt?` · synced ${new Date(lastSyncAt).toLocaleTimeString()}`:''}`:liveError||'Waiting for backend'}</span><button className="text-link" onClick={openNewSimulation} disabled={!liveScenario}>Open simulation <ArrowRight size={14}/></button></div>
          <section className="metric-grid" aria-label="Key mobility indicators">
            <Metric title="Complete journeys" value={liveSnapshot?`${liveSnapshot.metrics.complete_pct}%`:'—'} detail={liveSnapshot?`${liveSnapshot.metrics.complete_served} of ${liveSnapshot.metrics.eligible_pairs} origin-service pairs`:'Waiting for live snapshot'} change={liveSnapshot?.phase==='baseline'?'Baseline access':`${liveSnapshot?.phase??'Live'} · revision ${liveSnapshot?.revision??'—'}`} tone={liveSnapshot&&liveSnapshot.metrics.complete_pct<70?'warn':'good'} icon={Activity}/>
            <Metric title="Isolated areas" value={liveSnapshot?String(liveSnapshot.metrics.isolated_zone_count):'—'} detail={liveSnapshot?'with no reachable essential service':'Calculated from the active scenario'} change={liveSnapshot?.metrics.isolated_zones.slice(0,2).join(', ')||'No fully isolated areas'} tone={liveSnapshot?.metrics.isolated_zone_count?'danger':'good'} icon={MapPin}/>
            <Metric title="Hospital journeys" value={liveSnapshot?`${liveSnapshot.metrics.by_service.hospital?.complete_served??0} / ${liveSnapshot.metrics.by_service.hospital?.eligible??0}`:'—'} detail="round trips reachable in the current snapshot" change={liveSnapshot?.metrics.by_service.hospital?.complete_pct!=null?`${liveSnapshot.metrics.by_service.hospital.complete_pct}% accessible`:'No hospital journey records'} tone="good" icon={Hospital}/>
            <Metric title="Active disruptions" value={String(liveScenario?.events.length??0)} detail="events applied to this shared scenario" change={liveScenario?.events.map(item=>String(item.event.label??item.event.target??item.event.kind)).slice(0,2).join(' · ')||'No active events'} tone={liveScenario?.events.length?'danger':'good'} icon={AlertTriangle}/>
            <Metric title="Response units" value={liveFleetCount===null?'—':String(liveFleetCount)} detail="hypothetical units currently available" change="Inventory from backend response service" tone="blue" icon={Bus}/>
          </section>
          <section className="overview-grid"><div className="panel map-card"><div className="panel-head"><div><span className="eyebrow">LIVE NETWORK · {liveManifest?.name??'PANJIM'}</span><h2>City at a glance</h2></div><button className="text-link" onClick={()=>go('network')}>Open city network <ArrowRight size={14}/></button></div><MapPanel onSelect={selectLiveAsset}/></div>
            <aside className="panel incident-panel" aria-label="Situation room"><div className="panel-head"><div><span className="eyebrow">BACKEND SCENARIO EVENTS</span><h2>Situation room</h2></div><span className="count-chip">{liveScenario?.events.length??0} active</span></div><div className="incident-list">{liveScenario?.events.length?liveScenario.events.slice(-3).reverse().map((stored,index)=>{const event=stored.event;const label=String(event.label??event.target??event.kind??'Scenario event');return <Incident key={stored.event_id??index} color={event.kind==='flood_polygon'?'blue':event.kind==='earthquake_debris'?'red':'orange'} badge={String(event.kind??'EVENT').replace(/_/g,' ').toUpperCase()} title={label} text={`${event.kind??'Disruption'} · live simulation revision ${liveScenario.revision}`} time={stored.created_at?new Date(stored.created_at).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'}):'Current'} onClick={openNewSimulation}/>;}):<div className="live-empty">{liveLoading?'Loading scenario events…':liveError||'No active disruptions. The map is showing the open baseline network.'}</div>}</div><div className="recommendation"><div className="rec-icon"><Zap size={15}/></div><div><span className="rec-label">LIVE SNAPSHOT</span><b>{liveSnapshot?.phase==='recovered'?'Recovery snapshot active':liveSnapshot?.phase==='disrupted'?'Disrupted network active':'Baseline network active'}</b><p>{liveSnapshot?`${liveSnapshot.metrics.complete_served} complete journeys across ${liveSnapshot.metrics.eligible_pairs} assessed pairs.`:'Live metrics will appear when the backend scenario is ready.'}</p><button className="text-link" onClick={openNewSimulation} disabled={!liveScenario}>Open shared simulation <ArrowRight size={13}/></button></div></div></aside>
          </section>
          <section className="lower-grid"><div className="panel trend-panel"><div className="panel-head"><div><span className="eyebrow">BACKEND SNAPSHOT</span><h2>Complete journey access</h2></div><div className="trend-controls"><span className="trend-legend"><i/> Accessible journeys</span><span className="tiny-select">{liveSnapshot?.phase??'Loading'} <ChevronDown size={13}/></span></div></div><div className="chart-wrap">{liveTrendData.length?<Suspense fallback={<div className="chart-loading">Loading live metrics…</div>}><TrendChart data={liveTrendData}/></Suspense>:<div className="chart-loading">Waiting for the backend snapshot…</div>}</div></div>
            <div className="panel activity-panel"><div className="panel-head"><div><span className="eyebrow">LIVE SCENARIO LOG</span><h2>Recent activity</h2></div><button className="text-link" onClick={openNewSimulation} disabled={!liveScenario}>Open log <ArrowRight size={13}/></button></div><div className="activity-list"><ActivityItem icon={MapIcon} status={liveLoading?'Loading':'Synced'} tone="good" title={liveManifest?.name??'Backend dataset'} detail={liveFeatures?`${liveManifest?.counts.segments??liveFeatures.features.length} network features loaded`:'Waiting for backend features'} time={liveManifest?.service_date??'—'}/>{liveScenario?.events.slice(-2).reverse().map((stored,index)=><ActivityItem key={stored.event_id??index} icon={stored.event.kind==='flood_polygon'?CloudRain:AlertTriangle} status="Applied" tone="info" title={String(stored.event.label??stored.event.target??stored.event.kind)} detail={`Shared scenario revision ${liveScenario.revision}`} time={stored.created_at?new Date(stored.created_at).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'}):'Now'}/>)}{!liveScenario?.events.length&&<ActivityItem icon={Activity} status="Baseline" tone="neutral" title="No disruptions applied" detail="Changes made in the simulation will appear here." time="Current"/>}</div></div></section>
          <section className="cta-ribbon"><div className="cta-symbol"><Route size={23}/></div><div><span className="eyebrow">READY TO PLAN A RESPONSE?</span><h2>Turn disruption into a route forward.</h2></div><button className="button button-dark" onClick={()=>go('recovery')}>Build recovery plan <ArrowRight size={15}/></button></section>
        </div>}
        {isLegacyPage(page,'network')&&<div className="network-page"><PageFrame eyebrow="CITY NETWORK · ILLUSTRATIVE SAMPLE" title="A living map of the network." desc="Inspect roads, transit corridors, disruption zones and essential services across the Elm Park sample region." action={<button className="button button-outline" onClick={()=>{setNetworkLayers({...DEFAULT_NETWORK_LAYERS});toast('Map layers reset to default visibility.')}}><Layers3 size={15}/> Reset layers</button>}><div className="network-layout"><div className="network-sidebar"><div className="panel layer-panel"><div className="panel-head"><div><span className="eyebrow">LAYER CONTROLS</span><h2>Map layers</h2></div><button className="text-link" onClick={()=>{const allOn=Object.values(networkLayers).every(Boolean);const next=Object.fromEntries(LAYER_CONTROLS.map(c=>[c.key,!allOn])) as Record<NetworkLayerKey,boolean>;setNetworkLayers(next)}}>{Object.values(networkLayers).every(Boolean)?'Hide all':'Show all'}</button></div>{LAYER_CONTROLS.map(c=><label className="layer-row" key={c.key}><span className={`layer-swatch swatch-shape-${c.shape??'line'}`} style={{background:c.swatch}}/><span>{c.label}</span><input type="checkbox" checked={networkLayers[c.key]} onChange={e=>toggleNetworkLayer(c.key,e.target.checked)}/></label>)}</div><div className="panel network-summary-panel"><div className="panel-head"><div><span className="eyebrow">STATUS &amp; SEVERITY</span><h2>Network summary</h2></div><span className="sample-badge">SAMPLE</span></div><div className="network-kpis"><div><small>Connectivity</small><b>{ran?'81%':'88%'}</b></div><div><small>Disruptions</small><b className="danger-text">{ran?'2 Critical':'1 Critical'}</b></div><div><small>Affected areas</small><b>{ran?'4':'2'}</b></div></div><div className="network-affected-head"><span>KEY MONITORED ASSETS</span><small>{NETWORK_ASSETS.length} total</small></div><div className="network-asset-list">{NETWORK_ASSETS.slice(0,6).map(asset=><button key={asset.id} className={`network-asset-chip ${selectedAsset===asset.name?'active':''}`} onClick={()=>{if(!networkLayers[asset.layerKey])toggleNetworkLayer(asset.layerKey,true);setSelectedAsset(asset.name)}}><span><i className={`dot ${asset.tone}`}/><b>{asset.name}</b><small>{asset.category} · {asset.corridor}</small></span><span className={`state-tag ${asset.tone}`}>{asset.status}</span></button>)}</div></div></div><div className="panel network-map"><MapPanel large visibleLayers={networkLayers} onToggleLayer={toggleNetworkLayer} selectedName={selectedAsset} onSelect={setSelectedAsset}/>{selectedAsset&&<div className="asset-detail"><button className="popup-close" aria-label="Close asset details" onClick={()=>setSelectedAsset('')}><X size={15}/></button><span className="eyebrow">{selectedAssetInfo?selectedAssetInfo.category.toUpperCase():'SELECTED ASSET'}</span><h3>{selectedAsset}</h3>{selectedAssetInfo?<>
          <p>Condition <span className={`state-tag ${selectedAssetInfo.tone}`}>{selectedAssetInfo.status}</span></p>
          <p>Severity <b className={selectedAssetInfo.tone==='red'?'danger-text':''}>{selectedAssetInfo.severity}</b></p>
          <p>Importance <b>{selectedAssetInfo.importance}/100</b></p>
          <p>Areas served <b>{selectedAssetInfo.neighbourhoodsServed}</b></p>
          <div className="asset-note">{selectedAssetInfo.note}</div>
        </>:<>
          <p>Condition <b className="green-text">Sample lookup</b></p>
          <div className="asset-note">Custom search target in the Elm Park sample workspace.</div>
        </>}<div className="asset-actions"><button className="button button-small" onClick={()=>go('intelligence')}>View intelligence</button><button className="text-link" onClick={()=>go('simulator')}>Simulate <ArrowRight size={12}/></button></div></div>}</div></div></PageFrame></div>}
        {isLegacyPage(page,'simulator')&&<PageFrame eyebrow="DISASTER SIMULATOR" title="Make a scenario. See what changes." desc="Model an incident on the city network and understand its impact before it happens." action={<span className="sample-badge">SAMPLE DATA</span>}><div className="sim-layout"><div className="panel sim-config"><div className="panel-head"><h2>Scenario setup</h2><button className="text-link" onClick={()=>{setRan(false);setScenario('Bridge 04 failure');toast('Scenario reset.')}}><Undo2 size={14}/> Reset</button></div><label className="field-label">Scenario name<input value={scenario} onChange={e=>setScenario(e.target.value)} /></label><label className="field-label">Failure type<select value={failure} onChange={e=>setFailure(e.target.value)}>{['Bridge failure','Road closure','Bus route suspended','Urban flooding','Multiple failures'].map(x=><option key={x}>{x}</option>)}</select></label><label className="field-label">Severity<select value={severity} onChange={e=>setSeverity(e.target.value)}><option>Minor</option><option>Major</option><option>Critical</option></select></label><label className="field-label">Description<textarea defaultValue="River crossing unavailable due to structural damage. Assess access to Linden quarter and nearby services." rows={3}/></label><div className="sub-label">QUICK SCENARIOS</div><div className="preset-row">{['Bridge failure','Urban flooding','Transit disruption','Combined disaster'].map((x,i)=><button className={`preset-chip ${failure===x?'selected':''}`} onClick={()=>{setFailure(x);setScenario(x);setRan(false)}} key={x}>{i===0?<AlertTriangle size={14}/>:i===1?<CloudRain size={14}/>:<Bus size={14}/>} {x}</button>)}</div><button className="button button-primary run-button" onClick={()=>{setRan(true);setScenario(scenario||failure);toast('Impact analysis updated with sample network data.')}}><Activity size={16}/> Run impact analysis <ArrowRight size={16}/></button><p className="form-note">Uses local sample network data. No external systems are changed.</p></div><div className="panel sim-map"><div className="panel-head"><div><span className="eyebrow">SELECT AFFECTED INFRASTRUCTURE</span><h2>Elm Park network</h2></div><span className="small-status">{ran?'Analysis complete':'Ready to simulate'}</span></div><MapPanel large onSelect={setSelectedAsset}/><div className="map-instructions"><MapPin size={15}/> Select an asset on the map to apply this failure. <button onClick={()=>{setSelectedAsset('Bridge 04');toast('Bridge 04 marked for failure.')}}>Select Bridge 04</button></div>{ran&&<div className="result-inline"><Check size={16}/><span><b>Analysis complete</b> · 2 neighbourhoods have limited access and 1 hospital connection is at risk.</span><button onClick={()=>go('impact')}>View impact <ArrowRight size={13}/></button></div>}</div></div></PageFrame>}
        {isLegacyPage(page,'impact')&&<PageFrame eyebrow="IMPACT ANALYSIS" title="Understand who is affected." desc={`The practical impact of ${scenario}. Every figure below is based on sample city data.`} action={<button className="button button-outline" onClick={()=>go('simulator')}>Edit scenario <ArrowRight size={14}/></button>}><div className="metric-grid impact-metrics"><Metric title="Affected neighbourhoods" value={ran?'4':'2'} detail="of 12 in the region" change="2 with limited access" tone="warn" icon={MapPin}/><Metric title="Remaining connectivity" value={`${88+metricAdjustment}%`} detail="network links operational" change="6% below baseline" tone="danger" icon={Activity}/><Metric title="Hospital access" value={ran?'5 / 6':'6 / 6'} detail="reachable within 20 min" change="1 site at risk" tone="warn" icon={Hospital}/><Metric title="Added journey time" value={ran?'+18':'+12'} detail="minutes average delay" change="on affected journeys" tone="blue" icon={Clock3}/></div><div className="overview-grid impact-grid"><div className="panel map-card"><div className="panel-head"><div><span className="eyebrow">ACCESSIBILITY OVERVIEW</span><h2>Where access is changing</h2></div><span className="tiny-select">By neighbourhood <ChevronDown size={13}/></span></div><MapPanel onSelect={setSelectedAsset}/></div><div className="panel table-panel"><div className="panel-head"><div><span className="eyebrow">ACCESS STATUS</span><h2>Neighbourhoods</h2></div></div>{[['Linden quarter','Partial access','orange','Hospital access at risk'],['Riverside north','Inaccessible','red','No route to market'],['Old Town','Accessible','green','All services reachable'],['Elm Park central','Accessible','green','All services reachable']].map(r=><button className="neighbour-row" key={r[0]} onClick={()=>toast(`${r[0]}: ${r[3]}.`)}><span><i className={`dot ${r[2]}`}/><b>{r[0]}</b><small>{r[3]}</small></span><span className={`state-tag ${r[2]}`}>{r[1]}</span></button>)}</div></div><div className="panel critical-panel"><div className="panel-head"><div><span className="eyebrow">FAILURE RANKING</span><h2>Critical infrastructure</h2></div><button className="text-link" onClick={()=>go('intelligence')}>Open intelligence <ArrowRight size={13}/></button></div><div className="rank-list"><Rank n="01" name="Bridge 04 · River crossing" sub="6 neighbourhoods · 1 hospital" score="94"/><Rank n="02" name="Linden interchange" sub="4 neighbourhoods · 2 schools" score="81"/><Rank n="03" name="Route 7 · North corridor" sub="3 neighbourhoods · 1 market" score="68"/></div></div></PageFrame>}
        {isLegacyPage(page,'journey')&&<PageFrame eyebrow="JOURNEY PLANNER" title="Can everyone get there and back?" desc="Find practical journeys across walking, buses and temporary shuttles." action={<span className="sample-badge">SAMPLE DATA</span>}><div className="journey-layout"><div className="panel journey-form"><div className="panel-head"><h2>Plan a journey</h2><button className="text-link" onClick={()=>{setSearch('');toast('Journey fields cleared.')}}>Clear</button></div><label className="field-label">Starting location<div className="input-icon"><MapPin size={16}/><input defaultValue="Elm Park station" /></div></label><label className="field-label">Destination<div className="input-icon"><MapPin size={16}/><input defaultValue="St Anne’s Hospital" /></div></label><div className="field-split"><label className="field-label">Depart<input type="time" defaultValue="09:00" /></label><label className="field-label">Return<input type="time" defaultValue="17:30" /></label></div><div className="sub-label">PREFERENCES</div><label className="check-row"><input type="checkbox" defaultChecked/> Include temporary shuttles</label><label className="check-row"><input type="checkbox" defaultChecked/> Show round-trip availability</label><label className="check-row"><input type="checkbox"/> Avoid stairs</label><button className="button button-primary full-button" onClick={()=>toast('Routes refreshed using current sample disruptions.')}><Search size={15}/> Find journeys</button></div><div className="journey-results"><div className="panel journey-map"><MapPanel large layers={false}/></div><div className="journey-heading"><h2>3 ways to get there</h2><span>Updated with current disruptions</span></div><RouteCard time="28 min" walk="420 m" transfers="1 transfer" wait="4 min wait" label="Fastest" mode="Bus 12 · Walk · Shuttle S2" tone="green"/><RouteCard time="36 min" walk="610 m" transfers="Direct shuttle" wait="8 min wait" label="Reliable return" mode="Shuttle S2 · Elm Park station" tone="blue"/><RouteCard time="22 min" walk="1.4 km" transfers="No transfers" wait="—" label="Outbound only" mode="Walk · Bus 12" tone="orange" warning="Return service unavailable after 17:00"/></div></div></PageFrame>}
        {isLegacyPage(page,'recovery')&&<PageFrame eyebrow="RECOVERY PLANNER" title="Reconnect the places that matter." desc="Configure available resources, then compare practical shuttle strategies." action={<span className="sample-badge">SAMPLE DATA</span>}><div className="recovery-layout"><div className="panel resource-panel"><div className="panel-head"><div><span className="eyebrow">AVAILABLE RESOURCES</span><h2>Set your limits</h2></div><CircleHelp size={16}/></div><Resource label="Available buses" value={resources.buses} min={0} max={40} suffix="vehicles" onChange={v=>updateResource('buses',v)}/><Resource label="Available drivers" value={resources.drivers} min={0} max={60} suffix="people" onChange={v=>updateResource('drivers',v)}/><Resource label="Passenger capacity" value={resources.capacity} min={10} max={80} suffix="per bus" onChange={v=>updateResource('capacity',v)}/><Resource label="Maximum shuttle distance" value={resources.distance} min={1} max={30} suffix="km" onChange={v=>updateResource('distance',v)}/><Resource label="Operating window" value={resources.hours} min={1} max={24} suffix="hours" onChange={v=>updateResource('hours',v)}/><Resource label="Walking distance limit" value={resources.walk} min={100} max={1500} step={100} suffix="metres" onChange={v=>updateResource('walk',v)}/><div className="sub-label strategy-label">RECOVERY STRATEGY</div><label className="field-label">What should we prioritise?<select><option>Reconnect essential services</option><option>Maximise neighbourhood connectivity</option><option>Prioritise hospitals</option><option>Minimise resource consumption</option><option>Complete round-trip access</option></select></label><button className="button button-primary full-button" onClick={()=>void generateLivePlan()} disabled={livePlanBusy||!liveSnapshot}><Zap size={16}/> Generate recovery plans <ArrowRight size={15}/></button><p className="form-note">Plans are recommendations for review, not dispatch instructions.</p></div><div className="plan-results"><div className="panel plan-map"><MapPanel large layers={false}/><div className="map-caption"><span className="route-key"/> Proposed shuttle route · <b>{resources.buses} buses available</b></div></div><div className="results-title"><div><span className="eyebrow">RANKED OPTIONS</span><h2>{plans?'Three plans, within your limits.':'Recovery options'}</h2></div><span className="results-count">{plans?'3 OPTIONS':'PREVIEW'}</span></div>{routePlans.map((p,i)=><div key={p.name} className={`panel plan-card ${i===0?'recommended':''}`}><div className="plan-card-head"><div><div className="plan-name">{p.name} {i===0&&<span className="recommended-pill"><Check size={11}/> Recommended</span>}</div><span className="plan-tag">{p.tag}</span></div><button className="text-link" onClick={()=>toast(`${p.name} displayed on map.`)}>Inspect map <ArrowRight size={13}/></button></div><div className="plan-metrics"><PlanMetric value={p.buses} label="Buses"/><PlanMetric value={p.drivers} label="Drivers"/><PlanMetric value={`${p.hours}h`} label="Bus-hours"/><PlanMetric value={`${p.connected}`} label="Areas reconnected"/><PlanMetric value={`${p.effect}%`} label="Effectiveness"/></div><div className="effect-track"><i style={{width:`${p.effect}%`}}/></div><button className="plan-select" onClick={()=>{toast(`${p.name} selected for comparison.`);go('compare')}}>Compare this plan <ArrowRight size={14}/></button></div>)}</div></div></PageFrame>}
        {isLegacyPage(page,'compare')&&<PageFrame eyebrow="PLAN COMPARISON" title="Choose a recovery that holds up." desc="See what each strategy restores, and what it asks of your team." action={<button className="button button-outline" onClick={()=>toast('Comparison exported as CSV.')}><Download size={15}/> Export comparison</button>}><div className="panel comparison-panel"><div className="panel-head"><div><span className="eyebrow">SIDE BY SIDE</span><h2>Recovery outcomes</h2></div><span className="sample-badge">SAMPLE DATA</span></div><div className="comparison-table"><div className="compare-row compare-header"><span>Measure</span><b>Existing network</b><b className="highlight-head">Plan A · Essential</b><b>Plan B · Coverage</b><b>Plan C · Lean</b></div>{[['Connectivity restored','88%','96%','94%','91%'],['Isolated areas remaining','2','0','0','1'],['Essential service access','83%','100%','96%','91%'],['Buses required','—','8','10','5'],['Operating hours','—','8 h','9 h','6 h'],['Average journey time','34 min','26 min','29 min','31 min'],['Resource efficiency','—','92 / 100','86 / 100','74 / 100']].map((row,i)=><div className="compare-row" key={i}>{row.map((x,j)=><span className={j===2?'compare-best':''} key={j}>{x}</span>)}</div>)}</div><div className="comparison-foot"><span><i className="dot green"/> Plan A restores full access to all critical services.</span><button className="button button-primary" onClick={()=>{toast('Plan A selected as preferred recovery strategy.');go('stress')}}>Select Plan A <ArrowRight size={14}/></button></div></div><div className="comparison-chart panel"><div><span className="eyebrow">RESTORED CONNECTIVITY</span><h2>More coverage, measured clearly.</h2></div><div className="bars">{[['Existing network',88],['Plan A · Essential',96],['Plan B · Coverage',94],['Plan C · Lean',91]].map(([n,v],i)=><div className="bar-row" key={n}><span>{n}</span><div><i className={i===1?'bar-best':''} style={{width:`${v}%`}}/></div><b>{v}%</b></div>)}</div></div></PageFrame>}
        {isLegacyPage(page,'stress')&&<PageFrame eyebrow="STRESS TESTING" title="What if something else fails?" desc="Test whether a recovery strategy can withstand a second disruption." action={<span className="sample-badge">SAMPLE DATA</span>}><div className="stress-layout"><div className="panel stress-config"><div className="panel-head"><h2>Secondary disruption</h2></div><label className="field-label">Add another failure<select><option>Disable a second bridge</option><option>Close two additional roads</option><option>Expand flood zone</option><option>Suspend another bus route</option><option>Reduce available buses</option></select></label><label className="field-label">Affected infrastructure<select><option>Bridge 02 · South crossing</option><option>Route 7 · North corridor</option><option>Market Street · East approach</option></select></label><label className="field-label">Severity<select><option>Major</option><option>Minor</option><option>Critical</option></select></label><button className="button button-primary full-button" onClick={()=>setRan(true)}><Zap size={15}/> Run stress test</button><p className="form-note">Stress test uses a second simulated failure.</p></div><div className="stress-results"><div className="panel stress-map"><MapPanel large layers={false}/></div><div className="panel resilience"><div><span className="eyebrow">PLAN A · ESSENTIAL LINKS</span><h2>{ran?'Resilient with reduced coverage':'Ready to stress test'}</h2></div><div className="resilience-score"><strong>{ran?'78':'—'}</strong><span>resilience<br/>score</span></div><div className="resilience-stats"><div><small>Initial recovery connectivity</small><b>96%</b></div><div><small>After second failure</small><b>{ran?'81%':'Pending'}</b></div><div><small>Newly isolated areas</small><b>{ran?'2':'Pending'}</b></div><div><small>Essential services accessible</small><b>{ran?'5 of 6':'Pending'}</b></div></div><div className="stress-note"><AlertTriangle size={16}/><span>{ran?'Plan A remains functional. Consider adding one reserve bus to protect Riverside north.':'Run a stress test to see how your selected plan responds.'}</span></div></div></div></div></PageFrame>}
        {isLegacyPage(page,'intelligence')&&<PageFrame eyebrow="INFRASTRUCTURE INTELLIGENCE" title="Know what the network depends on." desc="Rank the links where a failure would have the widest impact." action={<button className="button button-outline" onClick={()=>toast('Table sorted by criticality.')}><SlidersHorizontal size={15}/> Sort by criticality</button>}><div className="panel intelligence-panel"><div className="table-toolbar"><div className="input-icon search-table"><Search size={15}/><input placeholder="Find a road, bridge or route" value={search} onChange={e=>setSearch(e.target.value)}/></div><span className="small-status">12 key assets · sample data</span></div><div className="data-table"><div className="data-row data-head"><span>Infrastructure</span><span>Type</span><span>Criticality</span><span>Areas affected</span><span>Essential services</span><span>Alternative</span></div>{[['Bridge 04 · River crossing','Bridge','94','6','Hospital, market','Limited'],['Linden interchange','Road junction','81','4','2 schools','Yes'],['Route 7 · North corridor','Bus route','68','3','Market, clinic','Yes'],['Elm Park station','Transit hub','65','5','Hospital, school','Limited'],['Market Street approach','Road','52','2','Market','Yes']].filter(r=>r.join(' ').toLowerCase().includes(search.toLowerCase())).map((r,i)=><button className="data-row" key={r[0]} onClick={()=>{setSelectedAsset(r[0]);toast(`${r[0]} selected on the network map.`)}}><span className="asset-name"><span className="table-icon">{i===0?<AlertTriangle size={15}/>:i===2?<Bus size={15}/>:<Route size={15}/>}</span><b>{r[0]}</b></span><span>{r[1]}</span><span className="criticality"><b>{r[2]}</b><i><em style={{width:`${r[2]}%`}}/></i></span><span>{r[3]} neighbourhoods</span><span>{r[4]}</span><span className={r[5]==='Limited'?'danger-text':'green-text'}>{r[5]}</span></button>)}</div></div><div className="intel-map-row"><div className="panel intel-map"><div className="panel-head"><div><span className="eyebrow">NETWORK HOTSPOTS</span><h2>Critical links at a glance</h2></div></div><MapPanel large layers={false}/></div><div className="panel intel-callout"><div className="rec-icon"><Shield size={17}/></div><span className="eyebrow">MOST CRITICAL LINK</span><h2>Bridge 04</h2><p>This crossing connects six neighbourhoods to the central hospital corridor. There is one alternative route, adding roughly 18 minutes.</p><button className="text-link" onClick={()=>go('simulator')}>Simulate bridge failure <ArrowRight size={13}/></button></div></div></PageFrame>}
        {isLegacyPage(page,'reports')&&<PageFrame eyebrow="REPORTS" title="A clear record of every decision." desc="Prepare a shareable view of scenario impacts, response plans and resource needs." action={<span className="sample-badge">SAMPLE DATA</span>}><div className="reports-layout"><div className="panel report-builder"><div className="panel-head"><div><span className="eyebrow">SITUATION REPORT</span><h2>Build your report</h2></div><FileText size={18}/></div><label className="field-label">Report title<input defaultValue="Elm Park · Bridge 04 response"/></label><label className="field-label">Include sections</label><label className="check-row"><input type="checkbox" defaultChecked/> Scenario and infrastructure failures</label><label className="check-row"><input type="checkbox" defaultChecked/> Impact and isolated neighbourhoods</label><label className="check-row"><input type="checkbox" defaultChecked/> Recovery plan and shuttle routes</label><label className="check-row"><input type="checkbox" defaultChecked/> Resources and before / after metrics</label><label className="check-row"><input type="checkbox"/> Stress test results</label><div className="report-actions"><button className="button button-primary" onClick={()=>window.print()}><Download size={15}/> Download PDF</button><button className="button button-outline" onClick={()=>downloadCsv()}>Export CSV</button><button className="button button-outline" onClick={()=>downloadGeoJson()}>Export GeoJSON</button></div></div><div className="panel report-preview"><span className="eyebrow">PREVIEW · SAMPLE DATA</span><h2>Elm Park<br/>Bridge 04 response</h2><p className="report-date">Operational situation report · 24 June 2025</p><div className="report-rule"/><div className="report-summary"><b>At a glance</b><p>A bridge closure has reduced network connectivity to 88%. Two neighbourhoods have limited access; all six hospitals remain reachable in the current scenario.</p></div><div className="report-kpis"><div><b>88%</b><span>Connectivity</span></div><div><b>2</b><span>Areas affected</span></div><div><b>8</b><span>Buses proposed</span></div></div><div className="report-rule"/><span className="eyebrow">RECOMMENDED RESPONSE</span><h3>Essential links first</h3><p>8 buses · 12 drivers · 8 operating hours · 6 neighbourhoods reconnected</p></div></div></PageFrame>}
        {isLegacyPage(page,'data')&&<PageFrame eyebrow="DATA MANAGEMENT" title="The city data behind the picture." desc="Manage the datasets used to power RouteRelief sample analysis." action={<button className="button button-primary" onClick={()=>toast('Choose a dataset file to import.')}><Plus size={15}/> Import data</button>}><div className="dataset-grid">{[['OpenStreetMap network','Roads, bridges and walkways','Healthy · refreshed today','Map'],['Elm Park GTFS','Bus routes, stops and schedules','Healthy · refreshed 2 hours ago','Transit'],['Essential services','Hospitals, schools and markets','Healthy · 48 locations','Services'],['Neighbourhood boundaries','12 local planning areas','Healthy · GeoJSON','Boundaries'],['Bridge 04 scenario','Current simulation file','Active · sample scenario','Scenario']].map((x,i)=><div className="panel dataset-card" key={x[0]}><div className="dataset-top"><span className="dataset-icon">{i===1?<Bus size={17}/>:i===4?<CloudRain size={17}/>:<Layers3 size={17}/>}</span><span className="healthy-dot">● {i===4?'Active':'Ready'}</span></div><h2>{x[0]}</h2><p>{x[1]}</p><div className="dataset-meta"><span>{x[2]}</span><button className="text-link" onClick={()=>toast(`${x[0]} details opened.`)}>Details <ArrowRight size={13}/></button></div></div>)}</div><div className="data-footnote"><CircleHelp size={16}/> This prototype uses clearly labelled sample city data. Imported files are not uploaded to a server.</div></PageFrame>}
        {isLegacyPage(page,'settings')&&<PageFrame eyebrow="SETTINGS" title="Make the workspace yours." desc="A few preferences for your city operations workspace."><div className="panel settings-panel"><h2>Workspace preferences</h2><label className="field-label">Default city<select><option>Elm Park region · Sample city</option></select></label><label className="field-label">Distance units<select><option>Kilometres and metres</option><option>Miles and feet</option></select></label><label className="check-row"><input type="checkbox" defaultChecked/> Show sample data labels throughout the workspace</label><button className="button button-primary" onClick={()=>toast('Workspace preferences saved.')}>Save preferences</button></div></PageFrame>}
        </> : <Suspense fallback={<div className="chart-loading">Loading live workspace…</div>}><LiveWorkspacePages page={page as LiveWorkspacePage} manifest={liveManifest} features={liveFeatures} scenario={liveScenario} snapshot={liveSnapshot} baseline={liveBaseline} loading={liveLoading} error={liveError} lastSync={lastSyncAt} selectedAsset={selectedAsset} onSelectAsset={selectLiveAsset} onRefresh={refreshLiveScenario} onOpenSimulation={openNewSimulation}/></Suspense>}
      </main>
      <footer className="app-footer"><span>RouteRelief <span className="footer-dot">·</span> Urban mobility operations</span><span>{liveManifest?`${liveManifest.dataset_id} · API-backed snapshot`:liveError||'Connecting to local simulation service'}</span></footer>
    </div>
    {notice&&<div className="toast" role="status"><Check size={16}/>{notice}{undoAction&&<button className="toast-undo" onClick={()=>{undoAction();setUndoAction(null);setNotice('')}}>Undo</button>}<button aria-label="Dismiss notification" onClick={()=>{setNotice('');setUndoAction(null)}}><X size={14}/></button></div>}
  </div></LiveMapContext.Provider>;
}

function Landing({enter}:{enter:()=>void}){
  const film=useRef<HTMLVideoElement>(null),teamFilm=useRef<HTMLVideoElement>(null);
  useEffect(()=>{const videos=[film.current,teamFilm.current].filter(Boolean) as HTMLVideoElement[];const reduced=window.matchMedia('(prefers-reduced-motion: reduce)');if(reduced.matches){videos.forEach(v=>v.pause());return}const observers=videos.map(video=>{const observer=new IntersectionObserver(([entry])=>{if(document.hidden||!entry.isIntersecting)video.pause();else void video.play().catch(()=>{})},{threshold:.15});observer.observe(video);return observer});const visibility=()=>videos.forEach(video=>{if(document.hidden)video.pause();else if(video.getBoundingClientRect().bottom>0&&video.getBoundingClientRect().top<innerHeight)void video.play().catch(()=>{})});document.addEventListener('visibilitychange',visibility);return()=>{observers.forEach(o=>o.disconnect());document.removeEventListener('visibilitychange',visibility)}},[]);
  return <div className="landing">
    <a className="skip-link" href="#landing-main">Skip to content</a>
    <header className="landing-nav"><a className="landing-brand" href="#top"><span className="brand-mark"><Route size={19}/></span><span><b>RouteRelief</b><small>Urban mobility operations</small></span></a><nav aria-label="Landing sections"><a href="#town-to-doorstep">Corridor view</a><a href="#network-story">Network</a><a href="#recovery-story">Capabilities</a><a href="#neighbourhoods">Neighbourhoods</a></nav><button className="button button-dark" onClick={enter}>Open operations <ArrowRight size={15}/></button></header>
    <main id="landing-main">
      <section className="landing-hero" id="top"><video ref={film} className="hero-film" autoPlay muted loop playsInline preload="metadata" poster="https://www.draftly.space/preset-sites/keystone/media/img/k1-aerial-canopy-1920.webp"><source src="https://www.draftly.space/preset-sites/keystone/media/hero.mp4" type="video/mp4"/></video><div className="hero-wash"/><div className="hero-copy"><span className="landing-kicker"><i/> ROUTERELIEF · DISASTER MOBILITY INTELLIGENCE</span><h1>When a route<br/>goes quiet,<br/><em>we find a way.</em></h1><p>RouteRelief helps cities understand disaster impact, identify vulnerable infrastructure, plan alternative journeys and coordinate recovery.</p><div className="hero-actions"><button className="button button-primary" onClick={enter}>Open operations platform <ArrowRight size={15}/></button><a className="button hero-secondary" href="#town-to-doorstep">Explore capabilities <ArrowDownRight size={15}/></a></div></div><div className="hero-caption"><span>51.515° N · 0.118° W · Elm Park illustrative corridor</span><span>Sample scenario · Disaster response &amp; recovery <ArrowUpRight size={13}/></span></div><div className="hero-stamp"><b>12</b><span>illustrative<br/>neighbourhoods</span></div></section>
      <TownToDoorstep />
      <section className="landing-proof" id="network-story"><div><span className="eyebrow">THE CITY, IN CONTEXT</span><h2>See where a city<br/>bends under pressure.</h2></div><p>Roads, bridges, transit routes and essential services brought into one shared workspace—so when an incident strikes, teams immediately see who is isolated and which corridors to protect first.</p><div className="proof-number"><b>88%</b><span>illustrative connectivity<br/>in sample Bridge 04 scenario</span></div></section>
      <section className="landing-featured" id="recovery-story"><div className="landing-section-head"><div><span className="eyebrow">PLATFORM CAPABILITIES</span><h2>From disruption mapping<br/>to coordinated recovery.</h2></div><button className="text-link" onClick={enter}>Open operations <ArrowRight size={14}/></button></div><div className="feature-cards"><article className="feature-card feature-main"><img src="https://www.draftly.space/preset-sites/keystone/media/img/k1-aerial-canopy-1920.webp" alt="Aerial view across connected tree-lined city corridors" loading="eager"/><div className="feature-overlay"><span>01 · NETWORK &amp; IMPACT</span><h3>Identify vulnerable links<br/>before access breaks.</h3><button className="round-arrow" onClick={enter} aria-label="Explore the city network"><ArrowUpRight size={17}/></button></div></article><article className="feature-card"><img src="https://www.draftly.space/preset-sites/keystone/media/img/k2-street-house-1920.webp" alt="Residential street corridor connecting local neighbourhoods" loading="lazy"/><div className="feature-overlay"><span>02 · JOURNEY &amp; ACCESS</span><h3>Spot isolated streets<br/>and hospital detours.</h3><button className="round-arrow" onClick={enter} aria-label="View impact analysis"><ArrowUpRight size={17}/></button></div></article><article className="feature-card"><img src="https://www.draftly.space/preset-sites/keystone/media/img/k3-dusk-porch-1920.webp" alt="City neighbourhood corridor at dusk" loading="lazy"/><div className="feature-overlay"><span>03 · RECOVERY &amp; STRESS TEST</span><h3>Plan shuttles that hold<br/>if another link fails.</h3><button className="round-arrow" onClick={enter} aria-label="Build recovery plans"><ArrowUpRight size={17}/></button></div></article></div></section>
      <section className="landing-quote"><div className="quote-image"><img src="https://www.draftly.space/preset-sites/keystone/media/img/guides-banner-1920.webp" alt="Aerial view across a connected urban neighbourhood" loading="lazy"/><span>ESSENTIAL ACCESS · ILLUSTRATIVE MODEL</span></div><div className="quote-copy"><span className="eyebrow">PLANNING UNDER UNCERTAINTY</span><h2>Not just a detour.<br/>A tested recovery.</h2><p>Set available buses, drivers and walking limits, compare shuttle strategies side by side, and stress-test whether essential access holds when a second corridor goes down.</p><button className="text-link" onClick={enter}>See recovery planning <ArrowRight size={14}/></button><div className="quote-metric"><strong>6</strong><span>illustrative neighbourhoods<br/>reconnected in sample Plan A</span></div></div></section>
      <section className="landing-neighbourhoods" id="neighbourhoods"><div className="landing-section-head"><div><span className="eyebrow">ESSENTIAL SERVICE ACCESS</span><h2>Every neighbourhood<br/>needs a way through.</h2></div><p>Illustrative corridors tracking how residents and emergency services reach hospitals, schools and local markets.</p></div><div className="neighbourhood-grid"><article><img src="https://www.draftly.space/preset-sites/keystone/media/img/list-cottage-1920.webp" alt="Residential street in the Elm Park corridor" loading="lazy"/><span>ELM PARK · ILLUSTRATIVE</span><h3>Six hospitals reachable within 20 min.</h3><button onClick={enter}>Inspect network <ArrowRight size={13}/></button></article><article><img src="https://www.draftly.space/preset-sites/keystone/media/img/list-family-1920.webp" alt="Local homes and street links in Linden Quarter" loading="lazy"/><span>LINDEN QUARTER · AT RISK</span><h3>Bridge 04 outage limits hospital access.</h3><button onClick={enter}>View impact <ArrowRight size={13}/></button></article><article><img src="https://www.draftly.space/preset-sites/keystone/media/img/list-townhouse-1920.webp" alt="Urban corridor in Riverside North" loading="lazy"/><span>RIVERSIDE NORTH · RECOVERY</span><h3>Temporary shuttle restores market link.</h3><button onClick={enter}>Explore recovery <ArrowRight size={13}/></button></article></div></section>
      <section className="landing-team"><img src="https://www.draftly.space/preset-sites/keystone/media/img/agents-1920.webp" alt="Urban mobility operations and emergency coordination view" loading="lazy"/><video ref={teamFilm} className="team-film" muted loop playsInline preload="metadata" poster="https://www.draftly.space/preset-sites/keystone/media/img/agents-1920.webp"><source src="https://www.draftly.space/preset-sites/keystone/media/lawn.mp4" type="video/mp4"/></video><div><span className="eyebrow">BUILT FOR OPERATIONS TEAMS</span><h2>Faster coordination<br/>starts with one<br/>shared map.</h2><p>Designed for transport planners, emergency coordinators and civic teams responsible for keeping critical journeys open.</p><button className="button button-primary" onClick={enter}>Enter the operations room <ArrowRight size={15}/></button></div><div className="team-note">One network.<br/>Many moving parts.<br/><b>One shared picture.</b></div></section>
    </main><footer className="landing-footer"><a className="landing-brand" href="#top"><span className="brand-mark"><Route size={17}/></span><span><b>RouteRelief</b><small>Urban mobility operations</small></span></a><span>Illustrative sample city workspace · Built for resilient journeys</span><button className="text-link" onClick={enter}>Open workspace <ArrowRight size={14}/></button></footer>
  </div>
}

const TASK_GROUPS:{id:string;label:string;icon:typeof Activity;items:{label:string;page:Page}[]}[]=[
  {id:'overview',label:'Overview',icon:Activity,items:[{label:'Overview',page:'home'}]},
  {id:'network',label:'Network',icon:MapIcon,items:[{label:'City network',page:'network'}]},
  {id:'response',label:'Disruptions',icon:CloudRain,items:[{label:'Disaster simulator',page:'simulator'},{label:'Impact analysis',page:'impact'}]},
  {id:'journeys',label:'Journeys',icon:Route,items:[{label:'Journey planner',page:'journey'}]},
  {id:'recovery',label:'Recovery',icon:Bus,items:[{label:'Recovery planner',page:'recovery'}]},
  {id:'resilience',label:'Resilience',icon:GitCompareArrows,items:[{label:'Plan comparison',page:'compare'},{label:'Stress testing',page:'stress'}]},
  {id:'intelligence',label:'Intelligence',icon:Shield,items:[{label:'Infrastructure intelligence',page:'intelligence'},{label:'Reports',page:'reports'}]},
  {id:'workspace',label:'Workspace',icon:Layers3,items:[{label:'Data management',page:'data'},{label:'Settings',page:'settings'}]},
];
function PillTaskbar({page,go}:{page:Page;go:(p:Page)=>void}){
  const [open,setOpen]=useState<string|null>(null),root=useRef<HTMLElement>(null);
  const indicator=useRef<HTMLSpanElement>(null);
  useEffect(()=>{const key=(e:KeyboardEvent)=>{if(e.key==='Escape')setOpen(null)};const outside=(e:PointerEvent)=>{if(root.current&&!root.current.contains(e.target as Node))setOpen(null)};document.addEventListener('keydown',key);document.addEventListener('pointerdown',outside);return()=>{document.removeEventListener('keydown',key);document.removeEventListener('pointerdown',outside)}},[]);
  const activeGroup=TASK_GROUPS.find(g=>g.items.some(i=>i.page===page))?.id??'overview';
  useLayoutEffect(()=>{const nav=root.current,bar=indicator.current;if(!nav||!bar)return;const target=nav.querySelector<HTMLElement>('.task-group.selected .task-pill');if(!target)return;const move=()=>{const n=nav.getBoundingClientRect(),r=target.getBoundingClientRect();bar.style.width=`${r.width}px`;bar.style.transform=`translateX(${r.left-n.left+nav.scrollLeft}px)`};move();const ro=new ResizeObserver(move);ro.observe(nav);window.addEventListener('resize',move);return()=>{ro.disconnect();window.removeEventListener('resize',move)}},[activeGroup]);
  return <div className="taskbar-dock"><nav className="pill-taskbar" aria-label="Operations workspace navigation" ref={root}>
    <span ref={indicator} className="taskbar-indicator" aria-hidden="true"/>
    {TASK_GROUPS.map(group=>{const Icon=group.icon,active=activeGroup===group.id,hasMenu=group.items.length>1;return <div className={`task-group ${active?'selected':''} ${open===group.id?'expanded':''}`} key={group.id}>
      <button className="task-pill" aria-current={active&&!hasMenu?'page':undefined} aria-haspopup={hasMenu?'menu':undefined} aria-expanded={hasMenu?open===group.id:undefined} onClick={()=>{if(hasMenu)setOpen(open===group.id?null:group.id);else{setOpen(null);go(group.items[0].page)}}}><Icon size={15}/><span>{group.label}</span>{hasMenu&&<ChevronDown size={12}/>}</button>
      {hasMenu&&open===group.id&&<div className="task-menu" role="menu" aria-label={`${group.label} pages`}>{group.items.map(item=><button role="menuitem" className={item.page===page?'current':''} key={item.page} onClick={()=>{go(item.page);setOpen(null)}}><span>{item.label}</span>{item.page===page&&<Check size={14}/>}</button>)}</div>}
    </div>})}
  </nav></div>
}

function TownToDoorstep(){
  const section=useRef<HTMLElement>(null),video=useRef<HTMLVideoElement>(null),lastFrame=useRef(-1);
  const [frame,setFrame]=useState(1),[duration,setDuration]=useState(0),[reduced,setReduced]=useState(false),[videoFailed,setVideoFailed]=useState(false);
  const chapters=[
    {at:0,label:'Town',eyebrow:'01 · CORRIDOR OVERVIEW',title:<>A city connected<br/>by everyday journeys.</>,body:'Twelve illustrative neighbourhoods linked by roads, bridges and transit to essential services.'},
    {at:.34,label:'Street',eyebrow:'02 · DISRUPTION IMPACT',title:<>One closed crossing<br/>reshapes access.</>,body:'Follow how a damaged bridge or flooded road isolates streets and stretches emergency travel times.'},
    {at:.68,label:'Dusk',eyebrow:'03 · ALTERNATIVE CORRIDORS',title:<>Keep critical care<br/>within reach.</>,body:'Evaluate temporary shuttle routes, diversions and walking links before dispatching vehicles.'},
    {at:.91,label:'Home',eyebrow:'04 · COORDINATED RECOVERY',title:<>A resilient plan<br/>restores the network.</>,body:'Compare resource needs and stress-test secondary failures so recovery holds under pressure.'}
  ];
  const progress=Math.max(0,Math.min(1,(frame-1)/173));
  const range=(x:number,a:number,b:number)=>Math.max(0,Math.min(1,(x-a)/(b-a)));
  const appearThenLeave=(start:number,end:number,fadeStart:number,fadeEnd:number)=>range(progress,start,end)*(1-range(progress,fadeStart,fadeEnd));
  const distanceIn=appearThenLeave(-.1,-.01,.24,.34),heatIn=appearThenLeave(-.1,-.01,.27,.37);
  const demandIn=appearThenLeave(-.1,-.01,.26,.36),listingOneIn=appearThenLeave(-.1,-.01,.23,.33);
  const listingTwoIn=appearThenLeave(-.1,-.01,.27,.37),marketIn=appearThenLeave(-.1,-.01,.2,.3);
  const pinOpacity=Math.min(1,Math.max(0,(progress-.2)/.1))*(1-Math.min(1,Math.max(0,(progress-.58)/.14)));
  const chapter=[...chapters].reverse().find(c=>progress>=c.at)??chapters[0];
  useEffect(()=>{const media=matchMedia('(prefers-reduced-motion: reduce)');const sync=()=>setReduced(media.matches);sync();media.addEventListener?.('change',sync);return()=>media.removeEventListener?.('change',sync)},[]);
  useEffect(()=>{
    let raf=0;
    const update=()=>{raf=0;const el=section.current,v=video.current;if(!el)return;const span=Math.max(1,el.offsetHeight-innerHeight);const p=reduced ? .56 : Math.max(0,Math.min(1,-el.getBoundingClientRect().top/span));const next=Math.min(174,Math.max(1,Math.round(p*173)+1));if(next!==lastFrame.current){lastFrame.current=next;setFrame(next);if(v&&duration&&!reduced){const t=(next-1)/173*duration;if(Math.abs(v.currentTime-t)>.035){try{v.currentTime=t}catch{}}}}};
    const onScroll=()=>{if(!raf)raf=requestAnimationFrame(update)};update();addEventListener('scroll',onScroll,{passive:true});addEventListener('resize',onScroll);return()=>{removeEventListener('scroll',onScroll);removeEventListener('resize',onScroll);if(raf)cancelAnimationFrame(raf)}
  },[duration,reduced]);
  useEffect(()=>{const v=video.current,el=section.current;if(!v||!el)return;const observer=new IntersectionObserver(([entry])=>{if(entry.isIntersecting){if(!reduced){v.preload='auto';v.load()}}else v.pause()},{rootMargin:'100px'});observer.observe(el);return()=>observer.disconnect()},[reduced]);
  useEffect(()=>{if(reduced&&video.current&&duration)video.current.currentTime=duration*.56},[reduced,duration]);
  return <section id="town-to-doorstep" className={`town-story ${reduced?'reduced':''}`} ref={section} aria-label="Town to doorstep: a scroll-guided journey through the network">
    <div className="town-pin"><div className={`town-stills ${videoFailed||reduced?'visible':''}`} aria-hidden="true">{['k1-aerial-canopy-1920.webp','k2-street-house-1920.webp','k3-dusk-porch-1920.webp','list-cottage-1920.webp'].map((file,i)=><img key={file} className={chapter.label===chapters[i].label?'current':''} src={`https://www.draftly.space/preset-sites/keystone/media/img/${file}`} alt=""/>)}</div><video ref={video} className="town-film" muted playsInline preload="metadata" poster="https://www.draftly.space/preset-sites/keystone/media/img/k1-aerial-canopy-1920.webp" onLoadedMetadata={e=>{setDuration(e.currentTarget.duration);e.currentTarget.pause()}} onError={()=>setVideoFailed(true)}><source src="https://www.draftly.space/preset-sites/keystone/media/lawn.mp4" type="video/mp4"/></video><div className="town-shade"/>
      <div className="model-overlays" aria-label="Elm Park illustrative disruption overlay">
        <div className="model-distance" style={{opacity:distanceIn,transform:`translateY(${(1-distanceIn)*-9}px)`}}><i/> Elm Park · 120 m corridor · illustrative scale</div><div className="model-scale" style={{opacity:distanceIn,transform:`translateY(${(1-distanceIn)*-8}px)`}}><i/><b>10 m</b></div>
        <div className="demand-bubble" aria-label="Illustrative flood disruption zone" style={{opacity:heatIn,transform:`scale(${.72+heatIn*.28})`}}><i/><span className="demand-label" style={{opacity:demandIn,transform:`translateY(${(1-demandIn)*8}px)`}}><b>Flood disruption zone</b> 2 areas affected</span></div>
        <div className="model-listing listing-one pin-critical" style={{opacity:listingOneIn,transform:`translateY(${(1-listingOneIn)*12}px) scale(${.94+listingOneIn*.06})`}}><MapPin size={27} fill="#c65a3b" stroke="#fffdf8" strokeWidth={1.7}/><span><b>Closed</b><strong>Bridge 04 crossing</strong><small>CRITICAL LINK · DAMAGED</small></span></div>
        <div className="model-listing listing-two pin-recovery" style={{opacity:listingTwoIn,transform:`translateY(${(1-listingTwoIn)*12}px) scale(${.94+listingTwoIn*.06})`}}><MapPin size={27} fill="#4e7a3a" stroke="#fffdf8" strokeWidth={1.7}/><span><b>+12 min</b><strong>St Anne’s Hospital</strong><small>ALT CORRIDOR · ACCESSIBLE</small></span></div>
        <div className="market-bubble" style={{opacity:marketIn,transform:`translateY(${(1-marketIn)*12}px)`}}><div><i/> <b>Network snapshot</b><small>illustrative sample</small></div><section><span><b>88%</b><small>connectivity</small></span><span><b>2</b><small>areas restricted</small></span><span><b>6 / 6</b><small>hospitals open</small></span></section></div>
      </div>
      <div className="town-location-pin" aria-hidden="true" style={{opacity:pinOpacity,transform:`translate(-50%, -50%) scale(${.25+Math.min(1,Math.max(0,(progress-.2)/.2))*.9})`}}><svg viewBox="0 0 80 104" role="presentation"><path d="M40 2C18.7 2 2 18.4 2 39.1c0 27.1 38 62.9 38 62.9s38-35.8 38-62.9C78 18.4 61.3 2 40 2Z" fill="#c65a3b" fillOpacity=".9"/><circle cx="40" cy="38" r="15" fill="#7c311c" fillOpacity=".46" stroke="#f7f1e4" strokeWidth="3"/></svg></div>
      <div className="town-topline"><span>TOWN TO DOORSTEP · ILLUSTRATIVE SCENARIO</span><span>FRAME {String(frame).padStart(3,'0')} / 174</span></div>
      <div className="town-card" aria-live="polite" key={chapter.label}><div className="town-card-kicker"><i>{String(chapters.indexOf(chapter)+1).padStart(2,'0')}</i>{chapter.eyebrow}</div><h2>{chapter.title}</h2><p>{chapter.body}</p></div>
      <div className="town-rail" aria-label={`Journey stage: ${chapter.label}`}><div className="town-rail-line"><i style={{transform:`scaleY(${progress})`}}/></div>{chapters.map((c,i)=><div className={`town-stop ${chapter.label===c.label?'active':''} ${progress>=c.at?'passed':''}`} key={c.label} style={{top:`${i*33.333}%`}}><span>{c.label}</span><i/></div>)}</div>
      <div className="town-scroll-hint"><span>{reduced?'A city, corridor by corridor':'Scroll to travel from town to doorstep'}</span><i/></div>
      <div className="town-accessible"><span className="sr-only">Scroll controls the street film from town scale to doorstep scale. Current frame {frame} of 174.</span></div>
    </div>
  </section>
}

function Metric({title,value,detail,change,tone,icon:Icon,explain}:{title:string;value:string;detail:string;change:string;tone:string;icon:typeof Activity;explain?:string}){const[expanded,setExpanded]=useState(false);return <article className={`panel metric-card ${expanded?'metric-open':''}`} data-spotlight="true"><div className="metric-top"><span>{title}<span className="help-dot" title={detail}><CircleHelp size={12}/></span></span><span className={`metric-icon ${tone}`}><Icon size={16}/></span></div><AnimatedStat value={value}/><small>{detail}</small><span className={`metric-change ${tone}`}>{change}</span><button className="metric-expand" aria-label={`${expanded?'Hide':'Show'} details for ${title}`} aria-expanded={expanded} onClick={()=>setExpanded(v=>!v)}><ChevronDown size={14}/></button>{expanded&&<p className="metric-explain">{explain??`${title}: ${detail}. ${change}.`}</p>}</article>}
function AnimatedStat({value}:{value:string}){const ref=useRef<HTMLElement>(null),[visible,setVisible]=useState(false),[progress,setProgress]=useState(0);useEffect(()=>{const node=ref.current;if(!node)return;const media=matchMedia('(prefers-reduced-motion: reduce)');if(media.matches){setVisible(true);return}const io=new IntersectionObserver(([entry])=>{if(entry.isIntersecting){setVisible(true);io.disconnect()}},{threshold:.35});io.observe(node);return()=>io.disconnect()},[]);useEffect(()=>{if(!visible)return;const media=matchMedia('(prefers-reduced-motion: reduce)');if(media.matches){setProgress(1);return}let raf=0,start=0;const tick=(now:number)=>{if(!start)start=now;const p=Math.min(1,(now-start)/720);setProgress(1-Math.pow(1-p,3));if(p<1)raf=requestAnimationFrame(tick)};setProgress(0);raf=requestAnimationFrame(tick);return()=>cancelAnimationFrame(raf)},[visible,value]);const numbers=[...value.matchAll(/\d+(?:\.\d+)?/g)];let index=0;const shown=value.replace(/\d+(?:\.\d+)?/g,match=>String(Math.round(Number(match)*progress*10)/10));return <strong ref={ref as React.RefObject<HTMLElement>} className="metric-number" aria-label={value}>{visible?shown:numbers.length?value.replace(/\d+(?:\.\d+)?/g,()=>String(Math.round(Number(numbers[index++][0])*0))):value}</strong>}
function QuickSearch({go}:{go:(p:Page)=>void}){const[open,setOpen]=useState(false),[query,setQuery]=useState(''),input=useRef<HTMLInputElement>(null),wrap=useRef<HTMLDivElement>(null);const items=[...NAV.map(({id,label})=>({page:id,label})),{page:'data' as Page,label:'Data management'},{page:'settings' as Page,label:'Settings'}];const results=items.filter(i=>i.label.toLowerCase().includes(query.toLowerCase())).slice(0,6);useEffect(()=>{if(open)input.current?.focus()},[open]);useEffect(()=>{const key=(e:KeyboardEvent)=>{if(e.key==='Escape')setOpen(false);if(e.key==='/'&&!(e.target instanceof HTMLInputElement||e.target instanceof HTMLTextAreaElement)){e.preventDefault();setOpen(true)}};const outside=(e:PointerEvent)=>{if(wrap.current&&!wrap.current.contains(e.target as Node))setOpen(false)};document.addEventListener('keydown',key);document.addEventListener('pointerdown',outside);return()=>{document.removeEventListener('keydown',key);document.removeEventListener('pointerdown',outside)}},[]);return <div className={`quick-search ${open?'open':''}`} ref={wrap}><button className="icon-button search-launch" aria-label="Search pages" aria-expanded={open} onClick={()=>setOpen(v=>!v)}>{open?<X size={16}/>:<Search size={16}/>}</button>{open&&<div className="quick-search-panel"><label><Search size={15}/><input ref={input} value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search pages and tools" onKeyDown={e=>e.key==='Enter'&&results[0]&&(go(results[0].page),setOpen(false))}/><kbd>ESC</kbd></label><div className="quick-search-results">{results.length?results.map(item=><button key={item.page} onClick={()=>{go(item.page);setOpen(false);setQuery('')}}>{item.label}<ArrowRight size={13}/></button>):<p>No matching pages</p>}</div></div>}</div>}
function magneticMove(e:React.PointerEvent<HTMLButtonElement>){if(e.pointerType==='touch'||matchMedia('(prefers-reduced-motion: reduce)').matches)return;const r=e.currentTarget.getBoundingClientRect();const x=(e.clientX-r.left-r.width/2)*.12,y=(e.clientY-r.top-r.height/2)*.12;e.currentTarget.style.transform=`translate(${x}px,${y}px) scale(1.025)`}
function magneticReset(e:React.PointerEvent<HTMLButtonElement>){e.currentTarget.style.transform=''}
function Incident({color,badge,title,text,time,onClick}:{color:string;badge?:string;title:string;text:string;time:string;onClick:()=>void}){return <button className={`incident incident-${color}`} onClick={onClick}><span className={`incident-icon ${color}`}><AlertTriangle size={15}/></span><span className="incident-copy"><span className="incident-head"><b>{title}</b>{badge&&<span className={`incident-badge ${color}`}>{badge}</span>}</span><small>{text}</small></span><span className="incident-time">{time}<ChevronRight size={13}/></span></button>}
function ActivityItem({icon:Icon,status,tone='neutral',title,detail,time}:{icon:typeof Activity;status?:string;tone?:'good'|'info'|'neutral';title:string;detail:string;time:string}){return <div className="activity-item"><span className="activity-icon"><Icon size={15}/></span><span className="activity-copy"><span className="activity-head"><b>{title}</b>{status&&<span className={`activity-status ${tone}`}>{status}</span>}</span><small>{detail}</small></span><time>{time}</time></div>}
function PageFrame({eyebrow,title,desc,action,children}:{eyebrow:string;title:string;desc:string;action?:React.ReactNode;children:React.ReactNode}){return <><section className="page-heading"><div><span className="eyebrow">{eyebrow}</span><h1>{title}</h1><p>{desc}</p></div>{action}</section>{children}</>}
function Resource({label,value,min,max,step=1,suffix,onChange}:{label:string;value:number;min:number;max:number;step?:number;suffix:string;onChange:(v:number)=>void}){return <div className="resource-control"><div><label>{label}</label><span><b>{value.toLocaleString()}</b> {suffix}</span></div><input type="range" min={min} max={max} step={step} value={value} onChange={e=>onChange(Number(e.target.value))}/><div className="range-scale"><span>{min.toLocaleString()}</span><span>{max.toLocaleString()}</span></div></div>}
function PlanMetric({value,label}:{value:string|number;label:string}){return <div><b>{value}</b><span>{label}</span></div>}
function Rank({n,name,sub,score}:{n:string;name:string;sub:string;score:string}){return <div className="rank-row"><span className="rank-num">{n}</span><span><b>{name}</b><small>{sub}</small></span><span className="rank-meter"><i><em style={{width:`${score}%`}}/></i><b>{score}</b></span></div>}
function HorizonAction({destination}:{destination:string}){const[android,setAndroid]=useState(false);useEffect(()=>setAndroid(supportsAndroidNavigationHandoff()),[]);const href=horizonDestinationUri(destination);if(!android||!href)return null;return <a className="horizon-action" href={href} aria-label={`Open ${destination} in Horizon Maps`} onClick={e=>{if(e.button!==0||e.metaKey||e.ctrlKey||e.shiftKey||e.altKey)return;const card=e.currentTarget.closest('.route-card');const destinationInput=card?.closest('.journey-results')?.parentElement?.querySelectorAll<HTMLInputElement>('.journey-form .field-label input')[1];const typedDestination=destinationInput?.value.trim();if(typedDestination){const typedUri=horizonDestinationUri(typedDestination);if(typedUri){e.preventDefault();window.location.assign(typedUri)}}}}>Open in Horizon Maps <ArrowUpRight size={13}/></a>}
function RouteCard({time,walk,transfers,wait,label,mode,tone,warning,destination="St Anne's Hospital"}:{time:string;walk:string;transfers:string;wait:string;label:string;mode:string;tone:string;warning?:string;destination?:string}){return <div className="panel route-card"><div className="route-time"><b>{time}</b><span>{mode}</span></div><div className="route-detail"><span><Bike size={14}/>{walk} walk</span><span><TrainFront size={14}/>{transfers}</span><span><Clock3 size={14}/>{wait}</span></div><div className="route-side"><span className={`route-label ${tone}`}>{label}</span>{warning&&<small className="danger-text">{warning}</small>}<button className="text-link" onClick={()=>window.dispatchEvent(new CustomEvent('rr-toast',{detail:'Route selected and shown on map.'}))}>View route <ArrowRight size={13}/></button><HorizonAction destination={destination}/></div></div>}
function downloadCsv(){const csv='Plan,Buses,Drivers,Connectivity restored\nEssential links first,8,12,96%\nNeighbourhood loop,10,15,94%\nLean shuttle network,5,8,91%';const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([csv],{type:'text/csv'}));a.download='routerelief-recovery-plans.csv';a.click();URL.revokeObjectURL(a.href)}
function downloadGeoJson(){const data={type:'FeatureCollection',features:[{type:'Feature',properties:{name:'Proposed shuttle route',scenario:'Bridge 04 failure',sample:true},geometry:{type:'LineString',coordinates:[[-0.118,51.515],[-0.113,51.512],[-0.108,51.509]]}}]};const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/geo+json'}));a.download='routerelief-proposed-routes.geojson';a.click();URL.revokeObjectURL(a.href)}
