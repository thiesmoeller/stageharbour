import { useTouchControls } from '../../editor/useNarrowEditor.js';
import { forwardRef, useImperativeHandle, useRef, useState } from 'react';
import type { ValueReadout } from './ModelCanvas.js';
import { useLocale } from '../../i18n.js';
import { parseValueBox, type ModelMessage } from './tools.js';

export type ValueBoxHandle = { type: (text: string) => void };

/**
 * „Maße“: what the running tool measures, and where typed values go. Typing digits anywhere over
 * the canvas lands here; Enter applies them to the running or the last operation.
 */
export const ValueBox = forwardRef<ValueBoxHandle, {
  readout: ValueReadout | undefined;
  status: ModelMessage | undefined;
  onApply: (values: number[]) => string | undefined;
  disabled: boolean;
}>(function ValueBox({ readout, status, onApply, disabled }, ref) {
  const { t } = useLocale();
  const touch = useTouchControls();
  const [text, setText] = useState('');
  const [error, setError] = useState<ModelMessage>();
  const input = useRef<HTMLInputElement>(null);
  useImperativeHandle(ref, () => ({
    type(next: string) {
      setText(current => current + next);
      setError(undefined);
      input.current?.focus();
    },
  }), []);
  function submit() {
    const values = parseValueBox(text);
    if (!values) { setError(['Enter numbers separated by semicolons.', 'Zahlen eingeben, mehrere mit „;“ getrennt.']); return; }
    const problem = onApply(values);
    if (problem) { setError(problem); return; }
    setText(''); setError(undefined);
    input.current?.blur();
  }
  const message = error ?? status;
  const description = typeof message === 'string' || !message ? message : t(...message);
  return <div className="model-value-box" data-testid="designer-value-bar">
    <label>
      <span className="model-value-label">{readout?.label ?? t("Dimensions", "Maße")}</span>
      <input ref={input} value={text} disabled={disabled} placeholder={readout?.value ?? ''} data-testid="designer-value-box"
        aria-invalid={!!error} aria-label={`${t("Dimensions", "Maße")}: ${readout?.label ?? t("Value", "Wert")}`} inputMode="decimal"
        onChange={event => { setText(event.target.value); setError(undefined); }}
        onKeyDown={event => {
          if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); submit(); }
          if (event.key === 'Escape') { setText(''); setError(undefined); input.current?.blur(); }
        }} />
    </label>
    {touch && !disabled && text && <button type="button" className="quiet" onClick={submit}>{t('Apply', 'Übernehmen')}</button>}
    <p className={error ? 'model-status error-text' : 'model-status'} role="status" title={description} data-testid="designer-model-status">{description ?? ''}</p>
  </div>;
});
