/* tslint:disable */
/* eslint-disable */

export function boolean_op(request_json: string): string;

export function boolean_planar_body(request_json: string): string;

/**
 * Build an exact curved Hallenschale wall (Y-up venue coordinates: plan x/z, vertical y)
 * with arbitrary door/window openings subtracted via Solidcore B-rep Booleans.
 */
export function build_curved_wall(request_json: string): string;

export function extrude_region(request_json: string): string;

export function kernel_info(): string;

export function tessellate_record(request_json: string): string;

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly boolean_op: (a: number, b: number) => [number, number];
    readonly boolean_planar_body: (a: number, b: number) => [number, number];
    readonly build_curved_wall: (a: number, b: number) => [number, number];
    readonly extrude_region: (a: number, b: number) => [number, number];
    readonly kernel_info: () => [number, number];
    readonly tessellate_record: (a: number, b: number) => [number, number];
    readonly __wbindgen_externrefs: WebAssembly.Table;
    readonly __wbindgen_malloc: (a: number, b: number) => number;
    readonly __wbindgen_realloc: (a: number, b: number, c: number, d: number) => number;
    readonly __wbindgen_free: (a: number, b: number, c: number) => void;
    readonly __wbindgen_start: () => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
