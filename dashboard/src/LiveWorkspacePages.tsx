import { useEffect, useMemo, useState } from 'react';
import { Activity, AlertTriangle, ArrowRight, BarChart3, Check, CloudRain, Download, Layers3, LoaderCircle, RotateCcw, Route, Shield, Undo2, Zap } from 'lucide-react';
import { LiveNetworkMap } from './LiveNetworkMap';
import { liveSimulationApi, type LiveCriticality, type LiveEvent, type LiveFeatureCollection, type LiveJourney, type LiveManifest, type LivePlan, type LiveScenario, type LiveSnapshot, type LiveStress } from './liveSimulationApi';

export type LiveWorkspacePage = 'network' | 'simulator' | 'impact' | 'journey' | 'recovery' | 'compare' | 'stress' | 'intelligence' | 'reports' | 'data' | 'settings';

type Props = {
  page: LiveWorkspacePage;
  manifest: LiveManifest | null;
  features: LiveFeatureCollection | null;
  scenario: LiveScenario | null;
  snapshot: LiveSnapshot | null;
  baseline: LiveSnapshot | null;
  loading: boolean;
  error: string;
  lastSync: string | null;
  selectedAsset: string;
  onSelectAsset: (name: string, id?: string, kind?: string) => void;
  onRefresh: () => Promise<void>;
  onOpenSimulation: () => void;
};

const TITLES: Record<LiveWorkspacePage, [string, string, string]> = {
  network: ['CITY NETWORK', 'The live city network.', 'Explore backend roads, transit, services, and current disruption masks.'],
  simulator: ['DISRUPTIONS', 'Change the active scenario.', 'Preview an incident, then commit it to the shared simulation.'],
  impact: ['IMPACT ANALYSIS', 'Measure what changed.', 'Compare the active snapshot with the Panjim baseline.'],
  journey: ['JOURNEY PLANNER', 'Check a journey in this snapshot.', 'Route a selected origin to an essential service using the active scenario.'],
  recovery: ['RECOVERY PLANNER', 'Generate recovery options.', 'Ask the backend planner to rank shuttles under your resource limits.'],
  compare: ['PLAN COMPARISON', 'Compare live recovery options.', 'Options come from the latest generated backend plan.'],
  stress: ['STRESS TESTING', 'Test another failure.', 'Run the backend stress suite against the first live recovery option.'],
  intelligence: ['INFRASTRUCTURE INTELLIGENCE', 'Rank critical links.', 'Criticality is computed from this snapshot and its current events.'],
  reports: ['REPORTS', 'Export the current scenario.', 'Download reports generated from the active backend snapshot.'],
  data: ['DATA MANAGEMENT', 'Know what powers this view.', 'Dataset source, coverage, and assumptions from the backend manifest.'],
  settings: ['WORKSPACE SETTINGS', 'Workspace preferences.', 'Local display preferences for this dashboard.'],
};

function Metric({ label, value, detail }: { label: string; value: string | number; detail?: string }) {
  return <article className="live-metric"><span>{label}</span><strong>{value}</strong>{detail && <small>{detail}</small>}</article>;
}

