import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from './api';
import { AnalyticsPanel } from './components/AnalyticsPanel';
import { EmergencyResponsePanel } from './components/EmergencyResponsePanel';
import { FacilityPanel } from './components/FacilityPanel';
import { NetworkMap2D } from './components/NetworkMap2D';
import { RouteComparisonPanel } from './components/RouteComparisonPanel';
const CityScene3D = lazy(() => import('./components/CityScene3D').then((m) => ({ default: m.CityScene3D })));
const LegacyDemoView = lazy(() => import('./components/LegacyDemoView').then((m) => ({ default: m.LegacyDemoView })));
import type {
  CriticalityResult,
  DatasetManifest,
  EventPreview,
  GeoCollection,
  JourneyRecord,
  LonLat,
  Phase,
  PlanData,
  ProfileMode,
  ScenarioData,
  ScenarioEvent,
  SnapshotData,
  StressResult,
} from './types';
import { failureLabel, formatMinutes, formatSecHHMM } from './utils';
import type {
  BuildingSpec,
  DebrisFootprintPayload,
  EarthquakeConfig,
  EarthquakeTelemetry,
  EarthquakeZonePreset,
} from './simulation/earthquake/types';
import type {
  CivilianVehicleSummary,
  FacilityItem,
  LiveVehicleHudInfo,
  ResponseOverlays,
  ResponsePlanData,
} from './simulation/response/types';
import type { FacilityCategory } from './simulation/facilities/facilityIcons';
import type {
  AlternativeRoutesResponse,
  EvacuationPlan,
  FacilityIncidentType,
  HeatmapMode,
  RedistributionResponse,
  RouteFocusMode,
} from './simulation/diversion/types';

type EditMode = 'inspect' | 'flood' | 'transit' | 'presets' | 'earthquake';
type InspectorTab = 'journeys' | 'plans' | 'response' | 'diversion' | 'stress';

function getCurrentDayProgress(): number {
  // Default to crisp daylight so GLB vehicle textures, roads & facility markers read clearly immediately.
  return 12;
}

function getDayPhaseLabel(progress: number): string {
  if (progress < 35) return 'Day';
  if (progress < 55) return 'Afternoon';
  if (progress < 78) return 'Evening';
  return 'Night';
}

function getDayPhaseTime(progress: number): string {
  const hour = 6 + Math.round((progress / 100) * 17);
  return `${String(hour).padStart(2, '0')}:00`;
}

