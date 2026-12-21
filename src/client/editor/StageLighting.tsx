import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { Color, Group, type DirectionalLight, type Light, Object3D } from 'three';
import type { StageLightingSettings } from '../../shared/lighting.js';
import { planMmToViewMetres } from '../../shared/hangPlan.js';
import { resolveHouseScale } from '../../shared/lightBoard.js';
import type { StageBounds, Vec3 } from '../stage/cameraFraming.js';
import { toneMapStageColor } from '../stage/renderer.js';
import { LIGHT_THEMES, type LightTheme, type ShadowSpec } from '../stage/lightThemes.js';
import { fitDirectionalShadow, withShadowFootprint } from '../stage/shadowFit.js';
import type { LightBoardLive } from './lightBoardLive.js';

/** Soft shadow of the key light, for "Hohe Renderqualität". */
const KEY_SHADOW: ShadowSpec = { intensity: 0.85, bias: -0.0004, normalBias: 0.04, radius: 3, mapSize: 2048 };

/**
 * Architectural 3/4 construction rig per theme: angled front-right key light (casts crisp diagonal
 * shadows and rakes across normal maps & arch reveals) plus a soft opposite rear-left fill so
 * timber backs and DIN 56923 hinges read clearly without washing out floor shadows.
 */
const CONSTRUCTION_RIG: Readonly<Record<LightTheme['id'], {
  keyDir: Vec3; keyIntensity: number; fillDir: Vec3; fillIntensity: number; ambientIntensity: number; hemiIntensity: number;
}>> = {
  studio: { keyDir: [0.58, 0.78, -0.58], keyIntensity: 2.7, fillDir: [-0.65, 0.55, 0.65], fillIntensity: 0.75, ambientIntensity: 0.14, hemiIntensity: 0.38 },
  paper:  { keyDir: [0.65, 0.82, -0.52], keyIntensity: 2.4, fillDir: [-0.62, 0.55, 0.62], fillIntensity: 0.7,  ambientIntensity: 0.18, hemiIntensity: 0.38 },
  sunset: { keyDir: [0.78, 0.45, -0.45], keyIntensity: 2.8, fillDir: [-0.65, 0.6, 0.65],  fillIntensity: 0.65, ambientIntensity: 0.15, hemiIntensity: 0.35 },
};

/**
 * The Raumsicht's light rig: architectural 3-point construction light when Bühnenlicht is off,
 * Grundlicht (theatre mood) when it is on. It is the only source of general light in the
 * Raumsicht; Scheinwerfer come from FixtureSpotLights. House scale is read from `lightBoardLive`
 * each frame (no React re-render on a fader move).
 */
