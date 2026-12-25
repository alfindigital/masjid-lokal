import { t } from './i18n';
import type { ReactNode } from 'react';

interface Described {
  id: string;
  error?: string | undefined;
  hint?: string | undefined;
}

function describedBy({ id, error, hint }: Described): string | undefined {
  const ids = [
    hint === undefined ? null : `${id}-hint`,
    error === undefined ? null : `${id}-error`,
  ].filter((value) => value !== null);
  return ids.length === 0 ? undefined : ids.join(' ');
}

function FieldMessages({ id, error, hint }: Described) {
  return (
    <>
      {hint === undefined ? null : (
        <p id={`${id}-hint`} className="field-hint">
          {hint}
        </p>
      )}
      {error === undefined ? null : (
        <p id={`${id}-error`} className="field-error">
          {error}
        </p>
      )}
    </>
  );
}

interface TextFieldProps extends Described {
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: 'text' | 'email' | 'password' | 'date';
  autoComplete?: string;
  inputMode?: 'decimal' | 'numeric' | 'text' | 'email';
  placeholder?: string;
  required?: boolean;
  multiline?: boolean;
  disabled?: boolean;
}

export function TextField(props: TextFieldProps) {
  const {
    id,
    label,
    value,
    onChange,
    type = 'text',
    autoComplete = 'off',
    inputMode,
    placeholder,
    required = false,
    multiline = false,
    disabled = false,
    error,
    hint,
  } = props;
  const common = {
    id,
    value,
    autoComplete,
    placeholder,
    disabled,
    'aria-invalid': error === undefined ? undefined : true,
    'aria-required': required ? true : undefined,
    'aria-describedby': describedBy({ id, error, hint }),
  } as const;

  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {multiline ? (
        <textarea
          {...common}
          rows={3}
          onChange={(event) => {
            onChange(event.currentTarget.value);
          }}
        />
      ) : (
        <input
          {...common}
          type={type}
          inputMode={inputMode}
          onChange={(event) => {
            onChange(event.currentTarget.value);
          }}
        />
      )}
      <FieldMessages id={id} error={error} hint={hint} />
    </div>
  );
}

export interface SelectOption {
  value: string;
  label: string;
}

interface SelectFieldProps extends Described {
  label: string;
  value: string;
  options: readonly SelectOption[];
  onChange: (value: string) => void;
  disabled?: boolean;
}

export function SelectField(props: SelectFieldProps) {
  const { id, label, value, options, onChange, disabled = false, error, hint } = props;
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <select
        id={id}
        value={value}
        disabled={disabled}
        aria-invalid={error === undefined ? undefined : true}
        aria-describedby={describedBy({ id, error, hint })}
        onChange={(event) => {
          onChange(event.currentTarget.value);
        }}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <FieldMessages id={id} error={error} hint={hint} />
    </div>
  );
}

export interface SummaryItem {
  fieldId: string | null;
  text: string;
}

interface FormAlertProps {
  message: string | null;
  items?: readonly SummaryItem[];
  children?: ReactNode;
}

export function FormAlert({ message, items = [], children }: FormAlertProps) {
  if (message === null && items.length === 0) return null;
  return (
    <div role="alert" className="form-alert">
      <p className="form-alert-title">{message ?? t("Periksa isian berikut:", "Check these fields:")}</p>
      {items.length === 0 ? null : (
        <ul>
          {items.map((item) => (
            <li key={`${item.fieldId ?? 'general'}-${item.text}`}>
              {item.fieldId === null ? (
                item.text
              ) : (
                <button
                  type="button"
                  className="link-button"
                  onClick={() => {
                    document.getElementById(item.fieldId ?? '')?.focus();
                  }}
                >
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
