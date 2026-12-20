import { createContext, useContext, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, type CSSProperties, type ReactNode, type Ref } from 'react';
import { Canvas, useThree } from '@react-three/fiber';
import { OrbitControls, OrthographicCamera, PerspectiveCamera } from '@react-three/drei';
import { getConsoleFunction, MOUSE, TOUCH, OrthographicCamera as ThreeOrthographicCamera, PerspectiveCamera as ThreePerspectiveCamera, setConsoleFunction, type Camera, type Mesh, type Scene } from 'three';
import {
  DEFAULT_STAGE_BOUNDS, adaptiveClipPlanes, boundsCenter, boundsSize, isUsableBounds, resolveStageCamera, vector,
  type StageBounds, type StageCameraConfig, type Vec3, type Viewport,
} from './cameraFraming.js';
import { DEFAULT_LIGHT_THEME_ID, lightTheme, type LightTheme, type LightThemeId } from './lightThemes.js';
import { acquireStageEnvironment } from './environment.js';
import { applyStageAppearance, applyStageRendererSettings, createStageRenderer, pixelRatioRange, shadowMapConfig, type StageQuality, type StageRenderer } from './renderer.js';
import { stageTextures } from './stageAssets.js';
import { StageLights } from './StageLights.js';

if (import.meta.env.DEV) {
  // React Three Fiber 9 still constructs Clock for each Canvas. Remove this filter
  // when the renderer migrates to Timer (pmndrs/react-three-fiber#3741).
  const previous = getConsoleFunction();
  setConsoleFunction((level, message, ...params) => {
    if (level === 'warn' && message === 'THREE.Clock: This module has been deprecated. Please use THREE.Timer instead.') return;
    if (previous) previous(level, message, ...params);
    else console[level](message, ...params);
  });
}

/** A camera, or a function of the canvas size in CSS pixels (re-applied when the size changes). */
export type StageCameraInput = StageCameraConfig | ((viewport: Viewport) => StageCameraConfig);

export type StageCameraPose = {
  projection: 'orthographic' | 'perspective';
  position: Vec3;
  target: Vec3;
  zoomFactor: number;
};

export type StageCameraMemory = {
  read(): StageCameraPose | undefined;
  write(pose: StageCameraPose): void;
};

export type StageControlsConfig = {
  /** Editors reserve plain left drag for tools. Previews also orbit with plain left drag. */
  buttons?: 'editor' | 'preview';
  enableRotate?: boolean;
  enablePan?: boolean;
  enableZoom?: boolean;
  enableDamping?: boolean;
  maxPolarAngle?: number;
  minDistance?: number;
  maxDistance?: number;
};

/** `solid` is a theme-coloured floor plane; `shadow` only darkens where shadows fall. */
export type StageGroundMode = 'none' | 'solid' | 'shadow';

export type StageCanvasHandle = {
  readonly gl: StageRenderer;
  readonly scene: Scene;
  readonly camera: Camera;
  invalidate(): void;
  /** Renders one frame synchronously, for captures and `frameloop="never"`. */
  render(): void;
};

export type StageCanvasProps = {
  children?: ReactNode;
  theme?: LightThemeId;
  quality?: StageQuality;
  /** Stage extent in view-space metres: fits the shadow camera, the ground and `frame` cameras. */
  bounds?: StageBounds;
  camera?: StageCameraInput;
  /** Change it to put the camera back on `camera` after the user moved it (a "fit" button). */
  cameraRevision?: number;
  cameraMemory?: StageCameraMemory;
  controls?: StageControlsConfig | false;
  /** Theme lights. Callers that bring their own lighting rig pass false. */
  lights?: boolean;
  ground?: StageGroundMode;
  /** Click on empty space or on objects without pointer handlers; drags over 2 px do not count. */
  onPointerMissed?: (event: MouseEvent) => void;
  /** Defaults to `demand`: frames render on change only. */
  frameloop?: 'always' | 'demand' | 'never';
  /** Creation-time only. */
  preserveDrawingBuffer?: boolean;
  ref?: Ref<StageCanvasHandle>;
  className?: string;
  style?: CSSProperties;
  id?: string;
  role?: string;
  'aria-label'?: string;
};