export function LiveWorkspacePages(props: Props) {
  const { page, manifest, features, scenario, snapshot, baseline, loading, error, lastSync, selectedAsset, onSelectAsset, onRefresh, onOpenSimulation } = props;
  const [feedback, setFeedback] = useState('');
  const [busy, setBusy] = useState(false);
  const [eventKind, setEventKind] = useState<LiveEvent['kind']>('bridge_close');
  const [target, setTarget] = useState('');
  const [eventPreview, setEventPreview] = useState<{ valid: boolean; label: string; affected_segments: Array<{ id: string; name: string }>; event: LiveEvent } | null>(null);
  const [originId, setOriginId] = useState('');
  const [serviceType, setServiceType] = useState('');
  const [journey, setJourney] = useState<LiveJourney | null>(null);
  const [journeyBusy, setJourneyBusy] = useState(false);
  const [resources, setResources] = useState({ buses: 4, drivers: 6, capacity: 20, hours: 8 });
  const [plan, setPlan] = useState<LivePlan | null>(null);
  const [planBusy, setPlanBusy] = useState(false);
  const [criticality, setCriticality] = useState<LiveCriticality | null>(null);
  const [criticalityBusy, setCriticalityBusy] = useState(false);
  const [stress, setStress] = useState<LiveStress | null>(null);
  const [stressBusy, setStressBusy] = useState(false);

  const originOptions = useMemo(() => Object.entries(manifest?.origin_names ?? {}), [manifest]);
  const serviceOptions = manifest?.service_types ?? [];
  const targets = useMemo(() => {
    if (!manifest) return [];
    if (eventKind === 'bridge_close') return manifest.bridges.map((item) => ({ id: item.id, name: item.name }));
    if (eventKind === 'route_suspend') return manifest.routes.map((item) => ({ id: item.id, name: item.long_name || item.short_name }));
    if (eventKind === 'stop_close') return manifest.stops.map((item) => ({ id: item.id, name: item.name }));
    return (features?.features ?? []).filter((item) => item.properties.feature_kind === 'segment').map((item) => ({ id: String(item.properties.id ?? item.id ?? ''), name: String(item.properties.name ?? item.properties.id ?? item.id ?? 'Road segment') })).filter((item) => item.id);
  }, [eventKind, features, manifest]);

  useEffect(() => {
    setTarget((current) => targets.some((item) => item.id === current) ? current : targets[0]?.id ?? '');
  }, [targets]);
  useEffect(() => {
    if (!originId && originOptions[0]) setOriginId(originOptions[0][0]);
    if (!serviceType && serviceOptions[0]) setServiceType(serviceOptions[0]);
  }, [originId, originOptions, serviceOptions, serviceType]);
  useEffect(() => {
    const id = window.localStorage.getItem('routerelief-live-plan');
    if (!id || plan || !scenario) return;
    void liveSimulationApi.getPlan(id).then((result) => {
      if (result.scenario_id === scenario.scenario_id) setPlan(result);
      else window.localStorage.removeItem('routerelief-live-plan');
    }).catch(() => window.localStorage.removeItem('routerelief-live-plan'));
  }, [plan, scenario]);

  const runBusy = async (work: () => Promise<void>) => {
    setFeedback('');
    setBusy(true);
    try { await work(); }
    catch (cause) { setFeedback(cause instanceof Error ? cause.message : 'The backend request failed.'); }
    finally { setBusy(false); }
  };
  const previewIncident = () => runBusy(async () => {
    if (!scenario) throw new Error('No active scenario is loaded.');
    const event: LiveEvent = eventKind === 'fleet_override'
      ? { kind: 'fleet_override', fleet_delta: -1, label: 'One simulated bus unavailable' }
      : { kind: eventKind, target, label: targets.find((item) => item.id === target)?.name, modes: ['walk', 'bus'] };
    if (eventKind !== 'fleet_override' && !target) throw new Error('This dataset has no target for the selected event type.');
    const preview = await liveSimulationApi.previewEvent(scenario.scenario_id, event);
    setEventPreview({ ...preview, event });
  });
  const commitIncident = () => runBusy(async () => {
    if (!scenario || !eventPreview) throw new Error('Preview an event before applying it.');
    if (!eventPreview.valid) throw new Error('This event is not valid for the active dataset.');
    await liveSimulationApi.commitEvents(scenario.scenario_id, scenario.revision, [eventPreview.event]);
    setEventPreview(null);
    await onRefresh();
  });
  const undo = () => runBusy(async () => {
    if (!scenario) throw new Error('No active scenario is loaded.');
    await liveSimulationApi.undoEvent(scenario.scenario_id, scenario.revision);
    setEventPreview(null);
    await onRefresh();
  });
  const reset = () => runBusy(async () => {
    if (!scenario) throw new Error('No active scenario is loaded.');
    await liveSimulationApi.resetScenario(scenario.scenario_id, scenario.revision);
    setEventPreview(null);
    await onRefresh();
  });
  const makePlan = async () => {
    if (!snapshot) return setFeedback('The active snapshot is not ready yet.');
    setPlanBusy(true); setFeedback('');
    try {
      const result = await liveSimulationApi.createPlan(snapshot.snapshot_id, resources);
      setPlan(result.plan);
      window.localStorage.setItem('routerelief-live-plan', result.plan_id);
      await onRefresh();
    } catch (cause) { setFeedback(cause instanceof Error ? cause.message : 'Recovery planning failed.'); }
    finally { setPlanBusy(false); }
  };
  const findJourney = async () => {
    if (!snapshot) return setFeedback('The active snapshot is not ready yet.');
    setJourneyBusy(true); setFeedback('');
    try { const result = await liveSimulationApi.planJourney(snapshot.snapshot_id, originId, serviceType); setJourney(result.journey); }
    catch (cause) { setFeedback(cause instanceof Error ? cause.message : 'Journey planning failed.'); }
    finally { setJourneyBusy(false); }
  };
  const rankCriticality = async () => {
    if (!snapshot) return setFeedback('The active snapshot is not ready yet.');
    setCriticalityBusy(true); setFeedback('');
    try { setCriticality(await liveSimulationApi.runCriticality(snapshot.snapshot_id)); }
    catch (cause) { setFeedback(cause instanceof Error ? cause.message : 'Criticality analysis failed.'); }
    finally { setCriticalityBusy(false); }
  };
  const runStress = async () => {
    if (!plan) return setFeedback('Generate a recovery plan first.');
    setStressBusy(true); setFeedback('');
    try { setStress(await liveSimulationApi.runStress(plan.plan_id)); }
    catch (cause) { setFeedback(cause instanceof Error ? cause.message : 'Stress testing failed.'); }
    finally { setStressBusy(false); }
  };

  const [eyebrow, title, description] = TITLES[page];
  const openAsset = (name: string, id?: string, kind?: string) => {
    onSelectAsset(name, id, kind);
    if (id && scenario) window.localStorage.setItem('routerelief-selected-asset', JSON.stringify({ scenarioId: scenario.scenario_id, id, name, kind, at: Date.now() }));
  };
  return <section className="live-workspace-page">
    <header className="live-page-heading"><div><span className="eyebrow">{eyebrow} · {manifest?.name ?? 'PANJIM'}</span><h1>{title}</h1><p>{description}</p></div>{page === 'simulator' && <button className="button button-outline" onClick={onOpenSimulation}>Open 3D simulation <ArrowRight size={15}/></button>}</header>
    <div className={`live-scenario-banner ${error ? 'has-error' : ''}`} role="status"><span className="live-status-dot"/><div><small>ACTIVE SCENARIO · REVISION {scenario?.revision ?? '—'}</small><strong>{scenario?.name ?? (loading ? 'Loading scenario…' : 'Scenario unavailable')}</strong></div><span className="live-provenance-chip">{manifest?.is_synthetic ? 'Synthetic/estimated data' : 'Mapped source'} · simulated outcomes</span><span className="live-sync-meta">{snapshot?.phase ?? 'waiting'} · {lastSync ? `synced ${new Date(lastSync).toLocaleTimeString()}` : 'not synced'}</span><button className="text-link" onClick={() => void onRefresh()} disabled={loading}><RotateCcw size={14}/> Refresh</button></div>
    {(loading || error || feedback) && <div className={`live-feedback ${error || feedback ? 'is-error' : ''}`} role="status">{loading && <LoaderCircle size={15} className="spin"/>}{feedback || error || 'Loading the active dataset and snapshot…'}</div>}
    {!manifest || !snapshot ? <div className="panel live-empty-state"><AlertTriangle size={18}/><div><b>Live data is not available yet.</b><p>Panjim is still the fallback dataset. Check the backend connection and retry.</p></div><button className="button button-outline" onClick={() => void onRefresh()}>Retry</button></div> : <>
      {page === 'network' && <div className="live-network-layout"><div className="panel live-map-panel"><LiveNetworkMap manifest={manifest} features={features} snapshot={snapshot} large layers onSelect={openAsset} selectedName={selectedAsset}/></div><div className="panel live-side-panel"><h2>Current network state</h2><Metric label="Round trips served" value={`${snapshot.metrics.complete_served} / ${snapshot.metrics.eligible_pairs}`} detail={`${snapshot.metrics.complete_pct}% complete access`}/><Metric label="Open outward journeys" value={`${snapshot.metrics.outward_served} / ${snapshot.metrics.eligible_pairs}`} detail={`${snapshot.metrics.outward_pct}% of eligible pairs`}/><Metric label="Isolated areas" value={snapshot.metrics.isolated_zone_count}/><h3>Current closures</h3><p>{snapshot.mask_summary.closed_bridge_ids.length} bridges · {snapshot.mask_summary.closed_walk_segment_ids.length} walk links · {snapshot.mask_summary.suspended_route_ids.length} suspended routes</p><h3>Scenario events</h3><EventList scenario={scenario}/></div></div>}
      {page === 'simulator' && <div className="live-two-column"><section className="panel live-form-panel"><h2>Apply a disruption</h2><label className="field-label">Event type<select value={eventKind} onChange={(event) => { setEventKind(event.target.value as LiveEvent['kind']); setEventPreview(null); }}><option value="bridge_close">Close a bridge</option><option value="link_close">Close a road link</option><option value="route_suspend">Suspend a route</option><option value="stop_close">Close a stop</option><option value="fleet_override">Reduce available fleet</option></select></label>{eventKind !== 'fleet_override' && <label className="field-label">Target<select value={target} onChange={(event) => { setTarget(event.target.value); setEventPreview(null); }}>{targets.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}<div className="live-action-row"><button className="button button-outline" disabled={busy || !scenario} onClick={() => void previewIncident()}><Activity size={15}/> Preview event</button><button className="button button-primary" disabled={busy || !eventPreview?.valid || !scenario} onClick={() => void commitIncident()}><Zap size={15}/> Apply event</button></div>{eventPreview && <div className={`live-preview-card ${eventPreview.valid ? '' : 'is-error'}`}><b>{eventPreview.valid ? 'Preview ready' : 'Event could not be applied'}</b><span>{eventPreview.label}</span><small>{eventPreview.affected_segments.length} affected network segments</small></div>}<div className="live-action-row"><button className="button button-outline" disabled={busy || !scenario?.events.length} onClick={() => void undo()}><Undo2 size={14}/> Undo latest event</button><button className="button button-outline" disabled={busy || !scenario?.events.length} onClick={() => void reset()}><RotateCcw size={14}/> Reset scenario</button></div></section><section className="panel live-map-panel"><LiveNetworkMap manifest={manifest} features={features} snapshot={snapshot} large layers={false} onSelect={openAsset} selectedName={selectedAsset}/><EventList scenario={scenario}/></section></div>}
      {page === 'impact' && <><div className="live-metric-grid"><Metric label="Complete journeys" value={`${snapshot.metrics.complete_served} / ${snapshot.metrics.eligible_pairs}`} detail={`${snapshot.metrics.complete_pct}%`}/><Metric label="Outward access" value={`${snapshot.metrics.outward_served} / ${snapshot.metrics.eligible_pairs}`} detail={`${snapshot.metrics.outward_pct}%`}/><Metric label="Within time threshold" value={`${snapshot.metrics.within_threshold} / ${snapshot.metrics.eligible_pairs}`} detail={`${snapshot.metrics.within_threshold_pct}%`}/><Metric label="Isolated areas" value={snapshot.metrics.isolated_zone_count}/></div><div className="live-two-column"><section className="panel live-data-panel"><h2>By essential service</h2>{Object.entries(snapshot.metrics.by_service).map(([name, metric]) => <Metric key={name} label={name} value={`${metric.complete_served} / ${metric.eligible}`} detail={`${metric.complete_pct ?? 0}% complete access`}/>)}{snapshot.metrics.isolated_zones.length > 0 && <><h3>Isolated zones</h3><p>{snapshot.metrics.isolated_zones.join(', ')}</p></>}</section><section className="panel live-map-panel"><LiveNetworkMap manifest={manifest} features={features} snapshot={snapshot} large layers={false} onSelect={openAsset} selectedName={selectedAsset}/><p className="live-baseline-note">Baseline: {baseline?.metrics.complete_pct ?? '—'}% complete access · Current: {snapshot.metrics.complete_pct}% · Revision {snapshot.revision}</p></section></div></>}
      {page === 'journey' && <div className="live-two-column"><section className="panel live-form-panel"><h2>Journey request</h2><label className="field-label">From zone<select value={originId} onChange={(event) => setOriginId(event.target.value)}>{originOptions.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label><label className="field-label">Essential service<select value={serviceType} onChange={(event) => setServiceType(event.target.value)}>{serviceOptions.map((service) => <option key={service}>{service}</option>)}</select></label><button className="button button-primary" disabled={journeyBusy || !originId || !serviceType} onClick={() => void findJourney()}>{journeyBusy ? 'Planning…' : 'Plan this journey'} <ArrowRight size={15}/></button>{journey && <div className="live-result-card"><h3>{journey.origin_name} → {journey.service_type}</h3><b className={journey.complete_ok ? 'live-ok' : 'live-warning'}>{journey.complete_ok ? 'Outward and return journey available' : journey.outward_ok ? 'Outward journey available; return is limited' : 'Journey unavailable'}</b><p>{journey.facility_name ?? 'No reachable facility'} · {journey.outbound_sec == null ? 'No route found' : `${Math.round(journey.outbound_sec / 60)} min outbound`}</p>{journey.failure_reason && <small>{journey.failure_reason}</small>}<JourneyLegs legs={journey.outbound_legs}/></div>}</section><section className="panel live-map-panel"><LiveNetworkMap manifest={manifest} features={features} snapshot={snapshot} large layers={false} onSelect={openAsset} selectedName={selectedAsset}/></section></div>}
      {page === 'recovery' && <div className="live-two-column"><section className="panel live-form-panel"><h2>Resource limits</h2>{([['buses', 'Available buses', 0, 40], ['drivers', 'Available drivers', 0, 60], ['capacity', 'Passenger capacity per bus', 1, 200], ['hours', 'Operating hours', 0.5, 18]] as const).map(([key, label, min, max]) => <label className="field-label" key={key}>{label}<input type="number" min={min} max={max} value={resources[key]} onChange={(event) => setResources((current) => ({ ...current, [key]: Number(event.target.value) }))}/></label>)}<button className="button button-primary" disabled={planBusy} onClick={() => void makePlan()}>{planBusy ? 'Generating options…' : 'Generate live recovery options'} <ArrowRight size={15}/></button></section><section className="panel live-data-panel"><h2>Backend plan</h2>{plan ? <><p>{plan.status} · {plan.solver_status} · {plan.options.length} ranked options</p>{plan.options.map((option) => <article className="live-plan-option" key={option.option_id}><div><b>{option.rank}. {option.candidate_names.join(' + ') || (option.is_control ? 'Existing service' : option.option_id)}</b><small>{option.buses_used} buses · {option.drivers_used} drivers · {option.bus_hours} bus-hours</small></div><strong>{option.metrics.complete_pct}%<small>complete access</small></strong><p>{option.explanation}</p></article>)}</> : <p>Generate options to compare backend-ranked recovery plans.</p>}</section></div>}
      {page === 'compare' && <section className="panel live-data-panel"><div className="live-section-title"><h2>Ranked options</h2><button className="button button-primary" disabled={planBusy} onClick={() => void makePlan()}>{plan ? 'Refresh plan' : 'Generate options'}</button></div>{plan ? <div className="live-table-wrap"><table className="live-table"><thead><tr><th>Option</th><th>Buses</th><th>Drivers</th><th>Bus-hours</th><th>Complete journeys</th><th>Access</th></tr></thead><tbody>{plan.options.map((option) => <tr key={option.option_id}><td>{option.candidate_names.join(' + ') || 'Existing service'}</td><td>{option.buses_used}</td><td>{option.drivers_used}</td><td>{option.bus_hours}</td><td>{option.metrics.complete_served} / {option.metrics.eligible_pairs}</td><td>{option.metrics.complete_pct}%</td></tr>)}</tbody></table></div> : <p>No live plan generated for this workspace session yet.</p>}</section>}
      {page === 'stress' && <section className="panel live-data-panel"><div className="live-section-title"><div><h2>Secondary-failure stress suite</h2><p>{plan ? `Plan ${plan.plan_id} · option 1` : 'Generate a recovery plan first.'}</p></div><button className="button button-primary" disabled={!plan || stressBusy} onClick={() => void runStress()}>{stressBusy ? 'Testing…' : 'Run backend stress test'} <Zap size={15}/></button></div>{stress && <><div className="live-metric-grid"><Metric label="Before stress" value={`${stress.pre_stress_complete_pct}%`}/><Metric label="Lowest after failure" value={`${stress.lowest_post_failure_pct}%`}/><Metric label="Largest loss" value={`${stress.largest_loss_pp} pp`}/><Metric label="Worst case" value={stress.worst_case_scenario}/></div>{stress.scenarios.map((item) => <div className="live-list-row" key={item.scenario_name}><b>{item.scenario_name}</b><span>{item.complete_pct}% · {item.delta_pp_vs_plan} pp · {item.isolated_zone_count} isolated zones</span></div>)}</>}</section>}
      {page === 'intelligence' && <section className="panel live-data-panel"><div className="live-section-title"><div><h2>Critical infrastructure ranking</h2><small>Snapshot {snapshot.snapshot_id} · revision {snapshot.revision}</small></div><button className="button button-primary" disabled={criticalityBusy} onClick={() => void rankCriticality()}>{criticalityBusy ? 'Ranking…' : 'Run criticality analysis'} <BarChart3 size={15}/></button></div>{criticality && <><p>{criticality.tested_subset_note}</p>{criticality.items.map((item) => <button className="live-list-row live-select-row" key={`${item.event_kind}-${item.target_id}`} onClick={() => openAsset(item.name, item.target_id)}><span><b>#{item.rank} {item.name}</b><small>{item.kind} · {item.event_kind}</small></span><span>{item.lost_complete_pairs} complete journeys lost · {item.newly_isolated_zones} newly isolated</span></button>)}</>}</section>}
      {page === 'reports' && <section className="panel live-data-panel"><h2>Snapshot reports</h2><p>{manifest.name} · {scenario?.name} · revision {snapshot.revision} · {snapshot.phase}</p><div className="live-action-row">{(['pdf', 'csv', 'geojson'] as const).map((format) => <a className="button button-outline" href={liveSimulationApi.reportUrl(snapshot.snapshot_id, format)} target="_blank" rel="noreferrer" key={format}><Download size={15}/> Download {format.toUpperCase()}</a>)}</div><div className="live-report-summary"><Metric label="Complete access" value={`${snapshot.metrics.complete_pct}%`}/><Metric label="Current events" value={scenario?.events.length ?? 0}/><Metric label="Dataset" value={manifest.dataset_id}/></div></section>}
      {page === 'data' && <div className="live-two-column"><section className="panel live-data-panel"><h2>{manifest.name}</h2><p>{manifest.description}</p><dl className="live-definition-list"><dt>Dataset ID</dt><dd>{manifest.dataset_id}</dd><dt>Source</dt><dd>{manifest.source}</dd><dt>License</dt><dd>{manifest.license}</dd><dt>Attribution</dt><dd>{manifest.attribution}</dd><dt>Service date</dt><dd>{manifest.service_date}</dd><dt>Scenario snapshot</dt><dd>{snapshot.snapshot_id} · r{snapshot.revision}</dd></dl><div className="live-count-grid">{Object.entries(manifest.counts).map(([name, count]) => <Metric key={name} label={name.replace(/_/g, ' ')} value={count}/>)}</div></section><section className="panel live-data-panel"><h2>Data assumptions and gaps</h2><p>{manifest.is_synthetic ? 'This dataset contains synthetic or estimated information.' : 'This dataset contains mapped source data; simulation outputs remain hypothetical.'}</p><h3>Known data gaps</h3>{manifest.data_gaps?.length ? manifest.data_gaps.map((item, index) => <div className="live-list-row" key={`${index}-${item}`}>{item}</div>) : <p>No data gaps reported by the manifest.</p>}<h3>Assumptions</h3>{manifest.assumptions?.map((item, index) => <div className="live-list-row" key={`${index}-${item}`}>{item}</div>)}</section></div>}
      {page === 'settings' && <section className="panel live-data-panel"><h2>Active workspace</h2><Metric label="Dataset" value={manifest.name} detail={manifest.dataset_id}/><Metric label="Scenario" value={scenario?.name ?? 'Unavailable'} detail={`Revision ${scenario?.revision ?? '—'} · ${snapshot.phase}`}/><label className="live-check-row"><input type="checkbox" defaultChecked/> Show simulated and estimated data labels</label><p>Simulation and response actions are hypothetical and do not dispatch real vehicles.</p><button className="button button-outline" onClick={onOpenSimulation}>Open 3D simulation <ArrowRight size={14}/></button></section>}
    </>}
  </section>;
}

function EventList({ scenario }: { scenario: LiveScenario | null }) {
  if (!scenario?.events.length) return <div className="live-event-list"><h3>Scenario events</h3><p>No active disruption events. This is the baseline network.</p></div>;
  return <div className="live-event-list"><h3>Scenario events</h3>{scenario.events.slice().reverse().map((item, index) => <div className="live-list-row" key={item.event_id ?? index}><span><b>{item.event.label ?? item.event.kind.replace(/_/g, ' ')}</b><small>{item.event.kind}</small></span><span>{item.event.target ?? 'Area event'}</span></div>)}</div>;
}

function JourneyLegs({ legs }: { legs: LiveJourney['outbound_legs'] }) {
  if (!legs.length) return null;
  return <ol className="live-journey-legs">{legs.map((leg, index) => <li key={`${leg.from_label}-${index}`}><span>{leg.mode}</span> {leg.from_label} → {leg.to_label} · {Math.round(leg.duration_sec / 60)} min</li>)}</ol>;
}
