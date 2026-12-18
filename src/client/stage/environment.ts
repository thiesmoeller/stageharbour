/**
 * Local image-based lighting for every StageCanvas. MeshStandardMaterial metals and low-roughness
 * finishes (chrome, laminate-white-gloss) need an environment map; without one they shade as if
 * the room around them were black.
 *
 * The map is generated on the canvas renderer from Three's RoomEnvironment — no CDN HDR — and
 * cached per renderer. StageCanvas acquires it, assigns `scene.environment`, and releases it on
 * unmount. `scene.background` stays the flat theme colour.
 */
import { PMREMGenerator, type Texture, type WebGLCubeRenderTarget, type WebGLRenderer } from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { StageRenderer } from './renderer.js';

export type StageEnvironment = {
  readonly texture: Texture;
  /** Drops this user. The GPU map is freed when the last user of the renderer lets go. */
  release(): void;
};

export type StageEnvironmentFactory = (renderer: StageRenderer) => { texture: Texture; dispose(): void };

export type StageEnvironmentCache = {
  acquire(renderer: StageRenderer): StageEnvironment;
  references(renderer: StageRenderer): number;
};

/**
 * PMREM size 256 keeps GGX mips sharp enough for roughness 0.08. The generator and the room
 * scene are disposed after the bake; only the cube render target is kept.
 */
export function generateRoomEnvironment(renderer: WebGLRenderer): { texture: Texture; dispose(): void } {
  const room = new RoomEnvironment();
  const pmrem = new PMREMGenerator(renderer);
  let target: WebGLCubeRenderTarget;
  try {
    target = pmrem.fromScene(room, 0, 0.1, 100, { size: 256 });
  } finally {
    room.dispose();
    pmrem.dispose();
  }
  return {
    texture: target.texture,
    dispose: () => { target.dispose(); },
  };
}

export function createStageEnvironmentCache(generate: StageEnvironmentFactory = generateRoomEnvironment): StageEnvironmentCache {
  const entries = new WeakMap<StageRenderer, { texture: Texture; dispose(): void; references: number }>();
  return {
    acquire(renderer) {
      let entry = entries.get(renderer);
      if (!entry) {
        const generated = generate(renderer);
        entry = { texture: generated.texture, dispose: generated.dispose, references: 0 };
        entries.set(renderer, entry);
      }
      entry.references += 1;
      let released = false;
      const held = entry;
      return {
        texture: held.texture,
        release() {
          if (released) return;
          released = true;
          held.references -= 1;
          if (held.references > 0) return;
          held.dispose();
          if (entries.get(renderer) === held) entries.delete(renderer);
        },
      };
    },
    references(renderer) {
      return entries.get(renderer)?.references ?? 0;
    },
  };
}

const stageEnvironments = createStageEnvironmentCache();

/** One PMREM per renderer, shared by every acquire until the last release. */
export function acquireStageEnvironment(renderer: StageRenderer): StageEnvironment {
  return stageEnvironments.acquire(renderer);
}