export type StageCanvasContextValue = { theme: LightTheme; quality: StageQuality; bounds?: StageBounds };

const StageCanvasContext = createContext<StageCanvasContextValue | null>(null);

export function useStageCanvas() {
  const value = useContext(StageCanvasContext);
  if (!value) throw new Error('useStageCanvas must be used inside a StageCanvas');
  return value;
}

const DEFAULT_CAMERA: StageCameraConfig = { mode: 'frame' };

export function StageCanvas({
  children, theme = DEFAULT_LIGHT_THEME_ID, quality = 'enhanced', bounds, camera = DEFAULT_CAMERA, cameraRevision = 0, cameraMemory, controls = {},
  lights = true, ground = 'none', onPointerMissed, frameloop = 'demand', preserveDrawingBuffer = false, ref, ...rest
}: StageCanvasProps) {
  const spec = lightTheme(theme);
  const boundsKey = bounds ? JSON.stringify(bounds) : '';
  const stableBounds = useMemo(() => isUsableBounds(bounds) ? bounds : undefined, [boundsKey]);
  const groundBounds = stableBounds ?? DEFAULT_STAGE_BOUNDS;
  const context = useMemo(() => ({ theme: spec, quality, bounds: stableBounds }), [spec, quality, stableBounds]);
  return <Canvas {...rest} frameloop={frameloop} dpr={pixelRatioRange(quality)} shadows={shadowMapConfig(quality)}
    gl={({ canvas, powerPreference }) => createStageRenderer({ canvas: canvas as HTMLCanvasElement, preserveDrawingBuffer, powerPreference })}
    onPointerMissed={event => {
      // Fiber also reports contextmenu as a miss, even at the start of a right-button pan.
      if (event.type === 'click' && event.button === 0) onPointerMissed?.(event);
    }}>
    <StageCanvasContext.Provider value={context}>
      <StageHandle handleRef={ref} />
      <RendererAppearance theme={spec} quality={quality} />
      <TextureArrivals />
      <StageCameraRig input={camera} revision={cameraRevision} memory={cameraMemory} bounds={stableBounds} controls={controls} />
      {lights && <StageLights theme={spec} quality={quality} bounds={stableBounds} shadowGroundY={ground !== 'none' ? groundBounds.min[1] : undefined} />}
      {ground !== 'none' && <StageGround mode={ground} theme={spec} bounds={groundBounds} />}
      {children}
    </StageCanvasContext.Provider>
  </Canvas>;
}

function StageHandle({ handleRef }: { handleRef?: Ref<StageCanvasHandle> }) {
  const get = useThree(state => state.get);
  useImperativeHandle(handleRef, () => ({
    get gl() { return get().gl; },
    get scene() { return get().scene; },
    get camera() { return get().camera; },
    invalidate: () => get().invalidate(),
    render: () => {
      const state = get();
      state.gl.render(state.scene, state.camera);
    },
  }), [get]);
  return null;
}

/** Textures arrive after the frame that first used their material; a demand-driven canvas draws again. */
function TextureArrivals() {
  const invalidate = useThree(state => state.invalidate);
  useEffect(() => stageTextures.subscribe(() => invalidate()), [invalidate]);
  return null;
}

