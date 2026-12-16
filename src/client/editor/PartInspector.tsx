import { useLocale } from '../i18n.js';
import { useEffect, useState, type FormEvent } from 'react';
import {
  DEFAULT_HINGES_PER_JOINT, DEFAULT_JOINT_HINGE_VARIANT, SCENERY_HINGE_VARIANTS,
  type Joint, type LayoutObject, type PartFaceFinish,
} from '../../shared/layout.js';
import type { ResolvedLayoutObject } from '../../shared/layoutObjects.js';
import { fittingStockItems, stockItemFits } from '../../shared/partLists.js';
import type { PartSummary, StockItem } from '../../shared/parts/catalog.js';
import { isHingeConnectable, type PartParameter } from '../../shared/parts/definition.js';
import { visibleParameters } from '../../shared/parts/visibleParameters.js';
import type { FaceSurfacing, SurfaceFinish } from '../../shared/surfaces.js';
import { confirmDiscardPending, usePendingApplyForm } from './usePendingApplyForm.js';
import { FinishEditor } from './WallSurfaceEditor.js';

type SupportOption = { id: string; label: string };

function surfacing(value: PartFaceFinish | undefined): FaceSurfacing {
  if (!value) return {};
  return 'kind' in value ? { full: value } : value;
}

function PartFaceEditor({ id, label, value, height, onChange }: {
  id: string;
  label: string;
  value?: PartFaceFinish;
  height: number;
  onChange: (value?: PartFaceFinish) => void;
}) {
  const face = surfacing(value);
  const banded = face.splitMm !== undefined;
  const setFull = (finish?: SurfaceFinish) => onChange(finish);
  return <fieldset className="surface-face-editor"><legend>{label}</legend>
    <label htmlFor={`${id}-mode`}>Aufteilung</label>
    <select id={`${id}-mode`} aria-label={`${label} Aufteilung`} value={banded ? 'bands' : 'full'} onChange={event => {
      if (event.target.value === 'bands') onChange({
        splitMm: Math.max(1, Math.round(height / 2)),
        lower: face.full,
        upper: face.full,
      });
      else setFull(face.full ?? face.lower ?? face.upper);
    }}>
      <option value="full">Ganze Fläche</option>
      <option value="bands">Unteres / oberes Band</option>
    </select>
    {banded ? <>
      <label htmlFor={`${id}-split`}>Teilungshöhe (mm)</label>
      <input id={`${id}-split`} type="number" min={1} max={100000} value={face.splitMm}
        onChange={event => onChange({ ...face, splitMm: Number(event.target.value) || 1, full: undefined })} />
      <FinishEditor id={`${id}-lower`} finish={face.lower} faceHeightMm={face.splitMm!}
        onChange={finish => onChange({ ...face, full: undefined, lower: finish, splitMm: face.splitMm })} />
      <FinishEditor id={`${id}-upper`} finish={face.upper} faceHeightMm={Math.max(1, height - face.splitMm!)}
        onChange={finish => onChange({ ...face, full: undefined, upper: finish, splitMm: face.splitMm })} />
    </> : <FinishEditor id={`${id}-full`} finish={face.full} faceHeightMm={height} onChange={setFull} />}
  </fieldset>;
}

