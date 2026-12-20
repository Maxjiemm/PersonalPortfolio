import { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, X } from 'lucide-react';

interface ToastProps {
  /** Message to show. An empty string hides the toast. */
  message: string;
  isError?: boolean;
}

/**
 * Floating status notice. Replaces the old inline message lines so feedback
 * never takes layout space away from the canvas.
 */
export function Toast({ message, isError = false }: ToastProps) {
  // Remember which message the person dismissed so a new message shows again.
  const [dismissed, setDismissed] = useState('');

  useEffect(() => {
    if (!message) return undefined;
    const timer = window.setTimeout(() => setDismissed(message), isError ? 12000 : 5000);
    return () => window.clearTimeout(timer);
  }, [message, isError]);

  if (!message || dismissed === message) return null;

  return (
    <div className={`toast${isError ? ' is-error' : ''}`} role="status" aria-live="polite">
      {isError ? <AlertCircle size={16} /> : <CheckCircle2 size={16} />}
      <span>{message}</span>
      <button type="button" className="toast-close" aria-label="Dismiss message" onClick={() => setDismissed(message)}>
        <X size={14} />
      </button>
    </div>
  );
}