function RendererAppearance({ theme, quality }: { theme: LightTheme; quality: StageQuality }) {
  const gl = useThree(state => state.gl);
  const scene = useThree(state => state.scene);
  const invalidate = useThree(state => state.invalidate);
  useLayoutEffect(() => {
    applyStageRendererSettings(gl);
    applyStageAppearance(gl, { background: theme.background, exposure: theme.toneMappingExposure });
    invalidate();
  }, [gl, theme, invalidate]);
  // Simple quality still uses IBL: Raumsicht (until "Hohe Renderqualität"), PartPreview3D and
  // ModelCanvas draw MeshStandardMaterial at this quality, and a PMREM bake is a one-time cost.
  useLayoutEffect(() => {
    const environment = acquireStageEnvironment(gl);
    scene.environment = environment.texture;
    invalidate();
    return () => {
      if (scene.environment === environment.texture) scene.environment = null;
      environment.release();
    };
  }, [gl, scene, invalidate]);
  useLayoutEffect(() => {
    scene.environmentIntensity = theme.environmentIntensity;
    invalidate();
  }, [scene, theme, invalidate]);
  useLayoutEffect(() => {
    // Shadow-map enablement is part of every lit material's program key.
    scene.traverse(object => {
      const material = (object as Mesh).material;
      if (!material) return;
      for (const entry of Array.isArray(material) ? material : [material]) entry.needsUpdate = true;
    });
    invalidate();
  }, [quality, scene, invalidate]);
  return null;
}

type OrbitControlsLike = {
  target: { x: number; y: number; z: number; set(x: number, y: number, z: number): void };
  update(): void;
  touches: { ONE: TOUCH; TWO: TOUCH };
  mouseButtons: Record<'LEFT' | 'MIDDLE' | 'RIGHT', MOUSE | -1 | null>;
  addEventListener(type: 'change', listener: () => void): void;
  removeEventListener(type: 'change', listener: () => void): void;
};

/** Decide at pointer-down so pressing Alt during an edit can still bypass snapping. */
export function startsCameraGesture(event: PointerEvent) {
  return event.button === 1 || event.button === 2 || (event.button === 0 && event.altKey);
}

function bindNavigation(canvas: HTMLCanvasElement, controls: OrbitControlsLike, preview: boolean, rotate: boolean) {
  const orbit = rotate ? MOUSE.ROTATE : MOUSE.PAN;
  const buttons = controls.mouseButtons;
  buttons.MIDDLE = orbit;
  buttons.RIGHT = MOUSE.PAN;
  buttons.LEFT = preview ? orbit : -1;
  controls.touches.ONE = rotate ? TOUCH.ROTATE : TOUCH.PAN;
  controls.touches.TWO = TOUCH.DOLLY_PAN;

  // OrbitControls reads the mapping once per press. Filter the click browsers synthesize
  // after dragging, while keeping stationary Alt-click available for sampling paint.
  let start: { pointerId: number; x: number; y: number } | undefined;
  let dragged = false;
  function down(event: PointerEvent) {
    buttons.LEFT = preview || event.altKey ? orbit : -1;
    start = preview || startsCameraGesture(event) || event.pointerType === 'touch'
      ? { pointerId: event.pointerId, x: event.clientX, y: event.clientY } : undefined;
    dragged = false;
  }
  function move(event: PointerEvent) {
    if (!start || event.pointerId !== start.pointerId || !event.buttons) return;
    if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > 3) dragged = true;
  }
  function click(event: MouseEvent) {
    if (dragged) event.stopPropagation();
  }
  canvas.addEventListener('pointerdown', down, true);
  canvas.addEventListener('pointermove', move, true);
  canvas.addEventListener('click', click, true);
  return () => {
    canvas.removeEventListener('pointerdown', down, true);
    canvas.removeEventListener('pointermove', move, true);
    canvas.removeEventListener('click', click, true);
  };
}

