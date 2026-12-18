/**
 * Three's Basis/KTX2 transcoder builds embind invokers with `new Function(...)`.
 * The hosted CSP allows WASM (`wasm-unsafe-eval`) and forbids JavaScript eval, so
 * default starter finishes that load Pascal KTX2 maps would throw in the worker.
 *
 * This keeps the shipped transcoder and replaces only `craftInvokerFunction` with
 * a closure that wires arguments the same way, without evaluating a string.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { Plugin } from 'vite';

const require = createRequire(import.meta.url);

const CRAFT_INVOKER = /function craftInvokerFunction\(humanName,argTypes,classType,cppInvokerFunc,cppTargetFunc,isAsync\)\{[\s\S]*?return createNamedFunction\(humanName,invokerFn\)\}/;

/** Same calling convention as Emscripten's generated invoker, without `new Function`. */
export const CSP_SAFE_CRAFT_INVOKER = `function craftInvokerFunction(humanName,argTypes,classType,cppInvokerFunc,cppTargetFunc,isAsync){
var argCount=argTypes.length;
if(argCount<2){throwBindingError("argTypes array size mismatch! Must at least get return value and 'this' types!")}
var isClassMethodFunc=argTypes[1]!==null&&classType!==null;
var needsDestructorStack=usesDestructorStack(argTypes);
var returns=argTypes[0].name!=="void";
var invokerFn=function(){
if(arguments.length!==argCount-2){throwBindingError("function "+humanName+" called with "+arguments.length+" arguments, expected "+(argCount-2))}
var destructors=needsDestructorStack?[]:null;
var dtorStack=needsDestructorStack?destructors:null;
var wired=[];
if(isClassMethodFunc){wired.push(argTypes[1]["toWireType"](dtorStack,this))}
for(var i=0;i<argCount-2;++i){wired.push(argTypes[i+2]["toWireType"](dtorStack,arguments[i]))}
var rv=cppInvokerFunc.apply(null,[cppTargetFunc].concat(wired));
if(needsDestructorStack){runDestructors(destructors)}
else{
for(var j=isClassMethodFunc?1:2;j<argTypes.length;++j){
if(argTypes[j].destructorFunction!==null){
var wiredIndex=isClassMethodFunc?j-1:j-2;
argTypes[j].destructorFunction(wired[wiredIndex]);
}
}
}
if(returns||isAsync){return argTypes[0]["fromWireType"](rv)}
};
return createNamedFunction(humanName,invokerFn)
}`;

export function patchBasisTranscoderSource(source: string): string {
  if (!CRAFT_INVOKER.test(source)) {
    throw new Error('basis_transcoder.js no longer contains the embind craftInvokerFunction that needs a CSP-safe replacement');
  }
  if (!source.includes('newFunc(Function,args)')) {
    throw new Error('basis_transcoder.js craftInvokerFunction no longer builds invokers with new Function');
  }
  const patched = source.replace(CRAFT_INVOKER, CSP_SAFE_CRAFT_INVOKER);
  if (patched.includes('newFunc(Function,args)')) {
    throw new Error('CSP-safe Basis patch left a new Function invoker in place');
  }
  return patched;
}

export function readPatchedBasisTranscoder(): string {
  const path = require.resolve('three/examples/jsm/libs/basis/basis_transcoder.js');
  return patchBasisTranscoderSource(readFileSync(path, 'utf8'));
}

function isBasisTranscoderJs(urlOrFile: string) {
  return /basis_transcoder(?:-[A-Za-z0-9_-]+)?\.js(?:$|\?)/.test(urlOrFile);
}

export function cspSafeBasisTranscoder(): Plugin {
  return {
    name: 'csp-safe-basis-transcoder',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (!req.url || !isBasisTranscoderJs(req.url)) {
          next();
          return;
        }
        res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
        res.end(readPatchedBasisTranscoder());
      });
    },
    generateBundle(_options, bundle) {
      for (const item of Object.values(bundle)) {
        if (item.type !== 'asset' || !isBasisTranscoderJs(item.fileName)) continue;
        const source = typeof item.source === 'string' ? item.source : Buffer.from(item.source).toString('utf8');
        item.source = patchBasisTranscoderSource(source);
      }
    },
  };
}
