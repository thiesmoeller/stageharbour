import { useLocale, type Translate } from '../i18n.js';
import { editorCommand } from './interactionKeys.js';
import { DockPortal, EditorDockContext } from './EditorDock.js';
import { defaultLighting, type StageLightingSettings } from '../../shared/lighting.js';
import { ToolIcon } from './ToolIcon.js';
import { LightingPanel } from './LightingPanel.js';
import { LightLooksPanel, type LightLooksPatch } from './LightLooksPanel.js';
import { FixtureControlOverlay } from './FixtureControlOverlay.js';
import { LightBoardHost } from './LightBoardPanel.js';
import { createLightBoardLive } from './lightBoardLive.js';
import { defaultLightBoardState } from '../../shared/lightBoard.js';
import { lazy, Suspense, useContext, useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import type { Layout, VenueGeometry } from '../../shared/layout.js';
import { stageModel } from '../../shared/transforms.js';
import { effectiveCurtains } from '../../shared/venueFixtures.js';
import { StageBraceList, StageCurtainList, StageLevelList, StageOverheadList, StagePlaceholderList } from './StageLists.js';
import type { PlanDisplayOptions } from '../../shared/planDisplay.js';
import { defaultPlanDisplay } from '../../shared/planDisplay.js';
import type { HangPlan } from '../../shared/hangPlan.js';

import type { Asset } from '../../shared/assets.js';
import { isOrthographicPreset, type StageViewPreset as StageCameraView } from '../stage/cameraFraming.js';
import { LIGHT_THEME_IDS, lightTheme, type LightThemeId } from '../stage/lightThemes.js';
import { readStoredTheme, storeTheme } from '../stage/themePreference.js';
import { documentSlot, useDocumentMemory } from '../workbench/documentMemory.js';
import { useStageCameraMemory } from '../workbench/stageCameraMemory.js';
import type { StageEditing } from './StageEditing.js';
import { useLayoutParts } from './useLayoutParts.js';
import { layoutSupportOptions, resolveLayoutObjects } from '../../shared/layoutObjects.js';
import { resolveJointPlacements } from '../../shared/jointPlacement.js';
const RaumsichtCanvas = lazy(() => import('./RaumsichtCanvas.js'));

import type { StageCaptureHandle } from './StageCapture.js';
export type { StageCaptureHandle } from './StageCapture.js';

function facing(normal: { x: number; z: number }, t: Translate) {
  if (Math.abs(normal.x) >= Math.abs(normal.z)) return normal.x >= 0 ? t("faces right", "zeigt nach rechts") : t("faces left", "zeigt nach links");
  return normal.z <= 0 ? t("faces the audience", "zeigt zum Publikum") : t("faces away from the audience", "zeigt von Publikum weg");
}

const stagePreset = documentSlot<StageCameraView>();

export function StageView({ layout, venue, assets = [], workspaceId = '', onLightingChange, onLightLooksChange, onHangPlanChange, planDisplay = defaultPlanDisplay, onCaptureReady, onFeedbackCaptureReady, initialView, onViewChange, viewportScope, title, viewportAction, captureLightLook = false, captureHouseMaster = 1, ...editing }: {
  layout: Layout; venue: VenueGeometry; assets?: Asset[]; workspaceId?: string;
  onLightingChange?: (value: StageLightingSettings) => void;
  onLightLooksChange?: (patch: LightLooksPatch) => void;
  onHangPlanChange?: (plan: HangPlan) => void;
  planDisplay?: PlanDisplayOptions;
  onCaptureReady?: (handle: StageCaptureHandle | null) => void;
  onFeedbackCaptureReady?: (handle: StageCaptureHandle | null) => void;
  initialView?: StageCameraView;
  onViewChange?: (view: StageCameraView) => void;
  viewportScope?: string;
  title?: string;
  viewportAction?: ReactNode;
  /** Preview a saved look for a document without opening or changing the session board. */
  captureLightLook?: boolean;
  captureHouseMaster?: number;
} & StageEditing) {
  const { language, t } = useLocale();
  const dock = useContext(EditorDockContext);
  const model = stageModel(layout, venue);
  const catalog = useLayoutParts(workspaceId, layout);
  const supportOptions = useMemo(() => layoutSupportOptions(venue), [venue]);
  const resolvedObjects = useMemo(
    () => resolveLayoutObjects(layout, catalog.index, supportOptions),
    [layout, catalog.index, supportOptions],
  );
  const resolvedJoints = useMemo(
    () => resolveJointPlacements(layout.joints, resolvedObjects),
    [layout.joints, resolvedObjects],
  );
  const labelById = useMemo(
    () => new Map(resolvedObjects.map(item => [item.object.id, item.object.label])),
    [resolvedObjects],
  );
  const meshSolidCount = resolvedObjects.reduce(
    (count, item) => count + item.resolved.solids.filter(solid => solid.kind === 'box' && solid.assetId).length,
    0,
  );
  const curtains = effectiveCurtains(venue, layout);
  const savedLighting = layout.lighting ?? venue.lighting ?? defaultLighting;
  const lighting = useMemo(() => captureLightLook ? { ...savedLighting, enabled: true } : savedLighting, [captureLightLook, savedLighting]);
  const hangPlan = venue.hangPlan;
  const lightLooks = layout.lightLooks ?? [];
  const activeLook = lightLooks.find(look => look.id === layout.activeLightLookId) ?? lightLooks[0];
  const memory = useDocumentMemory(!!viewportScope);
  const [view, setView] = useState<StageCameraView>(() => stagePreset.read(memory) ?? initialView ?? 'orbit');
  const cameraMemory = useStageCameraMemory(viewportScope, view);
  useEffect(() => { stagePreset.write(memory, view); }, [memory, view]);
  const [selectedFixtureId, setSelectedFixtureId] = useState<string | null>(null);
  const [focusAimMode, setFocusAimMode] = useState(false);
  /** Lichtpult under the canvas — session faders; open + Bühnenlicht → Scheinwerfer lit. */
  const [boardOpen, setBoardOpen] = useState(false);
  useEffect(() => { if (dock && dock.active !== 'lighting') setFocusAimMode(false); }, [dock?.active]);
  /** Stable live store: fader UI writes here; SpotLights read in useFrame (no remount). */
  const lightBoardLive = useMemo(() => createLightBoardLive(), []);
  useEffect(() => {
    if (captureLightLook) lightBoardLive.set({ ...defaultLightBoardState(hangPlan?.fixtures.map(item => item.id) ?? [], activeLook), houseMaster: captureHouseMaster });
  }, [captureLightLook, captureHouseMaster, hangPlan, activeLook, lightBoardLive]);
  const hasHangFixtures = !!hangPlan?.fixtures.length;
  const hangLit = boardOpen && hasHangFixtures && lighting.enabled;
  useEffect(() => { if (initialView) setView(initialView); }, [initialView]);
  useEffect(() => {
    if (!hangPlan?.fixtures.some(fixture => fixture.id === selectedFixtureId)) {
      setSelectedFixtureId(null);
      setFocusAimMode(false);
    }
  }, [hangPlan, selectedFixtureId]);
  useEffect(() => {
    if (!boardOpen) setFocusAimMode(false);
  }, [boardOpen]);
  useEffect(() => {
    if (!focusAimMode) return;
    const onKey = (event: KeyboardEvent) => {
      if (editorCommand(event) !== 'cancel') return;
      event.preventDefault();
      event.stopPropagation();
      setFocusAimMode(false);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [focusAimMode]);
  function selectFixture(id: string | null, additive = false) {
    if (!id) { setSelectedFixtureId(null); setFocusAimMode(false); return; }
    setSelectedFixtureId(id);
    dock?.setActive('lighting');
    if (!additive) setFocusAimMode(false);
  }
  function chooseView(next: StageCameraView) {
    setView(next);
    onViewChange?.(next);
  }
  const audience = view === 'audience';
  const exportAim = !!onCaptureReady;
  const [renderMode, setRenderMode] = useState<'simple' | 'standard' | 'high'>('high');
  const [theme, setThemeState] = useState<LightThemeId>(readStoredTheme);
  function chooseTheme(next: LightThemeId) { setThemeState(next); storeTheme(next); }
  const simple = !exportAim && renderMode === 'simple';
  const detailed = exportAim || renderMode === 'high';
  const [toolbarHost, setToolbarHost] = useState<HTMLDivElement | null>(null);
  const [glBroken, setGlBroken] = useState(false);
  useEffect(() => {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2');
    if (!gl) { setGlBroken(true); return; }
    const lost = () => setGlBroken(true);
    canvas.addEventListener('webglcontextlost', lost);
    gl.clear(gl.COLOR_BUFFER_BIT);
    const err = gl.getError();
    if (err !== gl.NO_ERROR && err !== gl.CONTEXT_LOST_WEBGL) setGlBroken(true);
    return () => {
      canvas.removeEventListener('webglcontextlost', lost);
      if (!gl.isContextLost()) gl.getExtension('WEBGL_lose_context')?.loseContext();
    };
  }, []);
  const grundlichtScope = !onLightingChange
    ? t("Saved base lighting · Read-only.", "Gespeichertes Grundlicht · nur Ansicht.")
    : editing.venueEditable
      ? t("Venue · Stage lighting switches between construction and theatre lighting.", "Spielstätte · Bühnenlicht aus = Konstruktion, an = Theater/Scheinwerfer.")
      : t("Scene · Stage lighting switches between construction and theatre lighting.", "Bühnenbild · Bühnenlicht aus = Konstruktion, an = Theater/Scheinwerfer.");
  const selectedFixture = hangPlan?.fixtures.find(fixture => fixture.id === selectedFixtureId);
  const [mobileToolbarOpen, setMobileToolbarOpen] = useState(false);
  const toolbarBodyId = useId();
  return <div className="stage-view" data-testid="stage-view" data-view={view} data-export-aim={exportAim || undefined}>
    <div className="stage-toolbar" data-mobile-open={mobileToolbarOpen || undefined}>
      <button type="button" className="quiet stage-toolbar-toggle" aria-expanded={mobileToolbarOpen}
        aria-controls={toolbarBodyId} onClick={() => setMobileToolbarOpen(open => !open)}>
        <ToolIcon name="orbit" />
        <span>{mobileToolbarOpen ? t("Close", "Schließen") : t("3D tools", "3D-Werkzeuge")}</span>
      </button>
      <div id={toolbarBodyId} className="stage-toolbar-body">
      <h3>{title ?? t("3D view", "Raumsicht")}</h3>
      <div className="camera-presets" role="group" aria-label={t("Camera view", "Kamerablick")}>
        {([{ id: 'orbit', label: t("Orbit view", "Umlaufansicht") }, { id: 'audience', label: t("Audience view", "Publikumssicht") },
          { id: 'top', label: t("Top view", "Von oben") }, { id: 'front', label: t("Front view", "Von vorne") }, { id: 'side', label: t("Side view", "Von der Seite") },
        ] as const).map(preset => <button key={preset.id} type="button" className="quiet" aria-label={preset.label} title={preset.label}
          aria-pressed={view === preset.id} onClick={() => chooseView(preset.id)}><ToolIcon name={preset.id} /></button>)}
      </div>
      <span className="camera-projection">{view === 'top' || view === 'front' || view === 'side' ? t("Orthographic", "Parallelprojektion") : t("Perspective", "Perspektive")}</span>
      <div ref={setToolbarHost} className="stage-toolbar-tools" role="group" aria-label={t("3D tools", "3D-Werkzeuge")} />
      {!exportAim && hasHangFixtures && <button type="button" className="quiet" aria-pressed={boardOpen}
        onClick={() => {
          const next = !boardOpen;
          setBoardOpen(next);
          if (next && !lighting.enabled && onLightingChange) {
            onLightingChange({ ...lighting, enabled: true });
          }
        }}
        title={t("Lighting console below the 3D view", "Lichtpult unter der Raumsicht")} aria-label={t("Lighting console", "Lichtpult")}>{t("Lighting console", "Lichtpult")}</button>}
      {!exportAim && <div className="stage-render-controls">
        <div className="stage-segmented" role="group" aria-label={t("Environment", "Umgebung")}>
          {LIGHT_THEME_IDS.map(id => {
            const label = id === 'sunset' ? t("Evening", "Abend") : lightTheme(id).label;
            return <button key={id} type="button" className="quiet" aria-pressed={theme === id}
              onClick={() => chooseTheme(id)} title={t(`Environment: ${label}`, `Umgebung: ${label}`)}>{label}</button>;
          })}
        </div>
        <div className="stage-segmented" role="group" aria-label={t("Render quality", "Renderqualität")}>
          <button type="button" className="quiet" aria-pressed={renderMode === 'simple'}
            onClick={() => setRenderMode('simple')}
            aria-label={t("Simple rendering", "Einfache Darstellung")}
            title={t("Simple rendering — flat shading without textures or shadows (fastest)", "Einfache Darstellung — Farbflächen ohne Texturen und Schatten (am schnellsten)")}>
            {t("Fast", "Einfach")}
          </button>
          <button type="button" className="quiet" aria-pressed={renderMode === 'standard'}
            onClick={() => setRenderMode('standard')}
            aria-label={t("Standard rendering", "Standard-Darstellung")}
            title={t("Standard rendering — PBR textures and environment light without shadows", "Standard-Darstellung — PBR-Texturen und Umgebungslicht ohne Schatten")}>
            {t("Standard", "Standard")}
          </button>
          <button type="button" className="quiet" aria-pressed={renderMode === 'high'}
            onClick={() => setRenderMode('high')}
            aria-label={t("High render quality", "Hohe Renderqualität")}
            title={t("High render quality — PBR textures, soft shadows, and crisp high-DPI output", "Hohe Renderqualität — PBR-Texturen, weiche Schatten und scharfe HiDPI-Ausgabe")}>
            {t("High", "Hoch")}
          </button>
        </div>
      </div>}
      {viewportAction}
      </div>
    </div>
    {glBroken && <p className="error" role="alert">
      {language === 'en' ? <>The 3D view could not start WebGL. In Chrome, try turning off Vulkan under <code>chrome://flags</code> and reload.</>
        : <>3D-Ansicht: WebGL konnte nicht gestartet werden. In Chrome Vulkan unter <code>chrome://flags</code> deaktivieren und neu laden.</>}
    </p>}
    <DockPortal panel="lighting">
    {!exportAim && <LightingPanel value={lighting} onChange={onLightingChange} scope={grundlichtScope} />}
    {!exportAim && hasHangFixtures && <LightLooksPanel looks={lightLooks} activeLookId={layout.activeLightLookId ?? activeLook?.id}
      hangPlan={hangPlan!} selectedFixtureId={selectedFixtureId}
      onSelectFixture={id => selectFixture(id)}
      onChange={onLightLooksChange} />}
    {!exportAim && boardOpen && selectedFixture && hangPlan && <FixtureControlOverlay
      fixture={selectedFixture}
      hangPlan={hangPlan}
      trusses={venue.trusses ?? []}
      stageWidth={venue.width}
      stageDepth={venue.depth}
      canEditFocus={!!onHangPlanChange}
      focusAimMode={focusAimMode}
      onFocusAimMode={setFocusAimMode}
      onHangPlanChange={onHangPlanChange}
      onClose={() => selectFixture(null)}
    />}
    </DockPortal>
    <span data-testid="stage-mesh-solids" data-count={meshSolidCount} hidden />
    <Suspense fallback={<p role="status">{t("Loading 3D view…", "Raumsicht wird geladen …")}</p>}><RaumsichtCanvas model={model} layout={layout} venue={venue} resolvedObjects={resolvedObjects} resolvedJoints={resolvedJoints} audience={audience} view={view} assets={assets} workspaceId={workspaceId} materials={catalog.materials} lighting={lighting} planDisplay={planDisplay} onCaptureReady={onCaptureReady ?? onFeedbackCaptureReady} aimOnly={exportAim}
      enhanced={!simple}
      detailed={detailed}
      theme={theme}
      selectedFixtureId={boardOpen ? selectedFixtureId : null}
      onFixtureSelect={boardOpen ? id => selectFixture(id) : undefined}
      focusAimMode={boardOpen && focusAimMode}
      onHangPlanChange={onHangPlanChange}
      lightBoardLive={lightBoardLive}
      showFixturePools={boardOpen || captureLightLook}
      toolbarHost={toolbarHost} cameraMemory={cameraMemory}
      {...editing} /></Suspense>
    {!exportAim && boardOpen && hasHangFixtures && hangPlan && <LightBoardHost
      hangPlan={hangPlan}
      live={lightBoardLive}
      activeLook={activeLook}
      selectedFixtureId={selectedFixtureId}
      onSelectFixture={selectFixture}
      looks={lightLooks}
      canSaveLook={!!onLightLooksChange}
      onLightLooksChange={onLightLooksChange}
      onHangPlanChange={onHangPlanChange}
    />}
    {!hangLit && boardOpen && hasHangFixtures && !lighting.enabled && <p className="muted light-board-hint">
      {t("Stage lighting is off. Previewing fixtures requires permission to change the stage lighting.", "Bühnenlicht aus · nur Ansicht. Scheinwerfer-Vorschau braucht Bearbeitungsrecht für Bühnenlicht.")}
    </p>}
    <DockPortal panel="properties"><p className="muted">{audience
      ? t("Audience view uses the venue’s audience viewpoint. Left in the plan is left here. Front faces are dark.", "Publikumssicht · Blick vom Zuschauer-Blickpunkt der Spielstätte · links im Grundriss = links hier · Vorderseite dunkel")
      : focusAimMode
        ? t("Click the floor, a wall, or a stage object to aim.", "Zielpunkt: auf Boden, Wand oder Bühnenobjekt klicken")
        : hasHangFixtures && boardOpen
          ? t("Lighting console · Master, base lighting, blackout, and faders. Load or save a look, or aim a hung fixture.", "Lichtpult · Master / Grundlicht / Blackout / Fader · Look laden oder speichern · Ausrichtung am Hang")
          : t("Dark plywood fronts, light wood frame backs, and triangular braces. Left and right match the floor plan.", "Vorderseite (Sperrholz, dunkel) · Rückseite (Holzrahmen, hell) · Stützen als Dreieckskörper · links/rechts wie im Grundriss")}</p>
    <p className="muted">{isOrthographicPreset(view)
      ? t('Fixed view. Middle or right drag or Alt + left drag to pan. Scroll to zoom.', 'Fester Blickwinkel. Mit mittlerer oder rechter Maustaste oder Alt + links ziehen zum Verschieben. Scrollen zoomt.')
      : t('Middle drag or Alt + left drag to orbit. Right drag to pan. Scroll to zoom.', 'Mit mittlerer Maustaste oder Alt + links ziehen zum Drehen. Rechts ziehen verschiebt. Scrollen zoomt.')}</p>
    {!exportAim && <details className="stage-measurements"><summary>{t("Object dimensions and orientation", "Objektmaße und Ausrichtung")}</summary>
    <ul aria-label={t("Walls in the 3D view", "Wände in der Raumsicht")}>{model.walls.map(wall => <li key={wall.id} data-testid={`stage-wall-${wall.id}`}
      data-x={wall.center.x} data-y={wall.center.y} data-z={wall.center.z}
      data-height={wall.size.y} data-width={wall.size.x} data-thickness={wall.size.z}
      data-opening-count={wall.openings.length} data-opening-width={wall.openings[0]?.width ?? ''} data-opening-height={wall.openings[0]?.height ?? ''}>
      {wall.label}: {t("Front", "Vorderseite")} {facing(wall.frontNormal, t)}</li>)}</ul>
    <StageBraceList braces={model.braces} />
    <StagePlaceholderList placeholders={model.placeholders} />
    <ul aria-label={t("Parts in the 3D view", "Bauteile in der Raumsicht")}>{resolvedObjects.map(item => <li key={item.object.id}
      data-testid={`stage-object-${item.object.id}`}>{item.object.label}: {item.resolved.name}</li>)}</ul>
    {/* DOM probes for StageParts multi-material meshes and StageJoints connectors (drei Html is not reliably queryable in e2e). */}
    <div hidden aria-hidden="true">{resolvedObjects.map(item => {
      const meshSolids = item.resolved.solids.filter(solid => !(solid.kind === 'box' && solid.assetId));
      const slots = new Set(meshSolids.map(solid => solid.material)).size;
      return <span key={item.object.id} data-testid="stage-part" data-object-id={item.object.id}
        data-solids={item.resolved.solids.length} data-slots={slots} />;
    })}{planDisplay.showConnections && resolvedJoints.map(item => (
      <span key={item.key} data-testid="stage-joint" data-joint-id={item.joint.id ?? item.key}
        data-kind={item.kind} data-variant={item.variant} data-count={item.hinges.length}
        data-a={item.joint.a.object} data-b={item.joint.b.object} />
    ))}</div>
    {resolvedJoints.length > 0 && <ul aria-label={t("Connections in the 3D view", "Verbindungen in der Raumsicht")}>{resolvedJoints.map(item => (
      <li key={item.key}>
        {labelById.get(item.joint.a.object) ?? item.joint.a.object.slice(0, 8)} ↔ {labelById.get(item.joint.b.object) ?? item.joint.b.object.slice(0, 8)}: {item.hinges.length} × DIN 56923 ({item.variant})
      </li>
    ))}</ul>}
    <StageLevelList model={model} />
    <StageOverheadList boxes={venue.overheadBoxes ?? []} trusses={venue.trusses ?? []} />
    <StageCurtainList curtains={curtains} />
    </details>}</DockPortal>
  </div>;
}
