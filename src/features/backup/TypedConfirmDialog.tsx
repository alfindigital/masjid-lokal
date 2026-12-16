import { useId, useState, type ReactNode } from 'react';
import { TextField } from '../../ui/fields';
import { Modal } from '../../ui/Modal';
import { confirmsSourceName } from './restore';

// Destructive confirmation by typed book name (DESIGN_SPEC §3 "Dialog
// destructive", FLOW-04/FLOW-09): the impact is stated, "Batal" has the
// default focus, and the confirm button stays disabled until the exact name
// is typed. While busy the dialog cannot be dismissed, so a pending restore
// is never shown as cancelled.

interface TypedConfirmDialogProps {
  title: string;
  children: ReactNode;
  /** The book name the operator must type. */
  expectedName: string;
  confirmLabel: string;
  busyLabel: string;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function TypedConfirmDialog(props: TypedConfirmDialogProps) {
  const { title, children, expectedName, confirmLabel, busyLabel, busy, onConfirm, onCancel } = props;
  const prefix = useId();
  const cancelId = `${prefix}-cancel`;
  const [typed, setTyped] = useState('');
  const matches = confirmsSourceName(typed, expectedName);
  const cancel = () => {
    if (!busy) onCancel();
  };
  return (
    <Modal title={title} onClose={cancel} initialFocusId={cancelId}>
      <div className="modal-body">{children}</div>
      <TextField id={`${prefix}-name`} label="Ketik nama buku untuk konfirmasi" value={typed} onChange={setTyped}
        hint={`Ketik persis: ${expectedName}`} />
      <div className="actions">
        <button id={cancelId} type="button" className="button-secondary" disabled={busy} onClick={cancel}>Batal</button>
        <button type="button" className="button-danger" disabled={!matches || busy} onClick={onConfirm}>{busy ? busyLabel : confirmLabel}</button>
      </div>
    </Modal>
  );
}
