import type { ReactNode } from 'react';

// Native form controls with permanent labels, per-field errors linked through
// aria-describedby/aria-invalid, and an error summary whose items move focus
// to the field (DESIGN_SPEC §3 "Input", §5). Text is always rendered as text.

interface Described { id: string; error?: string | undefined; hint?: string | undefined }

function describedBy({ id, error, hint }: Described): string | undefined {
  const ids = [hint === undefined ? null : `${id}-hint`, error === undefined ? null : `${id}-error`].filter((value) => value !== null);
  return ids.length === 0 ? undefined : ids.join(' ');
}

function FieldMessages({ id, error, hint }: Described) {
  return (
    <>
      {hint === undefined ? null : <p id={`${id}-hint`} className="field-hint">{hint}</p>}
      {error === undefined ? null : <p id={`${id}-error`} className="field-error">{error}</p>}
    </>
  );
}

interface TextFieldProps extends Described {
  label: string; value: string; onChange: (value: string) => void;
  type?: 'text' | 'date'; inputMode?: 'numeric' | 'text'; required?: boolean; multiline?: boolean;
}

export function TextField(props: TextFieldProps) {
  const { id, label, value, onChange, type = 'text', inputMode, required = false, multiline = false, error, hint } = props;
  const common = {
    id, value, autoComplete: 'off', 'aria-invalid': error === undefined ? undefined : true,
    'aria-required': required ? true : undefined, 'aria-describedby': describedBy(props),
  } as const;
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {multiline
        ? <textarea {...common} rows={3} onChange={(event) => { onChange(event.currentTarget.value); }} />
        : <input {...common} type={type} inputMode={inputMode} onChange={(event) => { onChange(event.currentTarget.value); }} />}
      <FieldMessages id={id} error={error} hint={hint} />
    </div>
  );
}

export interface Option { value: string; label: string }

interface SelectFieldProps extends Described {
  label: string; value: string; options: readonly Option[]; onChange: (value: string) => void;
}

export function SelectField(props: SelectFieldProps) {
  const { id, label, value, options, onChange, error, hint } = props;
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <select
        id={id}
        value={value}
        aria-invalid={error === undefined ? undefined : true}
        aria-describedby={describedBy(props)}
        onChange={(event) => { onChange(event.currentTarget.value); }}
      >
        {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
      <FieldMessages id={id} error={error} hint={hint} />
    </div>
  );
}

interface CheckboxFieldProps { id: string; label: string; checked: boolean; onChange: (checked: boolean) => void; hint?: string }

export function CheckboxField({ id, label, checked, onChange, hint }: CheckboxFieldProps) {
  return (
    <div className="field field-check">
      <input id={id} type="checkbox" checked={checked} aria-describedby={hint === undefined ? undefined : `${id}-hint`} onChange={(event) => { onChange(event.currentTarget.checked); }} />
      <label htmlFor={id}>{label}</label>
      {hint === undefined ? null : <p id={`${id}-hint`} className="field-hint">{hint}</p>}
    </div>
  );
}

export interface SummaryItem { fieldId: string | null; text: string }

interface FormAlertProps { message: string | null; items: readonly SummaryItem[]; children?: ReactNode }

/**
 * The one alert of a form: a save failure message and/or the field problems,
 * each linked to its field. Renders nothing when there is nothing to report.
 */
export function FormAlert({ message, items, children }: FormAlertProps) {
  if (message === null && items.length === 0) return null;
  return (
    <div role="alert" className="form-alert">
      {message === null ? <p className="form-alert-title">Periksa isian berikut:</p> : <p className="form-alert-title">{message}</p>}
      {items.length === 0 ? null : (
        <ul>
          {items.map((item) => (
            <li key={`${item.fieldId ?? 'general'}-${item.text}`}>
              {item.fieldId === null ? item.text : (
                <button type="button" className="link-button" onClick={() => document.getElementById(item.fieldId ?? '')?.focus()}>
                  {item.text}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {children}
    </div>
  );
}
