import { useEffect, useId, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

interface BottomSheetProps {
  open?: boolean;
  onClose: () => void;
  title?: string;
  titleSlot?: ReactNode;
  closeLabel?: string;
  halfTransparent?: boolean;
  children: ReactNode;
}

export function BottomSheet({
  open = true,
  onClose,
  title,
  titleSlot,
  closeLabel = '关闭',
  halfTransparent = false,
  children,
}: BottomSheetProps) {
  const headingId = useId();
  const panelRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;

    const previouslyFocused = document.activeElement as HTMLElement | null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    // Move focus into the dialog on mount
    const panel = panelRef.current;
    if (panel) {
      const focusable = panel.querySelector<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
      );
      if (focusable) focusable.focus();
      else panel.focus();
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCloseRef.current();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = prevOverflow;
      if (previouslyFocused && typeof previouslyFocused.focus === 'function') {
        previouslyFocused.focus();
      }
    };
  }, [open]);

  if (!open) return null;

  const sheetNode = (
    <div
      className="sheet-backdrop"
      role="presentation"
      onClick={onClose}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title || titleSlot ? headingId : undefined}
        tabIndex={-1}
        className={`sheet-panel stack ${halfTransparent ? 'half-transparent' : ''}`}
        style={{ gap: 12 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sheet-handle" aria-hidden="true" />
        <div className="row-between" style={{ alignItems: 'center', flexWrap: 'nowrap', gap: 8 }}>
          <div id={headingId} style={{ minWidth: 0, flex: 1 }}>
            {titleSlot ?? <strong style={{ fontSize: 16 }}>{title}</strong>}
          </div>
          <button type="button" className="btn btn-sm" style={{ flexShrink: 0 }} onClick={onClose}>
            {closeLabel}
          </button>
        </div>
        {children}
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(sheetNode, document.body) : sheetNode;
}
