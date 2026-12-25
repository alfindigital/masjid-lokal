import { t } from './i18n';
import { useId, type ReactNode } from 'react';
import { Modal } from './Modal';

interface ConfirmDialogProps {
  title: string;
  children: ReactNode;
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
  destructive?: boolean;
}

export function ConfirmDialog({
  title,
  children,
  confirmLabel,
  onConfirm,
  onCancel,
  destructive = false,
}: ConfirmDialogProps) {
  const cancelId = useId();
  return (
    <Modal title={title} onClose={onCancel} initialFocusId={cancelId}>
      <div className="modal-body">{children}</div>
      <div className="actions">
        <button id={cancelId} type="button" className="button-secondary" onClick={onCancel}> {t("Batal", "Cancel")} </button>
        <button
          type="button"
          className={destructive ? 'button-danger' : 'button-primary'}
          onClick={onConfirm}
        >
          {confirmLabel}
        </button>
      </div>
    </Modal>
  );
}
