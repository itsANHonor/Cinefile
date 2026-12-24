import { useCallback, useEffect, useRef } from 'react';
import { lockBodyScroll } from './scrollLock';

export const focusableSelector = [
  'button:not([disabled])',
  '[href]',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

interface UseModalBehaviorOptions {
  isOpen: boolean;
  onClose: () => void;
  onKeyDown?: (event: React.KeyboardEvent<HTMLDivElement>) => void;
  closeOnDocumentEscape?: boolean;
}

export function useModalBehavior({
  isOpen,
  onClose,
  onKeyDown,
  closeOnDocumentEscape = false,
}: UseModalBehaviorOptions) {
  const panelRef = useRef<HTMLDivElement>(null);
  const previouslyFocused = useRef<Element | null>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!isOpen) return;
    previouslyFocused.current = document.activeElement;
    const timer = requestAnimationFrame(() => {
      const panel = panelRef.current;
      if (!panel) return;
      const focusable = panel.querySelectorAll<HTMLElement>(focusableSelector);
      (focusable[0] ?? panel).focus();
    });
    const handleDocumentKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onCloseRef.current();
      }
    };
    if (closeOnDocumentEscape) {
      document.addEventListener('keydown', handleDocumentKeyDown);
    }
    const restore = lockBodyScroll(true);
    return () => {
      cancelAnimationFrame(timer);
      if (closeOnDocumentEscape) {
        document.removeEventListener('keydown', handleDocumentKeyDown);
      }
      restore();
      if (previouslyFocused.current instanceof HTMLElement) {
        previouslyFocused.current.focus();
      }
    };
  }, [isOpen, closeOnDocumentEscape]);

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
        return;
      }
      if (event.key === 'Tab') {
        const panel = panelRef.current;
        if (!panel) return;
        const nodes = Array.from(panel.querySelectorAll<HTMLElement>(focusableSelector));
        if (nodes.length === 0) return;
        const first = nodes[0];
        const last = nodes[nodes.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
        return;
      }
      onKeyDown?.(event);
    },
    [onClose, onKeyDown]
  );

  return { panelRef, handleKeyDown };
}
