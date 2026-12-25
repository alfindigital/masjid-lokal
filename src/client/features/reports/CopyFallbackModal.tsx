import { t } from '../../ui/i18n';
import { useEffect, useRef } from 'react';
import { Modal } from '../../ui/Modal';

interface CopyFallbackModalProps {
  title: string;
  description: string;
  value: string;
  fieldLabel: string;
  multiline?: boolean;
  onClose: () => void;
}

export function CopyFallbackModal({
  title,
  description,
  value,
  fieldLabel,
  multiline = false,
  onClose,
}: CopyFallbackModalProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (multiline) {
      textareaRef.current?.select();
    } else {
      inputRef.current?.select();
    }
  }, [multiline, value]);

  function selectAll() {
    if (multiline) {
      textareaRef.current?.select();
    } else {
      inputRef.current?.select();
    }
  }

  return (
    <Modal title={title} onClose={onClose}>
      <div className="form">
        <p className="muted">{description}</p>
        {multiline ? (
          <textarea
            ref={textareaRef}
            readOnly
            rows={10}
            value={value}
            aria-label={fieldLabel}
          />
        ) : (
          <input
            ref={inputRef}
            type="text"
            readOnly
            value={value}
            aria-label={fieldLabel}
          />
        )}
        <div className="actions">
          <button type="button" className="button-primary" onClick={selectAll}>
            {multiline ? t("Pilih semua teks", "Select all text") : t("Pilih tautan", "Select link")}
          </button>
          <button type="button" className="button-secondary" onClick={onClose}> {t("Tutup", "Close")} </button>
        </div>
      </div>
    </Modal>
  );
}