function ParameterField({ parameter, value }: { parameter: PartParameter; value: number }) {
  const { t } = useLocale();
  const id = `part-parameter-${parameter.key}`;
  const [sliderValue, setSliderValue] = useState(value);
  useEffect(() => { setSliderValue(value); }, [value]);
  if (parameter.type === 'toggle') {
    return <div><label htmlFor={id}>{parameter.label}</label><select id={id} name={`parameter:${parameter.key}`} defaultValue={value}>
      <option value={0}>{t("Off", "Aus")}</option><option value={1}>{t("On", "Ein")}</option>
    </select></div>;
  }
  if (parameter.values?.length) {
    return <div><label htmlFor={id}>{parameter.label}</label><select id={id} name={`parameter:${parameter.key}`} defaultValue={value}>
      {parameter.values.map(option => <option key={option} value={option}>{option}</option>)}
    </select></div>;
  }
  if ((parameter.scope === 'state' || parameter.type === 'percent') && parameter.range) {
    const unit = parameter.type === 'percent' ? ' %' : parameter.type === 'angle' ? ' °' : parameter.type === 'length' ? ' mm' : '';
    return <div>
      <label htmlFor={id}>{parameter.label} <span className="muted-inline">({sliderValue}{unit})</span></label>
      <input id={id} name={`parameter:${parameter.key}`} type="range"
        min={parameter.range.min} max={parameter.range.max} step={parameter.range.step ?? 1}
        value={sliderValue} onChange={event => setSliderValue(Number(event.target.value))} />
    </div>;
  }
  return <div><label htmlFor={id}>{parameter.label}</label><input id={id} name={`parameter:${parameter.key}`}
    type="number" step={parameter.range?.step ?? 'any'} min={parameter.range?.min} max={parameter.range?.max}
    defaultValue={value} required /></div>;
}