export function StageLighting({ settings, width, depth, units = 1, lightBoardLive, keyShadows = false, bounds, backdrop, theme = LIGHT_THEMES.studio }: {
  settings: StageLightingSettings; width: number; depth: number; units?: number;
  lightBoardLive?: LightBoardLive;
  /** Backdrop colour while Bühnenlicht is off (the theme's); drawn tone mapped like the scene. */
  backdrop: string;
  /** The key light casts a soft shadow fitted to `bounds` (view-space metres). */
  keyShadows?: boolean;
  bounds?: StageBounds;
  theme?: LightTheme;
}) {
  const root = useRef<Group>(null);
  const key = useRef<DirectionalLight>(null);
  const scene = useThree(state => state.scene);
  const invalidate = useThree(state => state.invalidate);
  const target = useMemo(() => new Object3D(), []);
  const shadowTarget = useMemo(() => new Object3D(), []);
  const house = useRef(new Color());
  const theatre = settings.enabled;
  const bases = useRef(new Map<Light, number>());

  useLayoutEffect(() => {
    const previous = scene.background;
    bases.current.clear();
    return () => { scene.background = previous; };
  }, [scene, settings]);
  useEffect(() => lightBoardLive?.subscribe(() => invalidate()), [lightBoardLive, invalidate]);

  useFrame(({ gl }) => {
    if (!root.current) return;
    const dim = lightBoardLive ? resolveHouseScale(lightBoardLive.get()) : 1;
    if (theatre) {
      // A dark house: the backdrop follows the Grundlicht level instead of the theme colour.
      const glow = settings.ambient / 100 * dim * 0.07;
      house.current.setRGB(0.004 + glow, 0.004 + glow * 1.05, 0.006 + glow * 1.1);
    } else {
      house.current.set(backdrop);
    }
    scene.background = toneMapStageColor(house.current, gl.toneMappingExposure);
    root.current.traverse(object => {
      if (!object.type.endsWith('Light')) return;
      const light = object as Light;
      if (!bases.current.has(light)) bases.current.set(light, light.intensity);
      light.intensity = (bases.current.get(light) ?? light.intensity) * dim;
    });
    target.updateMatrixWorld();
  }, -1);

  const w = width / 1000 * units, d = depth / 1000 * units, h = (theatre ? settings.height : 4500) / 1000 * units;
  const frontZ = -Math.max(d * 0.45, 2 * units);
  const backZ = d + Math.max(d * 0.2, 1 * units);
  const front = theatre ? settings.front : 90;
  const back = theatre ? settings.back : 25;
  const ambient = theatre ? settings.ambient : 35;
  const frontColor = theatre ? settings.frontColor : theme.key.color;
  const backColor = theatre ? settings.backColor : theme.fill.color;
  const ambientIntensity = ambient / 40;
  const keyTarget = planMmToViewMetres(width / 2, 800, depth * 0.45, width, units);
  const rig = CONSTRUCTION_RIG[theme.id];
  const span = Math.max(w, d, 6 * units);
  const keyPosition: Vec3 = theatre
    ? [w / 2, h, frontZ]
    : [keyTarget.x + rig.keyDir[0] * span, keyTarget.y + rig.keyDir[1] * span, keyTarget.z + rig.keyDir[2] * span];
  const fillPosition: Vec3 = [
    keyTarget.x + rig.fillDir[0] * span,
    keyTarget.y + rig.fillDir[1] * span,
    keyTarget.z + rig.fillDir[2] * span,
  ];

  const boundsKey = bounds ? JSON.stringify(bounds) : '';
  const direction: Vec3 = theatre
    ? [keyPosition[0] - keyTarget.x, keyPosition[1] - keyTarget.y, keyPosition[2] - keyTarget.z]
    : rig.keyDir;
  const directionKey = direction.join(',');
  // A directional light shines along (position − target) only, so the fit may move it freely
  // along that line to cover the stage without changing the lighting.
  const fit = useMemo(() => keyShadows && bounds
    ? fitDirectionalShadow(withShadowFootprint(bounds, direction, bounds.min[1]), direction, KEY_SHADOW)
    : undefined, [keyShadows, boundsKey, directionKey]);
  useLayoutEffect(() => {
    const light = key.current;
    if (!light || !fit) return;
    Object.assign(light.shadow.camera, fit.camera);
    light.shadow.camera.updateProjectionMatrix();
    if (light.shadow.mapSize.x !== fit.mapSize) {
      light.shadow.mapSize.setScalar(fit.mapSize);
      light.shadow.map?.dispose();
      light.shadow.map = null;
    }
    light.shadow.needsUpdate = true;
    invalidate();
  }, [fit, invalidate]);

  if (!theatre) {
    return <group ref={root} name="construction-lighting">
      <primitive object={target} position={[keyTarget.x, keyTarget.y, keyTarget.z]} />
      {fit && <primitive object={shadowTarget} position={fit.target} />}
      <ambientLight color={theme.ambient.color} intensity={rig.ambientIntensity} />
      <hemisphereLight args={[theme.hemisphere.sky, theme.hemisphere.ground, rig.hemiIntensity]} />
      <directionalLight ref={key} name="construction-key" position={fit ? fit.position : keyPosition} target={fit ? shadowTarget : target}
        color={theme.key.color} intensity={rig.keyIntensity} castShadow={!!fit}
        shadow-bias={KEY_SHADOW.bias} shadow-normalBias={fit?.normalBias ?? KEY_SHADOW.normalBias}
        shadow-radius={KEY_SHADOW.radius} shadow-intensity={KEY_SHADOW.intensity} />
      <directionalLight name="construction-fill" position={fillPosition} target={target}
        color={theme.fill.color} intensity={rig.fillIntensity} castShadow={false} />
    </group>;
  }

  return <group ref={root} name="theatre-lighting">
    <primitive object={target} position={[keyTarget.x, keyTarget.y, keyTarget.z]} />
    {fit && <primitive object={shadowTarget} position={fit.target} />}
    {ambientIntensity > 0 && <>
      <ambientLight intensity={ambientIntensity} />
      <hemisphereLight args={['#f2f5f8', '#4a5248', ambientIntensity * 0.55]} />
    </>}
    <directionalLight ref={key} name="theatre-key" position={fit ? fit.position : keyPosition} target={fit ? shadowTarget : target}
      color={frontColor} intensity={front / 55} castShadow={!!fit}
      shadow-bias={KEY_SHADOW.bias} shadow-normalBias={fit?.normalBias ?? KEY_SHADOW.normalBias}
      shadow-radius={KEY_SHADOW.radius} shadow-intensity={KEY_SHADOW.intensity} />
    {[.2, .8].map(frac => {
      const pos = planMmToViewMetres(width * frac, (theatre ? settings.height : 4500), 0, width, units);
      return <spotLight key={frac} name="theatre-front" position={[pos.x, h, frontZ]} target={target}
        color={frontColor} intensity={front / 55} angle={(theatre ? settings.beam : 80) * Math.PI / 360} penumbra={.45} decay={0} castShadow={false} />;
    })}
    <spotLight name="theatre-back" position={[w / 2, h, backZ]} target={target} color={backColor}
      intensity={back / 70} angle={(theatre ? settings.beam : 80) * Math.PI / 360} penumbra={.65} decay={0} castShadow={false} />
  </group>;
}
