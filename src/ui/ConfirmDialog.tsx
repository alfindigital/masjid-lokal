import { useId, type ReactNode } from 'react';
import { Modal } from './Modal';

// Confirmation dialog (DESIGN_SPEC §3 "Dialog destructive"): states the
// concrete impact; "Batal" has the default focus so Enter never confirms by accident.

interface ConfirmDialogProps {
  title: string;
  children: ReactNode;
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
  destructive?: boolean;
}

export function ConfirmDialog({ title, children, confirmLabel, onConfirm, onCancel, destructive = false }: ConfirmDialogProps) {
  const cancelId = useId();
  return (
    <Modal title={title} onClose={onCancel} initialFocusId={cancelId}>
      <div className="modal-body">{children}</div>
      <div className="actions">
        <button id={cancelId} type="button" className="button-secondary" onClick={onCancel}>Batal</button>
        <button type="button" className={destructive ? 'button-danger' : 'button-primary'} onClick={onConfirm}>{confirmLabel}</button>
      </div>
    </Modal>
  );
}