export function App() {
  const [legacyMode, setLegacyMode] = useState(false);
  const isReadOnly = useMemo(() => new URLSearchParams(window.location.search).get('readonly') === '1', []);
  const sharedScenarioIdRef = useRef<string | null>(new URLSearchParams(window.location.search).get('scenario_id'));

  // Datasets & manifest
  const [datasets, setDatasets] = useState<DatasetManifest[]>([]);
  const [datasetId, setDatasetId] = useState<string>('');
  const [manifest, setManifest] = useState<DatasetManifest | null>(null);
  const [features, setFeatures] = useState<GeoCollection | null>(null);

  // Scenario settings
  const [serviceDate, setServiceDate] = useState<string>('');
  const [profile, setProfile] = useState<ProfileMode>('standard');
  const [scenario, setScenario] = useState<ScenarioData | null>(null);
  const [baselineSnap, setBaselineSnap] = useState<SnapshotData | null>(null);
  const [disruptedSnap, setDisruptedSnap] = useState<SnapshotData | null>(null);
  const [recoveredSnap, setRecoveredSnap] = useState<SnapshotData | null>(null);
  const [phase, setPhase] = useState<Phase>('baseline');

  // Edit & preview state
  const [editMode, setEditMode] = useState<EditMode>('presets');
  const [searchQuery, setSearchQuery] = useState('');
  const [pendingEvent, setPendingEvent] = useState<ScenarioEvent | null>(null);
  const [preview, setPreview] = useState<EventPreview | null>(null);
  const [draftPolygon, setDraftPolygon] = useState<LonLat[]>([]);
  const [floodBufferM, setFloodBufferM] = useState(0);
  const [stopClosureMode, setStopClosureMode] = useState<'skip_boarding' | 'full_close'>('skip_boarding');

  // Recovery & optimization state
  const [maxBuses, setMaxBuses] = useState(3);
  const [maxDrivers, setMaxDrivers] = useState(3);
  const [maxBusHours, setMaxBusHours] = useState(16);
  const [busCapacity, setBusCapacity] = useState(20);
  const [weights, setWeights] = useState<Record<string, number>>({});
  const [plan, setPlan] = useState<PlanData | null>(null);
  const [selectedPlanOptionId, setSelectedPlanOptionId] = useState<string>('');
  const [operatorName, setOperatorName] = useState('');
  const [approvalNotes, setApprovalNotes] = useState('');
  const [stress, setStress] = useState<StressResult | null>(null);
  const [criticality, setCriticality] = useState<CriticalityResult | null>(null);

  // Floating HUD & camera state
  const [viewMode, setViewMode] = useState<'3d' | '2d'>('3d');
  const [dayProgress, setDayProgress] = useState(getCurrentDayProgress);
  const [followBus, setFollowBus] = useState(false);
  const [topDown, setTopDown] = useState(false);
  const [controlsOpen, setControlsOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [autoStorm, setAutoStorm] = useState(() => new URLSearchParams(window.location.search).get('readonly') !== '1');
  const userInteractedRef = useRef(false);
  const autoFiredRef = useRef(false);

  // Earthquake module state
  const [eqBuildings, setEqBuildings] = useState<BuildingSpec[]>([]);
  const [eqZonePresets, setEqZonePresets] = useState<EarthquakeZonePreset[]>([]);
  const [eqSelectedIds, setEqSelectedIds] = useState<string[]>(['431185794']);
  const [eqActiveZoneId, setEqActiveZoneId] = useState<string>('');
  const [eqSeverity, setEqSeverity] = useState<number>(0.9);
  const [eqDurationSec, setEqDurationSec] = useState<number>(2.5);
  const [eqNoShake, setEqNoShake] = useState<boolean>(false);
  const [eqCommand, setEqCommand] = useState<{ seq: number; action: 'preview' | 'simulate' | 'clear' | 'reset'; config?: EarthquakeConfig; simTimeSec?: number } | null>(null);
  const [eqTelemetry, setEqTelemetry] = useState<EarthquakeTelemetry | null>(null);
  const eqSeqRef = useRef(1);
  const eqCollapseIdRef = useRef<string | null>(null);
  const eqBuildingIdRef = useRef<string | null>(null);
  const scenarioRef = useRef<ScenarioData | null>(null);
  scenarioRef.current = scenario;

  // Emergency response state
  const [responsePlan, setResponsePlan] = useState<ResponsePlanData | null>(null);
  const [autoResponse, setAutoResponse] = useState<boolean>(true);
  const [strictClearance, setStrictClearance] = useState<boolean>(false);
  const [trafficYield, setTrafficYield] = useState<boolean>(false);
  const [responseOverlays, setResponseOverlays] = useState<ResponseOverlays>({
    showRoutes: true,
    showStaging: true,
    showStations: true,
    reduceEffects: false,
  });
  const [followVehicleId, setFollowVehicleId] = useState<string | null>(null);
  const [followHudInfo, setFollowHudInfo] = useState<LiveVehicleHudInfo | null>(null);
  const [civilianVehicles, setCivilianVehicles] = useState<CivilianVehicleSummary[]>([]);
  const [liveDelays, setLiveDelays] = useState<Record<string, number>>({});
  const [facilities, setFacilities] = useState<FacilityItem[]>([]);
  const [visibleFacilityCategories, setVisibleFacilityCategories] = useState<Record<FacilityCategory, boolean>>({
    fire_station: true,
    hospital: true,
    school: true,
    market: true,
  });
  const [selectedFacilityId, setSelectedFacilityId] = useState<string | null>(null);
  const [focusFacilitySeq, setFocusFacilitySeq] = useState<{ seq: number; coord: LonLat; zoom?: number } | null>(null);
  const focusFacilityCtrRef = useRef(1);
  // Dynamic traffic diversion, alternative routes, heatmap & evacuation state
  const [diversionComparison, setDiversionComparison] = useState<AlternativeRoutesResponse | null>(null);
  const [redistribution, setRedistribution] = useState<RedistributionResponse | null>(null);
  const [evacuationPlan, setEvacuationPlan] = useState<EvacuationPlan | null>(null);
  const [routeFocusMode, setRouteFocusMode] = useState<RouteFocusMode>('all');
  const [heatmapMode, setHeatmapMode] = useState<HeatmapMode>('off');
  const [autoDiversion, setAutoDiversion] = useState<boolean>(true);
  const [selectedCompVehicleId, setSelectedCompVehicleId] = useState<string | null>(null);
  const [applyDiversionSeq, setApplyDiversionSeq] = useState<{ seq: number; clear?: boolean } | null>(null);
  const applyDivCtrRef = useRef(1);
  const [focusRouteBoundsSeq, setFocusRouteBoundsSeq] = useState<{ seq: number; coords: LonLat[] } | null>(null);
  const focusRouteCtrRef = useRef(1);
  const [liveTrafficStats, setLiveTrafficStats] = useState({
    activeVehicles: 0,
    vehiclesRerouted: 0,
    noRouteCount: 0,
    avgSpeedKmh: 0,
    roadsOverCapacity: 0,
  });
  const evacPlanRef = useRef<EvacuationPlan | null>(null);
  evacPlanRef.current = evacuationPlan;
  const evacStartClockRef = useRef<number>(0);
  const autoDiversionRef = useRef<boolean>(autoDiversion);
  autoDiversionRef.current = autoDiversion;
  const [focusMissionSeq, setFocusMissionSeq] = useState<{ seq: number; missionId: string } | null>(null);
  const focusMissionCtrRef = useRef(1);
  const activeVehicleStatesRef = useRef<Record<string, { node_id: string }>>({});
  const autoRespSeqRef = useRef(0);
  const autoResponseRef = useRef(autoResponse);
  autoResponseRef.current = autoResponse;
  const clockSecRef = useRef(8 * 3600);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('journeys');
  const [selectedJourney, setSelectedJourney] = useState<JourneyRecord | null>(null);
  const [busy, setBusy] = useState<string>('');
  const [error, setError] = useState<string>('');
  const [toast, setToast] = useState<string>('');

  // Simulation clock (synchronized across 3D buses, chevrons & timeline bar!)
  const [clockSec, setClockSec] = useState(8 * 3600);
  clockSecRef.current = clockSec;
  const [playing, setPlaying] = useState(() => {
    try {
      return !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    } catch {
      return true;
    }
  });
  const [speed, setSpeed] = useState<1 | 10 | 60>(10);
  const lastFrameRef = useRef<number | null>(null);

  // Boot: load dataset list
  useEffect(() => {
    api
      .listDatasets()
      .then((res) => {
        const valid = res.datasets.filter((d) => !d.invalid);
        setDatasets(valid);
        const initId = valid.some((d) => d.dataset_id === res.default_dataset_id)
          ? res.default_dataset_id
          : valid[0]?.dataset_id || '';
        setDatasetId(initId);
      })
      .catch((e) => setError(`Failed to load datasets: ${e.message}`));
  }, []);

  // Load selected dataset manifest + features + baseline scenario
  useEffect(() => {
    if (!datasetId || legacyMode) return;
    let cancelled = false;
    setBusy('Loading city dataset…');
    setError('');
    setToast('');
    setPlan(null);
    setStress(null);
    setCriticality(null);
    setSelectedJourney(null);
    setPendingEvent(null);
    setPreview(null);
    setDraftPolygon([]);
    setRecoveredSnap(null);
    autoFiredRef.current = false;
    setEqCommand({ seq: eqSeqRef.current++, action: 'reset' });
    setEqTelemetry(null);
    eqCollapseIdRef.current = null;
    setResponsePlan(null);
    setFollowVehicleId(null);

    Promise.all([api.getDataset(datasetId), api.getFeatures(datasetId, 'all')])
      .then(async ([mf, fc]) => {
        if (cancelled) return;
        setManifest(mf);
        setFeatures(fc);
        setServiceDate(mf.service_date);
        setMaxBuses(mf.defaults.max_buses);
        setMaxDrivers(mf.defaults.max_drivers);
        setMaxBusHours(mf.defaults.max_bus_hours);
        setBusCapacity(mf.defaults.bus_capacity);
        const initW: Record<string, number> = {};
        mf.service_types.forEach((st) => {
          initW[st] = 1;
        });
        setWeights(initW);
        setClockSec(mf.defaults.departure_sec);

        let sc: ScenarioData | null = null;
        let snap: SnapshotData | null = null;
        let baseline: SnapshotData | null = null;
        const sharedId = sharedScenarioIdRef.current;
        sharedScenarioIdRef.current = null;
        if (sharedId) {
          try {
            const existing = await api.getScenario(sharedId);
            if (existing.dataset_id === mf.dataset_id && existing.latest_snapshot_id) {
              sc = existing;
              [snap, baseline] = await Promise.all([
                api.getSnapshot(existing.latest_snapshot_id),
                existing.baseline_snapshot_id ? api.getSnapshot(existing.baseline_snapshot_id) : Promise.resolve(null),
              ]);
            }
          } catch {
            // If a stale dashboard handoff was opened, create a fresh scenario below.
          }
        }
        if (!sc || !snap) {
          const hadSharedScenario = Boolean(sharedId);
          const scRes = await api.createScenario({
            dataset_id: mf.dataset_id,
            name: `${mf.name} session`,
            service_date: mf.service_date,
            departure_sec: mf.defaults.departure_sec,
            visit_duration_sec: mf.defaults.visit_duration_sec,
            return_deadline_sec: mf.defaults.return_deadline_sec,
            max_outbound_sec: mf.defaults.max_outbound_sec,
            max_walk_sec: mf.defaults.max_walk_sec,
            profile,
            use_demand: mf.has_demand,
          });
          [sc, snap, baseline] = await Promise.all([
            api.getScenario(scRes.scenario_id),
            api.getSnapshot(scRes.snapshot_id),
            api.getSnapshot(scRes.snapshot_id),
          ]);
          if (hadSharedScenario) setToast('The shared dashboard scenario was unavailable. A fresh Panjim scenario was opened.');
        }
        if (cancelled) return;
        setScenario(sc);
        setBaselineSnap(baseline || snap);
        setDisruptedSnap(snap);
        setRecoveredSnap(snap.phase === 'recovered' ? snap : null);
        setPhase(snap.phase);
        // Load emergency response stations, unified facility markers & synthetic fleet immediately
        api
          .getResponseStations(mf.dataset_id, sc.scenario_id)
          .then((rRes) => {
            if (!cancelled) {
              setFacilities(rRes.facilities || []);
              setResponsePlan({
                scenario_id: sc.scenario_id,
                revision: sc.revision,
                status: 'idle',
                incidents: [],
                missions: [],
                unassigned_requirements: [],
                stations: rRes.stations,
                facilities: rRes.facilities,
                fleet: rRes.fleet,
                metrics: null,
              });
            }
          })
          .catch(() => {});
        if (mf.map_assets.city_layers_url) {
          api
            .getBuildings(mf.dataset_id, true)
            .then((bRes) => {
              if (!cancelled) {
                setEqBuildings(bRes.buildings);
                setEqZonePresets(bRes.zone_presets || []);
                if (bRes.buildings.length && !bRes.buildings.some((b) => eqSelectedIds.includes(b.buildingId))) {
                  setEqSelectedIds([bRes.buildings[0].buildingId]);
                }
              }
            })
            .catch(() => {
              /* optional for non-city datasets */
            });
        } else {
          setEqBuildings([]);
          setEqZonePresets([]);
        }
      })
      .catch((e) => {
        if (!cancelled) setError(e.message);
      })
      .finally(() => {
        if (!cancelled) setBusy('');
      });

    return () => {
      cancelled = true;
    };
  }, [datasetId, legacyMode]);

  // Escape releases chase camera first (leaving mission active), or cancels draft polygon / preview
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        if (followVehicleId) {
          setFollowVehicleId(null);
          setFollowHudInfo(null);
          return;
        }
        setDraftPolygon([]);
        setPendingEvent(null);
        setPreview(null);
        setSelectedFacilityId(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [followVehicleId]);

  const recreateScenario = useCallback(
    async (nextDate: string, nextProfile: ProfileMode) => {
      if (!manifest) return;
      setBusy('Recomputing baseline…');
      setError('');
      setPlan(null);
      setStress(null);
      setCriticality(null);
      setRecoveredSnap(null);
      setSelectedJourney(null);
      try {
        const scRes = await api.createScenario({
          dataset_id: manifest.dataset_id,
          name: `${manifest.name} (${nextDate}, ${nextProfile})`,
          service_date: nextDate,
          departure_sec: manifest.defaults.departure_sec,
          visit_duration_sec: manifest.defaults.visit_duration_sec,
          return_deadline_sec: manifest.defaults.return_deadline_sec,
          max_outbound_sec: manifest.defaults.max_outbound_sec,
          max_walk_sec: manifest.defaults.max_walk_sec,
          profile: nextProfile,
          use_demand: manifest.has_demand,
        });
        const [sc, snap] = await Promise.all([api.getScenario(scRes.scenario_id), api.getSnapshot(scRes.snapshot_id)]);
        setScenario(sc);
        setBaselineSnap(snap);
        setDisruptedSnap(snap);
        setPhase('baseline');
        // Refresh emergency response stations, unified facilities & synthetic fleet for new scenario
        api
          .getResponseStations(manifest.dataset_id, sc.scenario_id)
          .then((rRes) => {
            if (rRes.facilities) setFacilities(rRes.facilities);
            setResponsePlan({
              scenario_id: sc.scenario_id,
              revision: sc.revision,
              status: 'idle',
              incidents: [],
              missions: [],
              unassigned_requirements: [],
              stations: rRes.stations,
              facilities: rRes.facilities,
              fleet: rRes.fleet,
              metrics: null,
            });
          })
          .catch(() => {});
        setToast(`Loaded ${nextDate} · ${nextProfile}`);
      } catch (e: any) {
        setError(e.message);
      } finally {
        setBusy('');
      }
    },
    [manifest],
  );

  // Playback clock loop
  useEffect(() => {
    if (!playing) {
      lastFrameRef.current = null;
      return;
    }
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      setPlaying(false);
      return;
    }
    let raf = 0;
    const minT = baselineSnap?.departure_sec ?? 8 * 3600;
    const maxT = baselineSnap?.return_deadline_sec ?? 12 * 3600;
    const tick = (now: number) => {
      if (lastFrameRef.current !== null) {
        const dt = (now - lastFrameRef.current) / 1000;
        setClockSec((prev) => {
          const next = prev + dt * speed;
          return next > maxT ? minT : next;
        });
      }
      lastFrameRef.current = now;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, speed, baselineSnap]);

  const triggerResponsePlan = useCallback(
    async (scnObj?: ScenarioData, forceAuto?: boolean, overrideStrict?: boolean, overrideYield?: boolean) => {
      const target = scnObj || scenarioRef.current;
      if (!target) return;
      const mySeq = ++autoRespSeqRef.current;
      try {
        const latestScn = await api.getScenario(target.scenario_id);
        const planData = await api.planResponse(latestScn.scenario_id, {
          expected_revision: latestScn.revision,
          auto_response: forceAuto ?? autoResponseRef.current,
          strict_clearance: overrideStrict ?? strictClearance,
          traffic_yield: overrideYield ?? trafficYield,
          current_sim_time_sec: clockSecRef.current,
          active_vehicle_positions:
            Object.keys(activeVehicleStatesRef.current).length > 0
              ? activeVehicleStatesRef.current
              : undefined,
        });
        if (mySeq !== autoRespSeqRef.current) return; // discard stale response
        setResponsePlan(planData);
        if (planData.facilities) setFacilities(planData.facilities);
        if (planData.missions.length > 0) {
          setInspectorTab((cur) => (cur === 'diversion' ? cur : 'response'));
          setDrawerOpen(true);
        }
      } catch (e: any) {
        if (mySeq === autoRespSeqRef.current) {
          setError(`Response planning failed: ${e.message}`);
        }
      }
    },
    [strictClearance, trafficYield],
  );

  // Live simulated evacuation progress synced to simulation clock once approved!
  useEffect(() => {
    if (!evacuationPlan || !evacuationPlan.approved || evacuationPlan.isolated || evacuationPlan.total_occupants <= 0) return;
    const elapsed = Math.max(0, clockSec - evacStartClockRef.current);
    const dur = Math.max(30, evacuationPlan.estimated_completion_sec || 300);
    const frac = Math.min(1, elapsed / dur);
    const evacDone = Math.round(evacuationPlan.people_assigned_to_routes * frac);
    const awaiting = Math.max(0, evacuationPlan.total_occupants - evacDone);
    if (evacDone !== evacuationPlan.people_evacuated) {
      setEvacuationPlan((prev) => prev ? { ...prev, people_evacuated: evacDone, people_awaiting: awaiting } : prev);
    }
  }, [clockSec, evacuationPlan?.approved, evacuationPlan?.evacuation_id]);

  // Helper: recalculate dynamic diversion + active evacuation whenever a disaster or secondary disaster hits!
  const refreshDiversionAndEvacuation = useCallback(
    async (scnObj?: ScenarioData, notify = false) => {
      const target = scnObj || scenarioRef.current;
      if (!target) return;
      try {
        const redist = await api.redistributeTraffic(target.scenario_id, { vehicles_per_od: 12 });
        setRedistribution(redist);
        if (redist.plans.length > 0 && !diversionComparison) {
          setDiversionComparison({
            scenario_id: redist.scenario_id,
            revision: redist.revision,
            ...redist.plans[0],
          });
        } else if (diversionComparison) {
          const fresh = await api.getAlternativeRoutes(target.scenario_id, {
            start_node: diversionComparison.start_node,
            target_node: diversionComparison.target_node,
            vehicle_type: diversionComparison.vehicle_type,
            k: 3,
          });
          setDiversionComparison(fresh);
        }
        if (autoDiversionRef.current) {
          setApplyDiversionSeq({ seq: applyDivCtrRef.current++ });
        }
        const curEvac = evacPlanRef.current;
        if (curEvac) {
          const reEvac = await api.planEvacuation(target.scenario_id, {
            facility_id: curEvac.facility_id,
            incident_type: curEvac.incident_type,
            occupants: curEvac.total_occupants,
          });
          setEvacuationPlan((prev) => ({
            ...reEvac,
            approved: prev?.approved,
            people_evacuated: prev?.people_evacuated ?? 0,
          }));
        }
        if (notify) {
          setToast(`Secondary disaster detected: routes recalculated (${redist.metrics.vehicles_rerouted} rerouted · ${redist.metrics.alternative_routes_available} alt routes).`);
        }
      } catch {
        /* keep latest visible state during transient failure */
      }
    },
    [diversionComparison],
  );

  // Automatic Storm Surge Demo: if the user doesn't manually add a flood,
  // automatically trigger the real backend Ourem Creek flood + Old Patto Bridge closure
  // and preview backend-generated recovery shuttles! (Never fakes any metric.)
  useEffect(() => {
    if (!autoStorm || legacyMode || !scenario || !manifest || !baselineSnap) return;
    if (userInteractedRef.current || autoFiredRef.current || scenario.events.length > 0) return;
    if (!manifest.flood_presets?.length) return;

    const timer = window.setTimeout(async () => {
      if (userInteractedRef.current || autoFiredRef.current) return;
      autoFiredRef.current = true;
      try {
        const eventsToApply: ScenarioEvent[] = [];
        if (manifest.bridges.some((b) => b.id === 'BR-PATTO')) {
          eventsToApply.push({ kind: 'bridge_close', target: 'BR-PATTO', modes: ['walk', 'bus'] });
        }
        eventsToApply.push({
          kind: 'flood_polygon',
          polygon: manifest.flood_presets[0].polygon,
          severity_buffer_m: 0,
          assumed_closure: true,
        });
        setBusy('Auto-Storm: applying flood & bridge closure…');
        const res = await api.commitEvents(scenario.scenario_id, scenario.revision, eventsToApply);
        const [sc, snap] = await Promise.all([api.getScenario(scenario.scenario_id), api.getSnapshot(res.snapshot_id)]);
        setScenario(sc);
        setDisruptedSnap(snap);
        setPhase('disrupted');
        // Automatically evaluate recovery shuttles so amber detour & chevrons appear live!
        const planRes = await api.createPlan({
          snapshot_id: snap.snapshot_id,
          max_buses: maxBuses,
          max_drivers: maxDrivers,
          max_bus_hours: maxBusHours,
          operating_hours: 4.0,
          bus_capacity: busCapacity,
          use_demand: manifest.has_demand,
        });
        setPlan(planRes.plan);
        setSelectedPlanOptionId(planRes.plan.options[0]?.option_id || '');
        if (autoResponseRef.current) {
          void triggerResponsePlan(sc, true);
        }
        void refreshDiversionAndEvacuation(sc, false);
        setToast(`Auto-Storm active: ${snap.metrics.complete_served}/${snap.metrics.eligible_pairs} reachable · Diversion & response ready`);
      } catch {
        // Ignore if scenario changed mid-flight
      } finally {
        setBusy('');
      }
    }, 3500);

    return () => window.clearTimeout(timer);
  }, [autoStorm, legacyMode, scenario, manifest, baselineSnap, maxBuses, maxDrivers, maxBusHours, busCapacity]);

  const triggerPreview = async (ev: ScenarioEvent) => {
    if (!scenario) return;
    userInteractedRef.current = true;
    setError('');
    setPendingEvent(ev);
    try {
      const pv = await api.previewEvent(scenario.scenario_id, ev);
      setPreview(pv);
    } catch (e: any) {
      setPreview(null);
      setError(e.message);
    }
  };

  const commitEvent = async (ev: ScenarioEvent) => {
    if (!scenario) return;
    userInteractedRef.current = true;
    setBusy('Applying disaster & rerouting…');
    setError('');
    setPlan(null);
    setStress(null);
    setRecoveredSnap(null);
    try {
      const res = await api.commitEvents(scenario.scenario_id, scenario.revision, [ev]);
      const [sc, snap] = await Promise.all([api.getScenario(scenario.scenario_id), api.getSnapshot(res.snapshot_id)]);
      setScenario(sc);
      setDisruptedSnap(snap);
      setPhase('disrupted');
      setPendingEvent(null);
      setPreview(null);
      setDraftPolygon([]);
      setSelectedJourney(null);
      if (autoResponseRef.current) {
        void triggerResponsePlan(sc, true);
      }
      void refreshDiversionAndEvacuation(sc, scenario.events.length > 0);
      setToast(`Disruption rev ${sc.revision}: ${snap.metrics.complete_served}/${snap.metrics.eligible_pairs} reachable`);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy('');
    }
  };

  const handleUndo = async (eventId?: string) => {
    if (!scenario || !scenario.events.length) return;
    setBusy('Rebuilding masks…');
    setError('');
    setPlan(null);
    setStress(null);
    setRecoveredSnap(null);
    try {
      const res = await api.undoEvent(scenario.scenario_id, scenario.revision, eventId);
      const [sc, snap] = await Promise.all([api.getScenario(scenario.scenario_id), api.getSnapshot(res.snapshot_id)]);
      setScenario(sc);
      setDisruptedSnap(snap);
      setPhase(sc.events.length ? 'disrupted' : 'baseline');
      setSelectedJourney(null);
      setToast(`Event removed. Active failures: ${sc.events.length}`);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy('');
    }
  };

  const handleReset = async () => {
    if (!scenario) return;
    setBusy('Resetting scenario…');
    setError('');
    setPlan(null);
    setStress(null);
    setCriticality(null);
    setRecoveredSnap(null);
    setDraftPolygon([]);
    setPendingEvent(null);
    setPreview(null);
    setEqCommand({ seq: eqSeqRef.current++, action: 'reset' });
    setEqTelemetry(null);
    eqCollapseIdRef.current = null;
    setFollowVehicleId(null);
    activeVehicleStatesRef.current = {};
    try {
      const latestScn = await api.getScenario(scenario.scenario_id);
      const res = await api.resetScenario(latestScn.scenario_id, latestScn.revision);
      const [sc, snap] = await Promise.all([api.getScenario(scenario.scenario_id), api.getSnapshot(res.snapshot_id)]);
      setScenario(sc);
      setBaselineSnap(snap);
      setDisruptedSnap(snap);
      setPhase('baseline');
      setSelectedJourney(null);
      if (manifest) {
        api.getResponseStations(manifest.dataset_id, sc.scenario_id).then((rRes) => {
          if (rRes.facilities) setFacilities(rRes.facilities);
          setResponsePlan({
            scenario_id: sc.scenario_id,
            revision: sc.revision,
            status: 'idle',
            incidents: [],
            missions: [],
            unassigned_requirements: [],
            stations: rRes.stations,
            facilities: rRes.facilities,
            fleet: rRes.fleet,
            metrics: null,
          });
        }).catch(() => {});
      }
      setFollowHudInfo(null);
      setSelectedFacilityId(null);
      setDiversionComparison(null);
      setRedistribution(null);
      setEvacuationPlan(null);
      setHeatmapMode('off');
      setRouteFocusMode('all');
      setApplyDiversionSeq({ seq: applyDivCtrRef.current++, clear: true });
      setToast('Reset to normal baseline.');
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy('');
    }
  };

  const handleFindPlans = async () => {
    if (!disruptedSnap || !manifest) return;
    setBusy('Optimizing recovery shuttles…');
    setError('');
    setStress(null);
    setInspectorTab('plans');
    setDrawerOpen(true);
    try {
      const res = await api.createPlan({
        snapshot_id: disruptedSnap.snapshot_id,
        max_buses: maxBuses,
        max_drivers: maxDrivers,
        max_bus_hours: maxBusHours,
        operating_hours: 4.0,
        bus_capacity: busCapacity,
        weights,
        use_demand: manifest.has_demand,
      });
      setPlan(res.plan);
      setSelectedPlanOptionId(res.plan.options[0]?.option_id || '');
      setToast(`Evaluated ${res.plan.evaluated_subset_count} feasible plan(s).`);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy('');
    }
  };

  const handleDecision = async (action: 'approve' | 'reject') => {
    if (!plan || !selectedPlanOptionId) return;
    if (!operatorName.trim()) {
      setError('Enter an operator name before signing off.');
      return;
    }
    setBusy(action === 'approve' ? 'Activating recovery snapshot…' : 'Recording rejection…');
    setError('');
    try {
      const res = await api.submitDecision(plan.plan_id, {
        plan_revision: plan.plan_revision,
        plan_option_id: selectedPlanOptionId,
        action,
        operator: operatorName.trim(),
        notes: approvalNotes.trim(),
      });
      if (res.recovered_snapshot_id) {
        const snap = await api.getSnapshot(res.recovered_snapshot_id);
        setRecoveredSnap(snap);
        setPhase('recovered');
        setToast(`Approved! Snapshot ${snap.snapshot_id} active.`);
      } else {
        setToast('Plan rejected and logged.');
      }
      setPlan((prev) =>
        prev ? { ...prev, plan_revision: res.decision.plan_revision, status: res.decision.status } : prev,
      );
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy('');
    }
  };

  const handleStress = async () => {
    if (!plan) return;
    setBusy('Running isolated stress suite…');
    setError('');
    setInspectorTab('stress');
    setDrawerOpen(true);
    try {
      const opt = plan.options.find((o) => o.option_id === selectedPlanOptionId) || plan.options[0];
      const res = await api.runStress(plan.plan_id, opt?.rank || 1);
      setStress(res);
      setToast(`Stress complete. Worst case: ${res.lowest_post_failure_pct}%.`);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy('');
    }
  };

  const handleCriticality = async () => {
    if (!activeSnap) return;
    setBusy('Ranking critical infrastructure…');
    setError('');
    setInspectorTab('stress');
    setDrawerOpen(true);
    try {
      const res = await api.runCriticality(activeSnap.snapshot_id, 20);
      setCriticality(res);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy('');
    }
  };

  // Handle earthquake debris footprints emitted by Rapier 3D physics
  const handleEqDebris = useCallback(
    async (eqPhase: 'provisional' | 'settled', footprints: DebrisFootprintPayload[], simTimeSec: number) => {
      const scn = scenarioRef.current;
      const collapseId = eqCollapseIdRef.current;
      const buildingId = eqBuildingIdRef.current;
      if (!scn || !collapseId || !footprints.length) return;

      // Always fetch latest revision to avoid stale 409 during rapid provisional->settled handoff
      try {
        const latestScn = await api.getScenario(scn.scenario_id);
        const evId = `${collapseId}-${eqPhase}-${footprints.length}`;
        const res = await api.commitEvents(latestScn.scenario_id, latestScn.revision, [
          {
            kind: 'earthquake_debris',
            event_id: evId,
            collapse_id: collapseId,
            building_id: buildingId,
            eq_phase: eqPhase,
            simulation_time_sec: simTimeSec,
            debris_footprints: footprints as any,
            coordinate_space: 'district-local-metres-x-east-z-south',
            severity: eqSeverity,
          },
        ]);
        const [sc, snap] = await Promise.all([api.getScenario(latestScn.scenario_id), api.getSnapshot(res.snapshot_id)]);
        setScenario(sc);
        setDisruptedSnap(snap);
        setPhase('disrupted');
        if (eqPhase === 'settled') {
          setToast(
            `Rubble settled: ${snap.metrics.complete_served}/${snap.metrics.eligible_pairs} reachable · computing recovery…`,
          );
          // Automatically run existing recovery optimization on debris-blocked graph!
          if (manifest) {
            const planRes = await api.createPlan({
              snapshot_id: snap.snapshot_id,
              max_buses: maxBuses,
              max_drivers: maxDrivers,
              max_bus_hours: maxBusHours,
              operating_hours: 4.0,
              bus_capacity: busCapacity,
              use_demand: manifest.has_demand,
            });
            setPlan(planRes.plan);
            setSelectedPlanOptionId(planRes.plan.options[0]?.option_id || '');
            // Trigger simulated emergency response concurrently on the same debris-blocked revision!
            if (autoResponseRef.current) {
              await triggerResponsePlan(sc, true);
              setInspectorTab('response');
            } else {
              setInspectorTab('plans');
            }
            setDrawerOpen(true);
            setToast(
              `Earthquake blocked ${snap.mask_summary.closed_bus_segment_ids.length} road seg(s): ${snap.metrics.complete_served}/${snap.metrics.eligible_pairs} reachable`,
            );
          }
        }
      } catch (e: any) {
        setError(`Debris update failed: ${e.message}`);
      }
    },
    [eqSeverity, manifest, maxBuses, maxDrivers, maxBusHours, busCapacity],
  );

  const previewEarthquakeSelection = useCallback(
    async (buildingIds: string[], zoneId = '') => {
      if (!scenario || !manifest || !buildingIds.length) return;
      userInteractedRef.current = true;
      setAutoStorm(false);
      setEqSelectedIds(buildingIds);
      setEqActiveZoneId(zoneId);
      try {
        const latestScn = await api.getScenario(scenario.scenario_id);
        const eqInfo = await api.startEarthquake(latestScn.scenario_id, {
          expected_revision: latestScn.revision,
          building_ids: buildingIds,
          severity: eqSeverity,
          duration_sec: eqDurationSec,
          seed: 202701,
          simulation_time_sec: clockSec,
        });
        const bList = eqInfo.buildings;
        eqCollapseIdRef.current = eqInfo.collapse_id;
        eqBuildingIdRef.current = bList[0]?.buildingId ?? null;
        setEqCommand({
          seq: eqSeqRef.current++,
          action: 'preview',
          config: {
            collapseId: eqInfo.collapse_id,
            buildings: bList,
            severity: eqSeverity,
            durationSec: eqDurationSec,
            seed: eqInfo.seed,
            noShake: eqNoShake,
          },
        });
        if (bList.length === 1) {
          setToast(`Selected ${bList[0].name} (${bList[0].estimatedHeightM} m · ${bList[0].heightSource}).`);
        } else {
          setToast(`Selected ${bList.length} buildings for staggered zone earthquake.`);
        }
      } catch (e: any) {
        setError(e.message);
      }
    },
    [scenario, manifest, eqSeverity, eqDurationSec, eqNoShake, clockSec],
  );

  const handleOpenEarthquake = async () => {
    userInteractedRef.current = true;
    setAutoStorm(false);
    setEditMode('earthquake');
    setControlsOpen(true);
    setViewMode('3d');
    if (!manifest || !scenario) return;
    try {
      let list = eqBuildings;
      if (!list.length) {
        const res = await api.getBuildings(manifest.dataset_id, true);
        list = res.buildings;
        setEqBuildings(list);
        setEqZonePresets(res.zone_presets || []);
      }
      const validIds = eqSelectedIds.filter((id) => list.some((b) => b.buildingId === id));
      const targetIds = validIds.length ? validIds : list.length ? [list[0].buildingId] : [];
      if (!targetIds.length) return;
      await previewEarthquakeSelection(targetIds, eqActiveZoneId);
    } catch (e: any) {
      setError(e.message);
    }
  };

  const handleSelectZonePreset = async (preset: EarthquakeZonePreset) => {
    await previewEarthquakeSelection(preset.building_ids, preset.id);
  };

  const handleSimulateEarthquake = async () => {
    if (!scenario || !manifest || !eqSelectedIds.length) return;
    userInteractedRef.current = true;
    setAutoStorm(false);
    setError('');
    setBusy('Starting Rapier 3D earthquake collapse…');
    try {
      const latestScn = await api.getScenario(scenario.scenario_id);
      const eqInfo = await api.startEarthquake(latestScn.scenario_id, {
        expected_revision: latestScn.revision,
        building_ids: eqSelectedIds,
        severity: eqSeverity,
        duration_sec: eqDurationSec,
        seed: 202701,
        simulation_time_sec: clockSec,
      });
      const bList = eqInfo.buildings;
      eqCollapseIdRef.current = eqInfo.collapse_id;
      eqBuildingIdRef.current = bList[0]?.buildingId ?? null;
      setEqCommand({
        seq: eqSeqRef.current++,
        action: 'simulate',
        simTimeSec: clockSec,
        config: {
          collapseId: eqInfo.collapse_id,
          buildings: bList,
          severity: eqSeverity,
          durationSec: eqDurationSec,
          seed: eqInfo.seed,
          noShake: eqNoShake,
        },
      });
      // Slow clock automatically to 1x during collapse for clear real-time physics
      setSpeed(1);
      setPlaying(true);
      const label = bList.length > 1 ? `${bList.length} buildings` : bList[0]?.name || 'building';
      setToast(`Simulating hypothetical staggered collapse of ${label} (1× physics)…`);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy('');
    }
  };

  const handleClearDebris = async () => {
    const cid = eqCollapseIdRef.current;
    if (!scenario || !cid) return;
    setBusy('Clearing debris restrictions…');
    setError('');
    try {
      const latestScn = await api.getScenario(scenario.scenario_id);
      const res = await api.clearDebris(latestScn.scenario_id, latestScn.revision, cid);
      const [sc, snap] = await Promise.all([api.getScenario(latestScn.scenario_id), api.getSnapshot(res.snapshot_id)]);
      setScenario(sc);
      setDisruptedSnap(snap);
      setPhase(sc.events.length ? 'disrupted' : 'baseline');
      setEqCommand({ seq: eqSeqRef.current++, action: 'clear' });
      // Replan emergency response after explicit debris clearance restores access!
      if (sc.events.length) {
        void triggerResponsePlan(sc, autoResponseRef.current);
      } else {
        setResponsePlan((prev) =>
          prev ? { ...prev, revision: sc.revision, incidents: [], missions: [], unassigned_requirements: [], metrics: null } : prev,
        );
        setFollowVehicleId(null);
      }
      setToast('Debris cleared. Overlapping closures remain active; buildings remain absent until reset.');
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy('');
    }
  };

  const handleSelect3DBuilding = useCallback(
    async (buildingId: string) => {
      if (isReadOnly) return;
      await previewEarthquakeSelection([buildingId], '');
    },
    [isReadOnly, previewEarthquakeSelection],
  );

  const handleCoordinatePick = async (coord: LonLat) => {
    if (isReadOnly || !manifest) return;
    if (editMode === 'flood') {
      setDraftPolygon((prev) => [...prev, coord]);
      return;
    }
    try {
      const res = await api.findNearby(manifest.dataset_id, coord[0], coord[1], 180);
      const top = res.candidates[0];
      if (!top) return;
      if (top.feature_kind === 'bridge') {
        triggerPreview({ kind: 'bridge_close', target: top.target, modes: ['walk', 'bus'] });
      } else if (top.feature_kind === 'link') {
        triggerPreview({ kind: 'link_close', target: top.target, modes: ['walk', 'bus'] });
      } else if (top.feature_kind === 'stop') {
        triggerPreview({ kind: 'stop_close', target: top.target, stop_mode: stopClosureMode });
      }
      setControlsOpen(true);
    } catch (e: any) {
      setError(e.message);
    }
  };

  const handleFeatureSelect = (kind: 'bridge' | 'link' | 'stop', target: string) => {
    if (isReadOnly) return;
    const label = kind === 'bridge' ? manifest?.bridges.find((item) => item.id === target)?.name : kind === 'stop' ? manifest?.stops.find((item) => item.id === target)?.name : features?.features.find((item) => String(item.properties.id) === target)?.properties.name;
    if (scenario) window.localStorage.setItem('routerelief-selected-asset', JSON.stringify({ scenarioId: scenario.scenario_id, id: target, kind, name: label ?? target, at: Date.now() }));
    if (kind === 'bridge') triggerPreview({ kind: 'bridge_close', target, modes: ['walk', 'bus'] });
    else if (kind === 'link') triggerPreview({ kind: 'link_close', target, modes: ['walk', 'bus'] });
    else triggerPreview({ kind: 'stop_close', target, stop_mode: stopClosureMode });
  };

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const scenarioId = params.get('scenario_id');
    const selectedId = params.get('selected_asset_id');
    const selectedKind = params.get('selected_asset_kind');
    const selectedName = params.get('selected_asset_name');
    const applySelection = (id: string, kind: string, name?: string) => {
      if (isReadOnly) return;
      if (kind !== 'bridge' && kind !== 'segment' && kind !== 'stop' && kind !== 'route') return;
      const targetKind: 'bridge' | 'link' | 'stop' = kind === 'bridge' ? 'bridge' : kind === 'stop' ? 'stop' : 'link';
      if (kind === 'route') {
        if (scenario) window.localStorage.setItem('routerelief-selected-asset', JSON.stringify({ scenarioId: scenario.scenario_id, id, kind, name: name ?? id, at: Date.now() }));
        if (manifest?.routes.some((route) => route.id === id)) void triggerPreview({ kind: 'route_suspend', target: id, label: name ?? id });
        else setToast(`${name ?? id} selected from the shared map.`);
      } else {
        if (name) window.localStorage.setItem('routerelief-selected-asset', JSON.stringify({ scenarioId: scenario?.scenario_id, id, kind: targetKind, name, at: Date.now() }));
        handleFeatureSelect(targetKind, id);
      }
      setControlsOpen(true);
    };
    if (scenario && scenarioId === scenario.scenario_id && selectedId && selectedKind) applySelection(selectedId, selectedKind, selectedName ?? undefined);
    const onStorage = (event: StorageEvent) => {
      if (event.key !== 'routerelief-selected-asset' || !event.newValue) return;
      try {
        const selection = JSON.parse(event.newValue) as { scenarioId?: string; id?: string; kind?: string; name?: string };
        if (selection.scenarioId === scenario?.scenario_id && selection.id && selection.kind) applySelection(selection.id, selection.kind, selection.name);
      } catch { /* Ignore malformed selection broadcasts. */ }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [scenario?.scenario_id, manifest, features]);

  const closeDraftPolygon = () => {
    if (draftPolygon.length < 3) {
      setError('Click at least 3 distinct vertices before closing the polygon.');
      return;
    }
    triggerPreview({
      kind: 'flood_polygon',
      polygon: [...draftPolygon, draftPolygon[0]],
      severity_buffer_m: floodBufferM,
      assumed_closure: true,
    });
  };

  const eqGroupedBuildings = useMemo(() => {
    const groups: Record<string, BuildingSpec[]> = {};
    for (const b of eqBuildings) {
      const z = b.zone || 'Panjim';
      groups[z] = groups[z] || [];
      groups[z].push(b);
    }
    return Object.entries(groups);
  }, [eqBuildings]);

  const activeSnap = useMemo<SnapshotData | null>(() => {
    if (phase === 'baseline') return baselineSnap;
    if (phase === 'recovered') return recoveredSnap || disruptedSnap;
    return disruptedSnap;
  }, [phase, baselineSnap, disruptedSnap, recoveredSnap]);

  const selectedPlanOption = useMemo(
    () => plan?.options.find((o) => o.option_id === selectedPlanOptionId) || null,
    [plan, selectedPlanOptionId],
  );

  const journeyMatrix = useMemo(() => {
    const map: Record<string, Record<string, JourneyRecord>> = {};
    for (const j of activeSnap?.journeys || []) {
      map[j.origin_id] = map[j.origin_id] || {};
      map[j.origin_id][j.service_type] = j;
    }
    return map;
  }, [activeSnap]);

  const searchableItems = useMemo(() => {
    if (!manifest || !features) return [];
    const items: { kind: 'bridge' | 'link' | 'stop'; id: string; label: string; meta: string }[] = [];
    for (const b of manifest.bridges) {
      items.push({ kind: 'bridge', id: b.id, label: b.name, meta: `Bridge ${b.id} · layer ${b.layer}` });
    }
    const seen = new Set<string>();
    for (const f of features.features) {
      if (f.geometry.type !== 'LineString' || f.properties.bridge_id) continue;
      const phys = String(f.properties.physical_id || f.id);
      if (seen.has(phys)) continue;
      seen.add(phys);
      items.push({
        kind: 'link',
        id: phys,
        label: f.properties.name,
        meta: `${f.properties.kind}${f.properties.oneway ? ' · one-way' : ''}`,
      });
    }
    for (const s of manifest.stops) {
      items.push({ kind: 'stop', id: s.id, label: s.name, meta: `Stop ${s.id}` });
    }
    const q = searchQuery.trim().toLowerCase();
    return q ? items.filter((it) => `${it.label} ${it.id} ${it.meta}`.toLowerCase().includes(q)) : items;
  }, [manifest, features, searchQuery]);

  if (legacyMode) {
    return (
      <Suspense fallback={<div className="webgl-fallback">Loading Legacy M0 view…</div>}>
        <LegacyDemoView onBack={() => setLegacyMode(false)} />
      </Suspense>
    );
  }

  const m = activeSnap?.metrics;
  const minTime = baselineSnap?.departure_sec ?? 8 * 3600;
  const maxTime = baselineSnap?.return_deadline_sec ?? 12 * 3600;
  const hasDisasters = (scenario?.events.length || 0) > 0 && phase !== 'baseline';

  return (
    <div className="hud-shell">
      {/* FULL-VIEWPORT 3D CITY (or 2D schematic fallback) */}
      <div className="canvas-layer">
        {manifest &&
          (viewMode === '3d' ? (
            <Suspense fallback={<div className="webgl-fallback">Initializing 3D city engine…</div>}>
              <CityScene3D
                manifest={manifest}
                features={features}
                maskSummary={activeSnap?.mask_summary || null}
                phase={phase}
                activeShuttles={recoveredSnap?.active_shuttles || []}
                previewShuttles={selectedPlanOption?.corridors || []}
                featuredRoutes={activeSnap?.featured_routes || []}
                selectedJourney={selectedJourney}
                highlightSegmentIds={preview?.affected_segments.map((s) => s.id) || []}
                editMode={editMode}
                draftPolygon={draftPolygon}
                clockSec={clockSec}
                followBus={followBus}
                topDown={topDown}
                dayProgress={dayProgress}
                onSelectFeature={handleFeatureSelect}
                onMapClickCoord={handleCoordinatePick}
                onSelectBuilding={handleSelect3DBuilding}
                eqCommand={eqCommand}
                onEqDebris={handleEqDebris}
                onEqTelemetry={setEqTelemetry}
                responsePlan={responsePlan}
                responseOverlays={responseOverlays}
                followVehicleId={followVehicleId}
                onFollowVehicle={(vid) => {
                  setFollowVehicleId(vid);
                  if (!vid) setFollowHudInfo(null);
                }}
                onFollowHudUpdate={setFollowHudInfo}
                onCivilianVehiclesUpdate={setCivilianVehicles}
                onLiveDelaysUpdate={setLiveDelays}
                focusMissionSeq={focusMissionSeq}
                activeVehicleStatesRef={activeVehicleStatesRef}
                facilities={facilities}
                visibleFacilityCategories={visibleFacilityCategories}
                selectedFacilityId={selectedFacilityId}
                onSelectFacility={(fid) => setSelectedFacilityId(fid)}
                focusFacilitySeq={focusFacilitySeq}
                diversionComparison={diversionComparison}
                redistribution={redistribution}
                evacuationPlan={evacuationPlan}
                routeFocusMode={routeFocusMode}
                heatmapMode={heatmapMode}
                autoDiversion={autoDiversion}
                applyDiversionSeq={applyDiversionSeq}
                focusRouteBoundsSeq={focusRouteBoundsSeq}
                onLiveTrafficStats={setLiveTrafficStats}
                onSelectVehicleForComparison={async (vid) => {
                  setSelectedCompVehicleId(vid);
                  if (!scenario) return;
                  const m = (responsePlan?.missions || []).find((x) => x.vehicle_id === vid);
                  if (m && m.origin_node_id && m.staging_node_id) {
                    try {
                      const alt = await api.getAlternativeRoutes(scenario.scenario_id, {
                        start_node: m.origin_node_id,
                        target_node: m.staging_node_id,
                        vehicle_type: m.vehicle_type,
                        k: 3,
                      });
                      setDiversionComparison(alt);
                    } catch { /* ignore */ }
                  }
                }}
              />
            </Suspense>
          ) : (
            <div className="map2d-dark-wrap">
              <NetworkMap2D
                manifest={manifest}
                features={features}
                maskSummary={activeSnap?.mask_summary || null}
                phase={phase}
                activeShuttles={recoveredSnap?.active_shuttles || []}
                previewShuttles={selectedPlanOption?.corridors || []}
                selectedJourney={selectedJourney}
                highlightSegmentIds={preview?.affected_segments.map((s) => s.id) || []}
                editMode={editMode === 'earthquake' ? 'inspect' : editMode}
                draftPolygon={draftPolygon}
                clockSec={clockSec}
                onSelectFeature={handleFeatureSelect}
                onMapClickCoord={handleCoordinatePick}
              />
            </div>
          ))}
      </div>

      {/* FLOATING TOP BAR */}
      <header className="hud-topbar">
        <div className={`hud-card brand-chip ${hasDisasters ? 'alert-active' : ''}`}>
          <div>
            <small className="brand-kicker">49 RAPTORS · SC-1</small>
            <div className="brand-title">RouteRelief</div>
            <small className="brand-provenance">{manifest?.is_synthetic ? 'SYNTHETIC DATA' : 'MAPPED DATA'} · SIMULATED INCIDENTS</small>
          </div>
          {hasDisasters && (
            <div className="hazard-badge">
              <span className="pulse-dot" />
              {phase === 'recovered' ? 'RECOVERY ACTIVE' : `HAZARD · ${scenario?.events.length} EVENT${scenario!.events.length > 1 ? 'S' : ''}`}
            </div>
          )}
        </div>

        {/* Phase switcher pills */}
        <div className="hud-card phase-cluster">
          {(
            [
              ['baseline', 'Baseline', baselineSnap],
              ['disrupted', 'Disrupted', disruptedSnap],
              ['recovered', 'Recovered', recoveredSnap],
            ] as const
          ).map(([p, label, snap]) => (
            <button
              key={p}
              className={`hud-phase-btn phase-${p} ${phase === p ? 'active' : ''}`}
              disabled={p === 'recovered' && !recoveredSnap}
              onClick={() => setPhase(p)}
            >
              <span>{label}</span>
              <strong>{snap ? `${snap.metrics.complete_served}/${snap.metrics.eligible_pairs}` : '–'}</strong>
              <small>{snap ? `${snap.metrics.complete_pct}%` : 'n/a'}</small>
            </button>
          ))}
          {m?.comparison?.gain_pp_vs_disrupted !== null && m?.comparison?.gain_pp_vs_disrupted !== undefined && (
            <div className="hud-kpi-gain">
              <span>GAIN</span>
              <strong>{m.comparison.gain_pp_vs_disrupted >= 0 ? `+${m.comparison.gain_pp_vs_disrupted}` : m.comparison.gain_pp_vs_disrupted} pp</strong>
            </div>
          )}
        </div>

        {/* Compact action toolbar */}
        <div className="hud-card action-cluster">
          {!isReadOnly && (
            <>
              <button
                className={`hud-btn ${drawerOpen && inspectorTab === 'response' ? 'active-cyan' : ''}`}
                onClick={() => {
                  setInspectorTab('response');
                  setDrawerOpen(true);
                }}
                title="Simulated Emergency Response fleet & dispatch"
              >
                Response{responsePlan?.missions?.length ? ` (${responsePlan.missions.length})` : ''}
              </button>
              <button
                className={`hud-btn ${editMode === 'earthquake' ? 'active-red' : ''}`}
                onClick={handleOpenEarthquake}
                title="Interactive Rapier 3D earthquake & building collapse"
              >
                Earthquake
              </button>
              <button
                className={`hud-btn ${autoStorm ? 'active-cyan' : ''}`}
                onClick={() => {
                  const next = !autoStorm;
                  setAutoStorm(next);
                  if (!next) userInteractedRef.current = true;
                }}
                title="Automatically triggers illustrative flood & bridge disruption if none added"
              >
                {autoStorm ? 'Auto-Storm: ON' : 'Auto-Storm: OFF'}
              </button>
            </>
          )}
          <button className={`hud-btn ${followBus ? 'active-cyan' : ''}`} onClick={() => setFollowBus((v) => !v)}>
            {followBus ? 'Following Bus' : 'Follow Bus'}
          </button>
          {viewMode === '3d' && (
            <button className="hud-btn" onClick={() => setTopDown((v) => !v)}>
              {topDown ? '3D Tilt' : 'Top-Down'}
            </button>
          )}
          <button className="hud-btn" onClick={() => setViewMode((v) => (v === '3d' ? '2d' : '3d'))}>
            {viewMode === '3d' ? '2D View' : '3D City'}
          </button>
          {!isReadOnly && (
            <>
              <button className={`hud-btn ${controlsOpen ? 'active-cyan' : ''}`} onClick={() => setControlsOpen((v) => !v)}>
                Controls
              </button>
              <button className={`hud-btn ${drawerOpen ? 'active-cyan' : ''}`} onClick={() => setDrawerOpen((v) => !v)}>
                Inspector
              </button>
              <button className="hud-btn subtle" onClick={() => setLegacyMode(true)}>
                M0
              </button>
              <button className="hud-btn" onClick={() => {
                const target = new URL(import.meta.env.VITE_DASHBOARD_URL?.trim() || 'http://127.0.0.1:5173/');
                if (scenario?.scenario_id) target.searchParams.set('scenario_id', scenario.scenario_id);
                try {
                  const selected = JSON.parse(window.localStorage.getItem('routerelief-selected-asset') || 'null') as { scenarioId?: string; id?: string; kind?: string; name?: string } | null;
                  if (selected && selected.scenarioId === scenario?.scenario_id && selected.id && selected.kind) {
                    target.searchParams.set('selected_asset_id', selected.id);
                    target.searchParams.set('selected_asset_kind', selected.kind);
                    if (selected.name) target.searchParams.set('selected_asset_name', selected.name);
                  }
                } catch { /* The scenario link still works if saved selection data is malformed. */ }
                window.open(target.toString(), '_blank', 'noopener,noreferrer');
              }} title="Open this scenario in the operations dashboard">Dashboard</button>
            </>
          )}
        </div>
      </header>

      {/* TOAST / STATUS */}
      {(error || busy || toast) && (
        <div className={`hud-toast ${error ? 'toast-err' : ''}`} role="status">
          <span>{error || busy || toast}</span>
          {(error || toast) && !busy && (
            <button className="hud-x" onClick={() => { setError(''); setToast(''); }}>×</button>
          )}
        </div>
      )}

      {/* COLLAPSIBLE FLOATING LEFT CONTROL PANEL */}
      {!isReadOnly && controlsOpen && (
        <aside className="hud-panel hud-left">
          <div className="panel-scroll">
            <div className="hud-section">
              <div className="row-between">
                <h3>City & Schedule</h3>
                {manifest?.is_synthetic && <span className="tag-synth">Synthetic schedule</span>}
              </div>
              <label className="hud-field">
                <span>Dataset</span>
                <select value={datasetId} onChange={(e) => setDatasetId(e.target.value)}>
                  {datasets.map((d) => (
                    <option key={d.dataset_id} value={d.dataset_id}>
                      {d.name} ({d.eligible_pair_count})
                    </option>
                  ))}
                </select>
              </label>
              <div className="grid-2">
                <label className="hud-field">
                  <span>Date</span>
                  <select value={serviceDate} onChange={(e) => { setServiceDate(e.target.value); recreateScenario(e.target.value, profile); }}>
                    {(manifest?.available_dates || []).map((d) => (
                      <option key={d} value={d}>{d === '2027-01-26' ? `${d} (Holiday)` : d}</option>
                    ))}
                  </select>
                </label>
                <label className="hud-field">
                  <span>Profile</span>
                  <select value={profile} onChange={(e) => { const np = e.target.value as ProfileMode; setProfile(np); recreateScenario(serviceDate, np); }}>
                    <option value="standard">Standard</option>
                    <option value="step_free">Step-free</option>
                    <option value="step_free_strict">Step-free strict</option>
                    <option value="night_lit">Night lighting</option>
                  </select>
                </label>
              </div>
              {manifest && (
                <div className="micro-stats">
                  <span>Iso: <b>{m?.isolated_zone_count ?? '–'}</b></span>
                  <span>Partial: <b>{m?.partial_only ?? '–'}</b></span>
                  <span>Avg: <b>{m?.avg_outbound_min != null ? `${m.avg_outbound_min}m` : 'N/A'}</b></span>
                  <span>Rev: <b>{scenario?.revision ?? 0}</b></span>
                </div>
              )}
            </div>

            <div className="hud-section">
              <h3>Disruptions</h3>
              <div className="hud-tabs">
                {([['presets', 'Presets'], ['earthquake', 'Quake'], ['inspect', 'Search'], ['flood', 'Flood'], ['transit', 'Transit']] as const).map(([id, label]) => (
                  <button key={id} className={editMode === id ? 'hud-tab active' : 'hud-tab'} onClick={() => setEditMode(id)}>
                    {label}
                  </button>
                ))}
              </div>

              {editMode === 'earthquake' && (
                <div className="stack-xs">
                  <div className="tag-synth">Hypothetical simulation · Not a structural forecast</div>
                  {eqZonePresets.length > 0 && (
                    <div className="stack-xs">
                      <span className="hud-mini-label">Zone Quake (3 staggered buildings)</span>
                      <div className="hud-zone-grid">
                        {eqZonePresets.map((zp) => (
                          <button
                            key={zp.id}
                            className={`hud-zone-btn ${eqActiveZoneId === zp.id ? 'active' : ''}`}
                            disabled={Boolean(busy)}
                            onClick={() => void handleSelectZonePreset(zp)}
                            title={zp.description}
                          >
                            <strong>{zp.name}</strong>
                            <span>{zp.building_ids.length} bldgs</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  <label className="hud-field">
                    <span>Featured building ({eqBuildings.length} across Panjim — or click any 3D building)</span>
                    <select
                      value={eqSelectedIds.length === 1 ? eqSelectedIds[0] : ''}
                      onChange={(e) => {
                        if (e.target.value) void handleSelect3DBuilding(e.target.value);
                      }}
                    >
                      {eqSelectedIds.length > 1 && (
                        <option value="">Multiple selected ({eqSelectedIds.length} buildings)</option>
                      )}
                      {eqGroupedBuildings.map(([zone, list]) => (
                        <optgroup key={zone} label={zone}>
                          {list.map((b) => (
                            <option key={b.buildingId} value={b.buildingId}>
                              {b.name} ({b.estimatedHeightM}m · {b.architecturalStyle || 'std'} · {b.heightSource})
                            </option>
                          ))}
                        </optgroup>
                      ))}
                    </select>
                  </label>
                  <label className="hud-field">
                    <span>Illustrative damage severity: {Math.round(eqSeverity * 100)}% (NOT Richter)</span>
                    <input type="range" min={0.1} max={1.0} step={0.05} value={eqSeverity} onChange={(e) => setEqSeverity(Number(e.target.value))} />
                  </label>
                  <label className="hud-field">
                    <span>Shaking duration: {eqDurationSec.toFixed(1)} s</span>
                    <input type="range" min={1.5} max={6.0} step={0.5} value={eqDurationSec} onChange={(e) => setEqDurationSec(Number(e.target.value))} />
                  </label>
                  <label className="check-inline">
                    <input type="checkbox" checked={eqNoShake} onChange={(e) => setEqNoShake(e.target.checked)} />
                    <span>No camera shake (reduced motion)</span>
                  </label>
                  <div className="btn-row">
                    <button className="hud-btn-red full" disabled={Boolean(busy) || !eqSelectedIds.length} onClick={() => void handleSimulateEarthquake()}>
                      Simulate Earthquake ({eqSelectedIds.length})
                    </button>
                  </div>
                  <div className="btn-row">
                    <button
                      className="hud-btn"
                      disabled={!eqCollapseIdRef.current || Boolean(busy)}
                      onClick={() => void handleClearDebris()}
                    >
                      Clear Debris
                    </button>
                    <button className="hud-btn" onClick={() => void handleReset()}>
                      Reset Buildings
                    </button>
                  </div>
                  {eqTelemetry && (
                    <div className="hud-subcard">
                      <strong>Physics: {eqTelemetry.phase.toUpperCase()}</strong>
                      <p className="hud-hint">{eqTelemetry.buildingLabel}</p>
                      <p className="hud-hint">{eqTelemetry.statusText}</p>
                      <div className="micro-stats">
                        <span>Bldgs: <b>{eqTelemetry.buildingIds.length}</b></span>
                        <span>Fragments: <b>{eqTelemetry.fragmentCount}</b></span>
                        <span>Sleeping: <b>{eqTelemetry.settledCount}</b></span>
                        <span>Road hits: <b>{eqTelemetry.debrisCount}</b></span>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {editMode === 'presets' && (
                <div className="stack-xs">
                  {(manifest?.preset_failures || []).slice(0, 6).map((pf) => (
                    <button key={pf.id} className="hud-list-btn" disabled={pf.unmapped || Boolean(busy)} onClick={() => triggerPreview(pf.event)}>
                      <strong>{pf.name}</strong>
                      <span>{pf.description}</span>
                    </button>
                  ))}
                  {(manifest?.flood_presets || []).map((fp) => (
                    <button key={fp.id} className="hud-list-btn flood" disabled={Boolean(busy)} onClick={() => triggerPreview({ kind: 'flood_polygon', polygon: fp.polygon, severity_buffer_m: floodBufferM, assumed_closure: true })}>
                      <strong>Flood: {fp.name}</strong>
                      <span>Illustrative water extent (+{floodBufferM} m buffer)</span>
                    </button>
                  ))}
                </div>
              )}

              {editMode === 'inspect' && (
                <div className="stack-xs">
                  <input type="search" className="hud-input" placeholder="Search bridge, road, stop…" value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} />
                  <div className="hud-scroll-list">
                    {searchableItems.slice(0, 24).map((it) => (
                      <button key={`${it.kind}-${it.id}`} className="hud-list-btn compact" onClick={() => handleFeatureSelect(it.kind, it.id)}>
                        <strong>{it.label}</strong>
                        <span>{it.meta}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {editMode === 'flood' && (
                <div className="stack-xs">
                  <p className="hud-hint">Click vertices on the 3D city to draw a flood zone. Illustrative depth only. Press Esc to cancel.</p>
                  <label className="hud-field">
                    <span>Buffer: {floodBufferM} m</span>
                    <input type="range" min={0} max={250} step={10} value={floodBufferM} onChange={(e) => setFloodBufferM(Number(e.target.value))} />
                  </label>
                  <div className="btn-row">
                    <button className="hud-btn" disabled={!draftPolygon.length} onClick={() => setDraftPolygon((p) => p.slice(0, -1))}>Undo ({draftPolygon.length})</button>
                    <button className="hud-btn-amber" disabled={draftPolygon.length < 3} onClick={closeDraftPolygon}>Preview ring</button>
                  </div>
                </div>
              )}

              {editMode === 'transit' && (
                <div className="stack-xs">
                  <select className="hud-input" value={stopClosureMode} onChange={(e) => setStopClosureMode(e.target.value as any)}>
                    <option value="skip_boarding">Skip boarding (through-service open)</option>
                    <option value="full_close">Full close (suspends trips)</option>
                  </select>
                  <div className="hud-scroll-list">
                    {(manifest?.routes || []).map((r) => (
                      <button key={r.id} className="hud-list-btn compact" onClick={() => triggerPreview({ kind: 'route_suspend', target: r.id })}>
                        <strong>Suspend Route {r.short_name}</strong>
                        <span>{r.long_name}</span>
                      </button>
                    ))}
                    {(manifest?.stops || []).map((st) => (
                      <button key={st.id} className="hud-list-btn compact" onClick={() => triggerPreview({ kind: 'stop_close', target: st.id, stop_mode: stopClosureMode })}>
                        <strong>Stop: {st.name}</strong>
                        <span>{stopClosureMode}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {preview && pendingEvent && (
                <div className="hud-preview">
                  <strong>Preview: {preview.label}</strong>
                  <p>{preview.affected_segments.length} segs · {preview.affected_route_ids.length} routes · {preview.affected_trip_count} trips</p>
                  {preview.kept_open_underpasses.length > 0 && (
                    <p className="txt-green">Underpass OPEN: {Array.from(new Set(preview.kept_open_underpasses.map((u) => u.name))).join(', ')}</p>
                  )}
                  <div className="btn-row">
                    <button className="hud-btn-red" disabled={Boolean(busy)} onClick={() => commitEvent(pendingEvent)}>Apply Hazard</button>
                    <button className="hud-btn" onClick={() => { setPendingEvent(null); setPreview(null); }}>Cancel</button>
                  </div>
                </div>
              )}
            </div>

            <div className="hud-section">
              <div className="row-between">
                <h3>Active ({scenario?.events.length || 0})</h3>
                {scenario && scenario.events.length > 0 && (
                  <button className="btn-reset-link" onClick={handleReset}>Reset all</button>
                )}
              </div>
              {!scenario?.events.length ? (
                <p className="hud-hint">Baseline open network.</p>
              ) : (
                <ul className="hud-events">
                  {scenario.events.map((ev) => (
                    <li key={ev.event_id}>
                      <span>{ev.event.kind.replace('_', ' ')}: <b>{ev.event.target || 'polygon'}</b></span>
                      <button className="hud-x" onClick={() => handleUndo(ev.event_id)}>×</button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="hud-section">
              <h3>Recovery & Export</h3>
              <div className="grid-2">
                <label className="hud-field">
                  <span>Buses</span>
                  <input type="number" min={0} max={20} value={maxBuses} onChange={(e) => setMaxBuses(Number(e.target.value))} />
                </label>
                <label className="hud-field">
                  <span>Drivers</span>
                  <input type="number" min={0} max={20} value={maxDrivers} onChange={(e) => setMaxDrivers(Number(e.target.value))} />
                </label>
                <label className="hud-field">
                  <span>Bus-hrs</span>
                  <input type="number" min={0} max={100} step={0.5} value={maxBusHours} onChange={(e) => setMaxBusHours(Number(e.target.value))} />
                </label>
                <label className="hud-field">
                  <span>Capacity</span>
                  <input type="number" min={1} max={100} value={busCapacity} onChange={(e) => setBusCapacity(Number(e.target.value))} />
                </label>
              </div>
              <div className="btn-row">
                <button className="hud-btn-amber full" disabled={!disruptedSnap || Boolean(busy)} onClick={handleFindPlans}>
                  Find Recovery Plans
                </button>
              </div>
              <div className="btn-row">
                <button className="hud-btn full" disabled={!activeSnap || Boolean(busy)} onClick={handleCriticality}>
                  Rank Critical Links
                </button>
              </div>
              {activeSnap && (
                <div className="btn-row export-row">
                  <a className="hud-export" href={api.reportUrl(activeSnap.snapshot_id, 'pdf')} target="_blank" rel="noreferrer">PDF</a>
                  <a className="hud-export" href={api.reportUrl(activeSnap.snapshot_id, 'csv')} target="_blank" rel="noreferrer">CSV</a>
                  <a className="hud-export" href={api.reportUrl(activeSnap.snapshot_id, 'geojson')} target="_blank" rel="noreferrer">GeoJSON</a>
                </div>
              )}
            </div>
          </div>
        </aside>
      )}

      {/* COLLAPSIBLE FLOATING RIGHT INSPECTOR PANEL */}
      {!isReadOnly && drawerOpen && (
        <aside className="hud-panel hud-right">
          <div className="hud-tabs">
            <button className={inspectorTab === 'response' ? 'hud-tab active' : 'hud-tab'} onClick={() => setInspectorTab('response')}>
              Resp {responsePlan?.missions?.length ? `(${responsePlan.missions.length})` : ''}
            </button>
            <button className={inspectorTab === 'diversion' ? 'hud-tab active' : 'hud-tab'} onClick={() => setInspectorTab('diversion')}>
              Divert
            </button>
            <button className={inspectorTab === 'journeys' ? 'hud-tab active' : 'hud-tab'} onClick={() => setInspectorTab('journeys')}>Journeys</button>
            <button className={inspectorTab === 'plans' ? 'hud-tab active' : 'hud-tab'} onClick={() => setInspectorTab('plans')}>Plans {plan ? `(${plan.options.length})` : ''}</button>
            <button className={inspectorTab === 'stress' ? 'hud-tab active' : 'hud-tab'} onClick={() => setInspectorTab('stress')}>Risk</button>
          </div>

          <div className="panel-scroll">
            {inspectorTab === 'diversion' && (
              <AnalyticsPanel
                redistributionMetrics={redistribution?.metrics || null}
                liveStats={liveTrafficStats}
                emergencyMedianEtaS={responsePlan?.metrics?.median_response_time_s ?? null}
                evacuation={evacuationPlan}
                heatmapMode={heatmapMode}
                onChangeHeatmapMode={setHeatmapMode}
                onSimulateCongestion={async () => {
                  if (!scenario || !features) return;
                  userInteractedRef.current = true;
                  setAutoStorm(false);
                  const busSeg = features.features.find((f) => f.geometry.type === 'LineString' && f.properties.highway === 'primary')
                    || features.features.find((f) => f.geometry.type === 'LineString' && f.properties.bus_allowed);
                  if (!busSeg) return;
                  const target = String(busSeg.properties.physical_id || busSeg.id);
                  await commitEvent({ kind: 'congestion', target, congestion_factor: 4.5, severity: 0.9, label: `Severe congestion (${busSeg.properties.name || target})` });
                  setHeatmapMode('after');
                }}
                onRunCorridorDiversion={async () => {
                  if (!scenario) return;
                  setBusy('Calculating K-shortest alternative routes…');
                  try {
                    const redist = await api.redistributeTraffic(scenario.scenario_id, { vehicles_per_od: 14 });
                    setRedistribution(redist);
                    if (redist.plans.length) {
                      setDiversionComparison({ scenario_id: scenario.scenario_id, revision: redist.revision, ...redist.plans[0] });
                      setRouteFocusMode('compare');
                      if (redist.plans[0].alternatives[0]?.geometry?.coordinates?.length >= 2) {
                        setFocusRouteBoundsSeq({ seq: focusRouteCtrRef.current++, coords: redist.plans[0].alternatives[0].geometry.coordinates });
                      }
                    }
                    setApplyDiversionSeq({ seq: applyDivCtrRef.current++ });
                    setHeatmapMode('after');
                    setToast(`Redistributed ${redist.metrics.vehicles_rerouted} simulated vehicles across ${redist.metrics.alternative_routes_available} alternative route(s).`);
                  } catch (e: any) {
                    setError(e.message);
                  } finally {
                    setBusy('');
                  }
                }}
                onApproveEvacuation={() => {
                  evacStartClockRef.current = clockSecRef.current;
                  setEvacuationPlan((prev) => prev ? { ...prev, approved: true, status: 'active' } : prev);
                  setPlaying(true);
                  setToast('Simulated evacuation approved and underway (cyan routes).');
                }}
                busy={Boolean(busy)}
              />
            )}
            {inspectorTab === 'response' && (
              <EmergencyResponsePanel
                responsePlan={responsePlan}
                autoResponse={autoResponse}
                onToggleAutoResponse={(next) => setAutoResponse(next)}
                overlays={responseOverlays}
                onChangeOverlays={setResponseOverlays}
                followVehicleId={followVehicleId}
                onFollowVehicle={(vid) => {
                  setFollowVehicleId(vid);
                  if (!vid) setFollowHudInfo(null);
                }}
                onFocusMission={(missionId) => setFocusMissionSeq({ seq: focusMissionCtrRef.current++, missionId })}
                onPlanNow={() => void triggerResponsePlan(undefined, autoResponse)}
                onUpdateFleet={async (counts) => {
                  if (!scenario) return;
                  setBusy('Updating synthetic fleet…');
                  try {
                    const res = await api.updateResponseFleet(scenario.scenario_id, counts);
                    if (res.facilities) setFacilities(res.facilities);
                    setResponsePlan((prev) =>
                      prev ? { ...prev, stations: res.stations, facilities: res.facilities, fleet: res.fleet } : prev,
                    );
                    if (scenario.events.length) {
                      await triggerResponsePlan(scenario, autoResponse);
                    }
                  } catch (e: any) {
                    setError(e.message);
                  } finally {
                    setBusy('');
                  }
                }}
                onStartMission={async (missionId) => {
                  if (!scenario) return;
                  try {
                    const latest = await api.getScenario(scenario.scenario_id);
                    await api.startResponseMission(latest.scenario_id, missionId, latest.revision);
                    const updated = await api.getResponseMissions(latest.scenario_id);
                    setResponsePlan(updated);
                    if (updated.facilities) setFacilities(updated.facilities);
                  } catch (e: any) {
                    setError(e.message);
                  }
                }}
                onReleaseMission={async (missionId) => {
                  if (!scenario) return;
                  try {
                    const latest = await api.getScenario(scenario.scenario_id);
                    await api.releaseResponseMission(latest.scenario_id, missionId, latest.revision, clockSec);
                    const updated = await api.getResponseMissions(latest.scenario_id);
                    setResponsePlan(updated);
                    if (updated.facilities) setFacilities(updated.facilities);
                  } catch (e: any) {
                    setError(e.message);
                  }
                }}
                clockSec={clockSec}
                strictClearance={strictClearance}
                onToggleStrictClearance={(v) => {
                  setStrictClearance(v);
                  if (scenario?.events.length) void triggerResponsePlan(scenario, autoResponse, v, trafficYield);
                }}
                trafficYield={trafficYield}
                onToggleTrafficYield={(v) => {
                  setTrafficYield(v);
                  if (scenario?.events.length) void triggerResponsePlan(scenario, autoResponse, strictClearance, v);
                }}
                busy={Boolean(busy)}
                civilianVehicles={civilianVehicles}
                liveDelays={liveDelays}
              />
            )}
            {inspectorTab === 'journeys' && manifest && activeSnap && (
              <>
                <p className="hud-hint">Click any zone/service cell to animate its exact journey in 3D.</p>
                <table className="hud-table">
                  <thead>
                    <tr>
                      <th>Zone</th>
                      {manifest.service_types.map((st) => <th key={st}>{st}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {Object.entries(manifest.origin_names).map(([oid, oname]) => (
                      <tr key={oid}>
                        <td className="left"><strong>{oname}</strong></td>
                        {manifest.service_types.map((st) => {
                          const j = journeyMatrix[oid]?.[st];
                          if (!j) return <td key={st}>—</td>;
                          const cls = j.complete_ok ? 'hc-ok' : j.outward_ok ? 'hc-warn' : 'hc-fail';
                          const sel = selectedJourney?.origin_id === oid && selectedJourney?.service_type === st;
                          return (
                            <td key={st}>
                              <button className={`hud-cell ${cls} ${sel ? 'sel' : ''}`} onClick={() => setSelectedJourney(j)} title={failureLabel(j.failure_reason)}>
                                {j.outward_ok ? formatMinutes(j.outbound_sec) : '×'}
                              </button>
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
                {selectedJourney && (
                  <div className="hud-subcard">
                    <div className="row-between">
                      <strong>{selectedJourney.origin_name} → {selectedJourney.service_type}</strong>
                      <button className="hud-x" onClick={() => setSelectedJourney(null)}>×</button>
                    </div>
                    <p className="hud-hint">{selectedJourney.facility_name || 'Unreachable'} · {failureLabel(selectedJourney.failure_reason)}</p>
                    <ol className="hud-legs">
                      {selectedJourney.outbound_legs.map((lg, i) => (
                        <li key={i}><span className={`tag-mode m-${lg.mode}`}>{lg.mode}</span> {lg.from_label} → {lg.to_label} ({formatSecHHMM(lg.start_sec)})</li>
                      ))}
                    </ol>
                  </div>
                )}
              </>
            )}

            {inspectorTab === 'plans' && (
              <>
                {!plan ? (
                  <p className="hud-hint">Run “Find Recovery Plans” to evaluate approved emergency shuttle detours.</p>
                ) : (
                  <>
                    <p className="hud-hint">Status: <b>{plan.status.toUpperCase()}</b> · Binding: <b>{plan.binding_constraint}</b></p>
                    {plan.options.map((opt) => (
                      <div key={opt.option_id} className={`hud-plan-card ${selectedPlanOptionId === opt.option_id ? 'selected' : ''}`} onClick={() => setSelectedPlanOptionId(opt.option_id)}>
                        <div className="row-between">
                          <strong>#{opt.rank} {opt.is_control ? 'Existing Transit Only' : opt.candidate_names.join(' + ')}</strong>
                          <span className="hud-pill-score">{opt.metrics.complete_served}/{opt.metrics.eligible_pairs}</span>
                        </div>
                        <p className="hud-hint">{opt.explanation}</p>
                        <div className="micro-stats">
                          <span>Buses: <b>{opt.buses_used}</b></span>
                          <span>Hrs: <b>{opt.bus_hours}</b></span>
                          <span>Gain: <b>+{opt.marginal_gain_pairs}</b></span>
                        </div>
                        {opt.capacity_loads.modeled && opt.capacity_loads.stranded > 0 && (
                          <p className="txt-red">Est. {opt.capacity_loads.stranded}/{opt.capacity_loads.total_demand} stranded (synthetic demand)</p>
                        )}
                      </div>
                    ))}
                    {selectedPlanOption && (
                      <div className="hud-subcard">
                        <strong>Authority Sign-off (Simulated)</strong>
                        <input type="text" className="hud-input" placeholder="Operator name" value={operatorName} onChange={(e) => setOperatorName(e.target.value)} />
                        <input type="text" className="hud-input" placeholder="Review notes" value={approvalNotes} onChange={(e) => setApprovalNotes(e.target.value)} />
                        <div className="btn-row">
                          <button className="hud-btn-amber" disabled={Boolean(busy)} onClick={() => handleDecision('approve')}>Approve → Deploy</button>
                          <button className="hud-btn" disabled={Boolean(busy)} onClick={() => handleDecision('reject')}>Reject</button>
                          <button className="hud-btn" disabled={Boolean(busy)} onClick={handleStress}>Stress</button>
                        </div>
                      </div>
                    )}
                    {plan.invalid_candidates.length > 0 && (
                      <div className="hud-subcard">
                        <strong>Rejected ({plan.invalid_candidates.length})</strong>
                        <ul className="hud-rejects">
                          {plan.invalid_candidates.map((ic) => (
                            <li key={ic.id}><b>{ic.name}:</b> {ic.rejection_reasons[0]}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </>
                )}
              </>
            )}

            {inspectorTab === 'stress' && (
              <>
                {stress && (
                  <div className="hud-subcard">
                    <strong>Isolated Stress Suite</strong>
                    <p className="hud-hint">Lowest: <b className="txt-red">{stress.lowest_post_failure_pct}%</b> · Drop: <b className="txt-red">{stress.largest_loss_pp} pp</b></p>
                    <table className="hud-table">
                      <thead><tr><th>Scenario</th><th>Served</th><th>Δ</th></tr></thead>
                      <tbody>
                        {stress.scenarios.map((s, i) => (
                          <tr key={i}><td className="left">{s.scenario_name}</td><td>{s.complete_served}/{s.eligible_pairs}</td><td className="txt-red">{s.delta_pp_vs_plan}</td></tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                {criticality && (
                  <div className="hud-subcard">
                    <strong>Critical Infrastructure</strong>
                    <p className="hud-hint">{criticality.tested_subset_note}</p>
                    <table className="hud-table">
                      <thead><tr><th>#</th><th>Bridge / Link</th><th>Lost</th></tr></thead>
                      <tbody>
                        {criticality.items.slice(0, 8).map((it) => (
                          <tr key={it.target_id}><td>{it.rank}</td><td className="left">{it.name}</td><td className="txt-red">-{it.lost_complete_pairs}</td></tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                {!stress && !criticality && <p className="hud-hint">Run Stress Test or Rank Critical Links to view resilience metrics.</p>}
              </>
            )}
          </div>
        </aside>
      )}

      {/* FLOATING FACILITY LEGEND, FILTERS & CLICK-TO-FOCUS DETAILS */}
      {!isReadOnly && viewMode === '3d' && facilities.length > 0 && (
        <FacilityPanel
          facilities={facilities}
          visibleCategories={visibleFacilityCategories}
          onToggleCategory={(cat) =>
            setVisibleFacilityCategories((prev) => ({ ...prev, [cat]: prev[cat] === false }))
          }
          selectedFacility={facilities.find((f) => f.facility_id === selectedFacilityId) || null}
          onCloseSelected={() => setSelectedFacilityId(null)}
          onFocusFacility={(fac) =>
            setFocusFacilitySeq({
              seq: focusFacilityCtrRef.current++,
              coord: fac.entrance_coord || fac.location.coordinates,
              zoom: 17.8,
            })
          }
          onToggleStationOperational={async (stationId, operational) => {
            if (!scenario) return;
            setBusy(operational ? 'Setting station operational…' : 'Marking station offline…');
            try {
              const res = await api.updateResponseStation(scenario.scenario_id, stationId, { operational });
              setFacilities(res.facilities);
              setResponsePlan((prev) => (prev ? { ...prev, stations: res.stations, facilities: res.facilities, fleet: res.fleet } : prev));
              if (scenario.events.length) void triggerResponsePlan(scenario, autoResponseRef.current);
              setToast(`Station ${operational ? 'operational' : 'offline'}.`);
            } catch (e: any) {
              setError(e.message);
            } finally {
              setBusy('');
            }
          }}
          onToggleStationEntrance={async (stationId, entranceOpen) => {
            if (!scenario) return;
            setBusy(entranceOpen ? 'Opening vehicle entrance…' : 'Closing vehicle entrance…');
            try {
              const res = await api.updateResponseStation(scenario.scenario_id, stationId, { entrance_open: entranceOpen });
              setFacilities(res.facilities);
              setResponsePlan((prev) => (prev ? { ...prev, stations: res.stations, facilities: res.facilities, fleet: res.fleet } : prev));
              if (scenario.events.length) void triggerResponsePlan(scenario, autoResponseRef.current);
              setToast(`Vehicle entrance ${entranceOpen ? 'opened' : 'closed'}.`);
            } catch (e: any) {
              setError(e.message);
            } finally {
              setBusy('');
            }
          }}
          onTriggerFacilityIncident={async (fac, incidentType: FacilityIncidentType) => {
            if (!scenario) return;
            userInteractedRef.current = true;
            setAutoStorm(false);
            setBusy(`Simulating ${incidentType.replace('_', ' ')} at ${fac.name}…`);
            setError('');
            try {
              const latest = await api.getScenario(scenario.scenario_id);
              const res = await api.triggerFacilityIncident(latest.scenario_id, fac.facility_id, {
                expected_revision: latest.revision,
                incident_type: incidentType,
                auto_dispatch: true,
                current_sim_time_sec: clockSecRef.current,
              });
              const sc = await api.getScenario(latest.scenario_id);
              setScenario(sc);
              setDisruptedSnap(res.snapshot);
              setPhase('disrupted');
              setFacilities(res.facilities);
              if (res.response_plan) setResponsePlan(res.response_plan);
              if (res.diversion) {
                setRedistribution(res.diversion);
                if (res.diversion.plans.length) {
                  setDiversionComparison({ scenario_id: sc.scenario_id, revision: sc.revision, ...res.diversion.plans[0] });
                }
                if (autoDiversionRef.current) setApplyDiversionSeq({ seq: applyDivCtrRef.current++ });
              }
              setEvacuationPlan(res.evacuation);
              setSelectedFacilityId(null);
              evacStartClockRef.current = clockSecRef.current;
              setRouteFocusMode('all');
              setHeatmapMode('after');
              setInspectorTab('diversion');
              setDrawerOpen(true);
              setToast(
                `${res.evacuation.incident_label}: ${res.evacuation.routes.length} evac route(s) · ${res.response_plan?.missions?.length ?? 0} responder(s) dispatched`,
              );
            } catch (e: any) {
              setError(e.message);
            } finally {
              setBusy('');
            }
          }}
          onCompareRoutesFromFacility={async (fac) => {
            if (!scenario) return;
            try {
              const targetLonLat: LonLat = [73.8371, 15.4938]; // Panaji KTC Hub / Evacuation corridor
              const res = await api.getAlternativeRoutes(scenario.scenario_id, {
                start_coord: fac.location.coordinates,
                target_coord: targetLonLat,
                vehicle_type: 'civilian',
                k: 3,
              });
              setDiversionComparison(res);
              setRouteFocusMode('compare');
              if (res.alternatives[0]?.geometry?.coordinates?.length >= 2) {
                setFocusRouteBoundsSeq({ seq: focusRouteCtrRef.current++, coords: res.alternatives[0].geometry.coordinates });
              }
            } catch (e: any) {
              setError(e.message);
            }
          }}
          fleet={responsePlan?.fleet || []}
          followedVehicleId={followVehicleId}
          onFollowVehicle={(vid) => {
            setFollowVehicleId(vid);
            if (!vid) setFollowHudInfo(null);
          }}
          busy={Boolean(busy)}
        />
      )}

      {/* FLOATING INTERACTIVE ROUTE COMPARISON PANEL */}
      {!isReadOnly && viewMode === '3d' && diversionComparison && !followVehicleId && (
        <RouteComparisonPanel
          data={diversionComparison}
          focusMode={routeFocusMode}
          onChangeFocusMode={setRouteFocusMode}
          onFocusRouteBounds={(rt) => {
            if (rt.geometry?.coordinates?.length >= 2) {
              setFocusRouteBoundsSeq({ seq: focusRouteCtrRef.current++, coords: rt.geometry.coordinates });
            }
          }}
          onApplyDiversion={() => {
            setApplyDiversionSeq({ seq: applyDivCtrRef.current++ });
            setToast('Applied proportional diversion onto recommended alternative routes.');
          }}
          autoDiversion={autoDiversion}
          onToggleAutoDiversion={(next) => setAutoDiversion(next)}
          selectedVehicleId={selectedCompVehicleId || followVehicleId || (responsePlan?.missions?.[0]?.vehicle_id ?? null)}
          followedVehicleId={followVehicleId}
          onFollowVehicle={(vid) => {
            setFollowVehicleId(vid);
            if (!vid) setFollowHudInfo(null);
          }}
          onClearHighlights={() => {
            setDiversionComparison(null);
            setRouteFocusMode('all');
            setApplyDiversionSeq({ seq: applyDivCtrRef.current++, clear: true });
          }}
          onClose={() => setDiversionComparison(null)}
          busy={Boolean(busy)}
        />
      )}

      {/* ACTIVE THIRD-PERSON CHASE CAMERA HUD */}
      {followVehicleId && (
        <div className="chase-hud-banner" role="status" aria-live="polite">
          <span
            className="chase-dot"
            style={{ background: followHudInfo?.color || '#0891B2' }}
          />
          <div className="chase-hud-text">
            <strong>{followHudInfo?.label || followVehicleId}</strong>
            <small>
              {followHudInfo?.statusText || 'CHASE CAMERA ACTIVE'} · {followHudInfo?.speedKmh ?? 0} km/h
            </small>
          </div>
          <button
            className="hud-btn-amber"
            style={{ padding: '4px 10px', fontSize: 11 }}
            onClick={() => {
              setFollowVehicleId(null);
              setFollowHudInfo(null);
            }}
          >
            Release camera (Esc)
          </button>
        </div>
      )}

      {/* FLOATING BOTTOM TIMELINE & LEGEND */}
      <footer className="hud-timeline">
        <button className="hud-btn-play" onClick={() => setPlaying((p) => !p)}>
          {playing ? '❚❚' : '▶'}
        </button>
        <button className="hud-btn subtle" onClick={() => { setPlaying(false); setClockSec(minTime); }}>↺</button>
        <span className="hud-clock">{formatSecHHMM(clockSec)}</span>
        <input
          type="range"
          min={minTime}
          max={maxTime}
          step={15}
          value={Math.min(maxTime, Math.max(minTime, clockSec))}
          onChange={(e) => setClockSec(Number(e.target.value))}
          aria-label="Simulation clock"
        />
        <select className="hud-speed" value={speed} onChange={(e) => setSpeed(Number(e.target.value) as 1 | 10 | 60)}>
          <option value={1}>1×</option>
          <option value={10}>10×</option>
          <option value={60}>60×</option>
        </select>
        {viewMode === '3d' && (
          <label className="hud-daylight-control">
            <span>Daylight</span>
            <input
              type="range"
              min={0}
              max={100}
              step={1}
              value={dayProgress}
              onChange={(e) => setDayProgress(Number(e.target.value))}
              aria-label="Time of day"
              aria-valuetext={`${getDayPhaseLabel(dayProgress)}, ${getDayPhaseTime(dayProgress)}`}
            />
            <output>{getDayPhaseLabel(dayProgress)} · {getDayPhaseTime(dayProgress)}</output>
          </label>
        )}
        <div className="hud-legend">
          <span className="lg-g">● Active</span>
          <span className="lg-r">● Blocked</span>
          <span className="lg-a">● Recovery</span>
          <span className="lg-b">● Flood</span>
        </div>
      </footer>

      <div className="hud-attribution">
        {manifest?.attribution || '© OpenStreetMap contributors · Synthetic schedules & illustrative flood depth'}
      </div>
    </div>
  );
}

export default App;