function StageCameraRig({ input, revision, memory, bounds, controls }: {
  input: StageCameraInput; revision: number; memory?: StageCameraMemory; bounds?: StageBounds; controls: StageControlsConfig | false;
}) {
  const width = useThree(state => state.size.width);
  const height = useThree(state => state.size.height);
  const camera = useThree(state => state.camera);
  const active = useThree(state => state.controls) as OrbitControlsLike | null;
  const invalidate = useThree(state => state.invalidate);
  const look = resolveStageCamera(typeof input === 'function' ? input({ width, height }) : input, { width, height }, bounds);
  const lookKey = JSON.stringify(look);
  const retentionReady = !!memory && width > 0 && height > 0;
  const applied = useRef<{ memory: StageCameraMemory; revision: number }>(undefined);
  const canvas = useThree(state => state.gl.domElement);
  const rotate = controls && (controls.enableRotate ?? true);
  const buttons = controls ? controls.buttons ?? 'editor' : undefined;
  useLayoutEffect(() => {
    const orthographic = camera instanceof ThreeOrthographicCamera;
    const matchesProjection = look.projection === 'orthographic' ? orthographic : camera instanceof ThreePerspectiveCamera;
    const canRemember = !!(retentionReady && active && matchesProjection);
    const previous = applied.current;
    const reset = previous?.memory === memory && previous?.revision !== revision;
    const saved = canRemember && !reset ? memory?.read() : undefined;
    const pose = saved?.projection === look.projection ? saved : undefined;
    const position = pose?.position ?? look.position;
    const target = pose?.target ?? look.target;
    camera.up.set(...look.up);
    camera.position.set(...position);
    camera.lookAt(...target);
    if (camera instanceof ThreeOrthographicCamera || camera instanceof ThreePerspectiveCamera) {
      camera.near = look.near;
      camera.far = look.far;
      if (camera instanceof ThreeOrthographicCamera) camera.zoom = look.zoom * (pose?.zoomFactor ?? 1);
      else camera.fov = look.fov;
      camera.updateProjectionMatrix();
    }
    if (active) {
      active.target.set(...target);
      active.update();
    }
    invalidate();
    if (!active) return;

    const onChange = () => {
      if (!(camera instanceof ThreeOrthographicCamera || camera instanceof ThreePerspectiveCamera)) return;
      if (memory && canRemember) {
        memory.write({
          projection: look.projection, position: camera.position.toArray(),
          target: [active.target.x, active.target.y, active.target.z],
          zoomFactor: camera instanceof ThreeOrthographicCamera ? camera.zoom / look.zoom : 1,
        });
      }
      const { near, far } = adaptiveClipPlanes(camera.position.distanceTo(active.target));
      if (camera.near === near && camera.far === far) return;
      camera.near = near;
      camera.far = far;
      camera.updateProjectionMatrix();
      invalidate();
    };
    if (memory && canRemember) {
      applied.current = { memory, revision };
      onChange();
    }
    active.addEventListener('change', onChange);
    return () => active.removeEventListener('change', onChange);
  }, [lookKey, revision, memory, camera, active, retentionReady, invalidate]);
  useLayoutEffect(() => {
    if (!active || !buttons) return;
    return bindNavigation(canvas, active, buttons === 'preview', rotate);
  }, [active, buttons, canvas, rotate]);
  return <>
    {look.projection === 'orthographic'
      ? <OrthographicCamera makeDefault position={vector(look.position)} up={vector(look.up)} zoom={look.zoom} near={look.near} far={look.far} />
      : <PerspectiveCamera makeDefault position={vector(look.position)} up={vector(look.up)} fov={look.fov} near={look.near} far={look.far} />}
    {controls && <OrbitControls makeDefault
      enableRotate={rotate} enablePan={controls.enablePan ?? true} enableZoom={controls.enableZoom ?? true}
      enableDamping={controls.enableDamping ?? true} maxPolarAngle={controls.maxPolarAngle ?? Math.PI - 0.05}
      minDistance={controls.minDistance ?? 0.1} maxDistance={controls.maxDistance ?? 500} />}
  </>;
}

function StageGround({ mode, theme, bounds }: { mode: Exclude<StageGroundMode, 'none'>; theme: LightTheme; bounds: StageBounds }) {
  const [cx, , cz] = boundsCenter(bounds);
  const [sx, , sz] = boundsSize(bounds);
  const extent = Math.max(20, 4 * Math.max(sx, sz));
  return <mesh name="stage-ground" rotation={[-Math.PI / 2, 0, 0]} position={[cx, bounds.min[1], cz]} receiveShadow>
    <planeGeometry args={[extent, extent]} />
    {mode === 'shadow'
      ? <shadowMaterial opacity={0.3} depthWrite={false} />
      : <meshStandardMaterial color={theme.ground} roughness={1} metalness={0} />}
  </mesh>;
}
