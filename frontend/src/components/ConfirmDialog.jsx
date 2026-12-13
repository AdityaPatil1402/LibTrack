import { useEffect, useId, useRef } from 'react';
import { Banner } from './ui.jsx';

const FOCUSABLE = 'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

/**
 * A modal that asks the member to confirm an action. While the action is running (`busy`) it cannot be
 * dismissed, so a request is never abandoned half-way on screen. Escape and a click outside cancel it.
 * Keyboard focus starts on Cancel, stays inside the dialog, and returns to the button that opened it.
 */
export default function ConfirmDialog({ title, children, confirmLabel, onConfirm, onCancel, busy = false, error = '', cancelLabel = 'Cancel' }) {
  const titleId = useId();
  const dialogRef = useRef(null);
  const cancelRef = useRef(null);
  const busyRef = useRef(busy);
  const onCancelRef = useRef(onCancel);
  busyRef.current = busy;
  onCancelRef.current = onCancel;

  useEffect(() => {
    const previouslyFocused = document.activeElement;
    cancelRef.current?.focus();
    const onKey = (event) => {
      if (event.key === 'Escape' && !busyRef.current) {
        onCancelRef.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const items = [...(dialogRef.current?.querySelectorAll(FOCUSABLE) ?? [])];
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
      previouslyFocused?.focus?.();
    };
  }, []);

  return (
    <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && !busy && onCancel()}>
      <div className="modal dialog" role="dialog" aria-modal="true" aria-labelledby={titleId} ref={dialogRef}>
        <h2 id={titleId}>{title}</h2>
        {children}
        {error && <Banner>{error}</Banner>}
        <div className="dialog-actions">
          <button type="button" className="btn btn-ghost btn-auto" onClick={onCancel} disabled={busy} ref={cancelRef}>
            {cancelLabel}
          </button>
          <button type="button" className="btn btn-primary btn-auto" onClick={onConfirm} disabled={busy}>
            {busy && <span className="spinner" aria-hidden="true" />}
            {busy ? 'Working…' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
