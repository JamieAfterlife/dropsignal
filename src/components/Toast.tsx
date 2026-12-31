import { X } from 'lucide-react';

export interface ToastMessage {
  id: number;
  text: string;
  undo?: () => void;
}

interface ToastProps {
  toast: ToastMessage | null;
  onDismiss: () => void;
}

export function Toast({ toast, onDismiss }: ToastProps) {
  if (!toast) return null;
  return (
    <div className="fixed bottom-24 md:bottom-6 left-1/2 -translate-x-1/2 z-[60] w-[calc(100%-2rem)] max-w-md">
      <div className="flex items-center justify-between gap-3 rounded-2xl border border-[var(--border-strong)] bg-[var(--surface-raised)]/95 backdrop-blur-xl px-4 py-3 shadow-2xl">
        <span className="text-sm font-medium text-[var(--text)]">{toast.text}</span>
        <div className="flex items-center gap-2 shrink-0">
          {toast.undo && (
            <button
              type="button"
              onClick={() => {
                toast.undo?.();
                onDismiss();
              }}
              className="text-xs font-bold text-[var(--brand)] hover:underline px-2 py-1 cursor-pointer"
            >
              Undo
            </button>
          )}
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Dismiss"
            className="text-[var(--text-muted)] hover:text-[var(--text)] p-1 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
