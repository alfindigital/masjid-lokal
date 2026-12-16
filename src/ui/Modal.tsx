import { useEffect, useId, useRef, type ReactNode } from 'react';

// Modal dialog on the native <dialog> element (DESIGN_SPEC §5): showModal()
// makes the page behind inert (focus stays inside), Esc closes through the
// cancel event, and focus returns to the element that opened it.

interface ModalProps {
  title: string;
  onClose: () => void;
  children: ReactNode;
  /** Element id to focus when the dialog opens; defaults to the first focusable element. */
  initialFocusId?: string;
}

export function Modal({ title, onClose, children, initialFocusId }: ModalProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const closeRef = useRef(onClose);

  useEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const dialog = ref.current;
    if (dialog === null) return undefined;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!dialog.open) dialog.showModal();
    if (initialFocusId !== undefined) document.getElementById(initialFocusId)?.focus();
    const cancel = (event: Event) => {
      event.preventDefault();
      closeRef.current();
    };
    dialog.addEventListener('cancel', cancel);
    return () => {
      dialog.removeEventListener('cancel', cancel);
      if (dialog.open) dialog.close();
      if (opener?.isConnected === true) opener.focus();
    };
  }, [initialFocusId]);

  return (
    <dialog ref={ref} className="modal" aria-labelledby={titleId}>
      <h2 id={titleId}>{title}</h2>
      {children}
    </dialog>
  );
}
