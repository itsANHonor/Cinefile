import React, { useCallback } from 'react';
import { createPortal } from 'react-dom';
import { useModalBehavior } from './useModalBehavior';

interface ModalShellProps {
  isOpen: boolean;
  onClose: () => void;
  ariaLabelledBy: string;
  panelClassName?: string;
  onKeyDown?: (event: React.KeyboardEvent<HTMLDivElement>) => void;
  children: React.ReactNode;
}

export const ModalShell: React.FC<ModalShellProps> = ({
  isOpen,
  onClose,
  ariaLabelledBy,
  panelClassName = '',
  onKeyDown,
  children,
}) => {
  const { panelRef, handleKeyDown } = useModalBehavior({
    isOpen,
    onClose,
    onKeyDown,
    closeOnDocumentEscape: true,
  });

  const handleBackdropClick = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      if (event.target === event.currentTarget) {
        onClose();
      }
    },
    [onClose]
  );

  if (!isOpen) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-3 sm:p-6 backdrop-blur-md"
      onClick={handleBackdropClick}
      role="presentation"
      aria-hidden="false"
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={ariaLabelledBy}
        tabIndex={-1}
        onKeyDown={handleKeyDown}
        className={panelClassName}
      >
        {children}
      </div>
    </div>,
    document.body
  );
};