export function PartInspector({ item, summary, latestRevision, stockItems, assignedElsewhere = new Map(), supports, readOnly, onApply, onRemove, onUpdateRevision, onPendingChange, joints = [], otherObjects = [], onConnect, onUpdateJoint, onDisconnect }: {
  item: ResolvedLayoutObject;
  summary?: PartSummary;
  latestRevision?: number;
  stockItems: readonly StockItem[];
  /** Labels of the other objects in this Bühnenbild per assigned stock piece. */
  assignedElsewhere?: ReadonlyMap<string, readonly string[]>;
  supports: readonly SupportOption[];
  readOnly: boolean;
  onApply: (object: LayoutObject) => void;
  onRemove: () => void;
  onUpdateRevision: () => void;
  onPendingChange?: (pending: boolean) => void;
  joints?: readonly Joint[];
  otherObjects?: readonly { id: string; label: string; hingeConnectable?: boolean }[];
  onConnect?: (targetObjectId: string, variant: string, count: number) => void;
  onUpdateJoint?: (joint: Joint, patch: { variant?: string; count?: number }) => void;
  onDisconnect?: (joint: Joint) => void;
}) {
  const { object, definition, resolved } = item;
  const { t } = useLocale();
  const { pending, resetKey, markPending, clearPending, discard, formProps } = usePendingApplyForm(onPendingChange);
  const [variantKey, setVariantKey] = useState(object.variant ?? '');
  useEffect(() => { setVariantKey(object.variant ?? ''); }, [object.id, object.variant, resetKey]);
  const parameters = visibleParameters(definition, variantKey || undefined);
  const faces = [...new Map(resolved.faces.map(face => [face.key, face])).values()];
  const [finishes, setFinishes] = useState<NonNullable<LayoutObject['finishes']>>(() => object.finishes ?? {});
  const [connectTarget, setConnectTarget] = useState('');
  const [connectVariant, setConnectVariant] = useState<string>(DEFAULT_JOINT_HINGE_VARIANT);
  const [connectCount, setConnectCount] = useState<number>(DEFAULT_HINGES_PER_JOINT);
  const myJoints = joints.filter(joint => joint.a.object === object.id || joint.b.object === object.id);
  const labelById = new Map(otherObjects.map(entry => [entry.id, entry.label]));
  const canConnectHinges = isHingeConnectable(item.definition);
  const connectableTargets = otherObjects.filter(entry => entry.hingeConnectable !== false);
  const compatibleStock = fittingStockItems(stockItems, item);
  const assigned = object.stockItemId ? stockItems.find(stock => stock.id === object.stockItemId) : undefined;
  const stockOptions = assigned && !compatibleStock.includes(assigned) ? [assigned, ...compatibleStock] : compatibleStock;
  const stockWarnings = object.stockItemId ? [
    ...!assigned ? ['Das zugeordnete Bestandsstück ist nicht mehr im Bestand.'] : [],
    ...assigned && !assigned.usable ? [`${assigned.label} ist als nicht verwendbar markiert.`] : [],
    ...assigned && (assigned.archived || !stockItemFits(assigned, item))
      ? [`${assigned.label} passt nicht zu diesem Bauteil (anderes Bauteil, andere Variante oder andere Maße).`] : [],
    ...assignedElsewhere.get(object.stockItemId)?.length
      ? [`${assigned?.label ?? 'Das Bestandsstück'} ist auch „${assignedElsewhere.get(object.stockItemId)!.join('“, „')}“ zugeordnet.`] : [],
  ] : [];
  useEffect(() => { setFinishes(object.finishes ?? {}); }, [object.id, object.finishes]);
  function discardAll() {
    setFinishes(object.finishes ?? {});
    discard();
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const values: Record<string, number> = { ...object.values };
    const state: Record<string, number> = { ...object.state };
    for (const parameter of parameters) {
      const value = Number(data.get(`parameter:${parameter.key}`));
      if (!Number.isFinite(value)) return;
      (parameter.scope === 'state' ? state : values)[parameter.key] = value;
    }
    const support = String(data.get('support') ?? '');
    const stockItemId = String(data.get('stockItemId') ?? '');
    const assemblyRaw = String(data.get('assemblyNumber') ?? '');
    const variant = String(data.get('variant') ?? '');
    const {
      variant: _variant, values: _values, state: _state, support: _support,
      stockItemId: _stockItemId, assemblyNumber: _assemblyNumber, finishes: _finishes,
      ...base
    } = object;
    clearPending();
    onApply({
      ...base,
      label: String(data.get('label') ?? object.label).trim(),
      ...(variant ? { variant } : {}),
      ...(Object.keys(values).length ? { values } : {}),
      ...(Object.keys(state).length ? { state } : {}),
      x: Number(data.get('x')),
      y: Number(data.get('y')),
      rotation: Number(data.get('rotation')),
      ...(support ? { support } : {}),
      ...(stockItemId ? { stockItemId } : {}),
      ...(assemblyRaw ? { assemblyNumber: Number(assemblyRaw) } : {}),
      ...(Object.keys(finishes).length ? { finishes } : {}),
    });
  }
  return <aside className="wall-inspector">
    <h3>{t("Part", "Bauteil")}</h3>
    <p className="muted">{definition.name} · Revision {object.part.revision}{summary ? ` · ${summary.category}` : ''}</p>
    {latestRevision && latestRevision > object.part.revision && !readOnly && <p className="warning">
      {t(`Revision ${latestRevision} is available.`, `Revision ${latestRevision} ist verfügbar.`)} <button type="button" className="quiet" onClick={onUpdateRevision}>{t("Update revision", "Revision aktualisieren")}</button>
    </p>}
    <form key={`${JSON.stringify(object)}:${resetKey}`} onSubmit={submit} {...formProps}><fieldset disabled={readOnly}>
      <label htmlFor="part-label">{t("Label", "Bezeichnung")}</label>
      <input id="part-label" name="label" defaultValue={object.label} maxLength={120} required />
      {!!definition.variants?.length && <>
        <label htmlFor="part-variant">{t("Variant", "Variante")}</label>
        <select id="part-variant" name="variant" value={variantKey} onChange={event => setVariantKey(event.target.value)}>
          {!object.variant && <option value="">{t("Default", "Standard")}</option>}
          {definition.variants.map(variant => <option key={variant.key} value={variant.key}>{variant.label}</option>)}
        </select>
      </>}
      <div className="numeric-fields">
        <div><label htmlFor="part-x">X (mm)</label><input id="part-x" name="x" type="number" step="any" defaultValue={object.x} required /></div>
        <div><label htmlFor="part-y">Y (mm)</label><input id="part-y" name="y" type="number" step="any" defaultValue={object.y} required /></div>
        <div><label htmlFor="part-rotation">{t("Rotation (°)", "Drehung (°)")}</label><input id="part-rotation" name="rotation" type="number" step="any" min={-360} max={360} defaultValue={object.rotation} required /></div>
      </div>
      {parameters.length > 0 && <details open><summary>{t("Parameters and state", "Parameter und Zustand")}</summary><div className="numeric-fields">
        {parameters.map(parameter => <ParameterField key={parameter.key} parameter={parameter} value={resolved.values[parameter.key] ?? parameter.default} />)}
      </div></details>}
      <label htmlFor="part-support">{t("Support", "Auflage")}</label>
      <select id="part-support" name="support" defaultValue={object.support ?? ''}>
        <option value="">{t("Audience floor / automatic", "Zuschauerboden / automatisch")}</option>
        {supports.filter(option => option.id !== object.id).map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
      </select>
      <label htmlFor="part-stock">{t("Stock item", "Bestandsstück")}</label>
      <select id="part-stock" name="stockItemId" defaultValue={object.stockItemId ?? ''}>
        <option value="">{t("No stock item", "Kein Bestandsstück")}</option>
        {stockOptions.map(stock => <option key={stock.id} value={stock.id} disabled={stock.id !== object.stockItemId
          && (!stock.usable || assignedElsewhere.has(stock.id))}>
          {stock.label}{stock.usable ? '' : t(" · unavailable", " · nicht verwendbar")}{assignedElsewhere.has(stock.id) ? t(" · already assigned", " · schon zugeordnet") : ''}
        </option>)}
      </select>
      {stockWarnings.length > 0 && <ul className="warning" data-testid="part-stock-warnings">
        {stockWarnings.map(message => <li key={message}>{message}</li>)}
      </ul>}
      <label htmlFor="part-assembly">{t("Assembly number", "Montagenummer")}</label>
      <input id="part-assembly" name="assemblyNumber" type="number" min={1} max={250} defaultValue={object.assemblyNumber ?? ''} />
      {faces.length > 0 && <details><summary>{t("Surfaces", "Oberflächen")}</summary>
        {faces.map(face => <PartFaceEditor key={face.key} id={`part-finish-${face.key}`} label={face.label}
          value={finishes[face.key]} height={resolved.height}
          onChange={finish => {
            markPending();
            setFinishes(current => {
              const next = { ...current };
              if (finish) next[face.key] = finish;
              else delete next[face.key];
              return next;
            });
          }} />)}
      </details>}
      {!readOnly && <div className="form-actions"><button type="submit">{t("Apply", "Übernehmen")}</button>
        {pending && <button type="button" className="quiet" onClick={discardAll}>{t("Discard", "Verwerfen")}</button>}
        <button type="button" className="quiet" onClick={() => void confirmDiscardPending(pending).then(ok => {
          if (ok) onRemove();
        })}>{t("Delete part", "Bauteil löschen")}</button></div>}
    </fieldset></form>
    {(myJoints.length > 0 || (canConnectHinges && !readOnly && connectableTargets.length > 0 && onConnect)) && (
      <details open={myJoints.length > 0} data-testid="part-connections">
        <summary>
          {t("Connections · Loose-pin hinge DIN 56923", "Verbindungen · Kulissenscharnier DIN 56923")} ({myJoints.length})
        </summary>
        {myJoints.length === 0
          ? <p className="muted">{t("No hinge connections yet.", "Noch keine Scharnier-Verbindungen.")}</p>
          : <ul className="part-joint-list">
            {myJoints.map((joint, idx) => {
              const partnerId = joint.a.object === object.id ? joint.b.object : joint.a.object;
              const myConnectorKey = joint.a.object === object.id ? joint.a.connector : joint.b.connector;
              const myConnector = item.connectors.find(c => c.id === myConnectorKey);
              const connectorTag = myConnector?.kind === 'brace-mount'
                ? t("Brace mount", "Stützenanschluss")
                : myConnector?.kind === 'hinge-edge'
                  ? t("Hinge edge", "Scharnierkante")
                  : undefined;
              const partnerLabel = labelById.get(partnerId) ?? partnerId.slice(0, 8);
              const isHingeJoint = Boolean(joint.hardware) || canConnectHinges || (joint.count ?? DEFAULT_HINGES_PER_JOINT) > 0;
              const variant = joint.variant ?? DEFAULT_JOINT_HINGE_VARIANT;
              const count = joint.count ?? DEFAULT_HINGES_PER_JOINT;
              return <li key={joint.id ?? `${joint.a.object}-${joint.b.object}-${idx}`} className="part-joint-row">
                <div><strong>{partnerLabel}</strong>{connectorTag ? <span className="muted-inline"> · {connectorTag}</span> : null}</div>
                <div className="part-joint-controls">
                  {isHingeJoint && <>
                    <select
                      aria-label={t("Hinge size", "Scharniergröße")}
                      value={variant}
                      disabled={readOnly || !onUpdateJoint}
                      onChange={event => onUpdateJoint?.(joint, { variant: event.target.value })}
                    >
                      {SCENERY_HINGE_VARIANTS.map(v => <option key={v.key} value={v.key}>{v.label}</option>)}
                    </select>
                    <input
                      type="number"
                      aria-label={t("Hinge count", "Anzahl Scharniere")}
                      min={0} max={20} step={1}
                      value={count}
                      disabled={readOnly || !onUpdateJoint}
                      style={{ width: '4.2rem' }}
                      onChange={event => onUpdateJoint?.(joint, { count: Math.max(0, Math.min(20, Math.round(Number(event.target.value) || 0))) })}
                    />
                  </>}
                  {!readOnly && onDisconnect && (
                    <button type="button" className="quiet" onClick={() => onDisconnect(joint)}>
                      {t("Disconnect", "Trennen")}
                    </button>
                  )}
                </div>
              </li>;
            })}
          </ul>}
        {canConnectHinges && !readOnly && connectableTargets.length > 0 && onConnect && (
          <div className="part-joint-add">
            <label htmlFor="part-connect-target">{t("Connect with element", "Mit Bauteil verbinden")}</label>
            <select id="part-connect-target" value={connectTarget} onChange={event => setConnectTarget(event.target.value)}>
              <option value="">{t("Choose element…", "Bauteil wählen …")}</option>
              {connectableTargets.map(entry => <option key={entry.id} value={entry.id}>{entry.label}</option>)}
            </select>
            <div className="part-joint-controls">
              <select
                aria-label={t("Hinge size", "Scharniergröße")}
                value={connectVariant}
                onChange={event => setConnectVariant(event.target.value)}
              >
                {SCENERY_HINGE_VARIANTS.map(v => <option key={v.key} value={v.key}>{v.label}</option>)}
              </select>
              <input
                type="number"
                aria-label={t("Hinge count", "Anzahl Scharniere")}
                min={0} max={20} step={1}
                value={connectCount}
                style={{ width: '4.2rem' }}
                onChange={event => setConnectCount(Math.max(0, Math.min(20, Math.round(Number(event.target.value) || 0))))}
              />
              <button
                type="button"
                disabled={!connectTarget}
                onClick={() => {
                  if (!connectTarget) return;
                  onConnect(connectTarget, connectVariant, connectCount);
                  setConnectTarget('');
                }}
              >{t("Connect", "Verbinden")}</button>
            </div>
          </div>
        )}
      </details>
    )}
    {resolved.issues.length > 0 && <ul className="warning">{resolved.issues.map(issue => <li key={`${issue.code}-${issue.message}`}>{issue.message}</li>)}</ul>}
  </aside>;
}
