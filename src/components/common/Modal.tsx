import { useEffect, type ReactNode } from "react";
import { X } from "lucide-react";

/**
 * A centred dialog, with ModalHeader at its top and a footer styled with
 * modalFooter (dialogStyles.ts). Escape and a click outside call onDismiss,
 * if given; leave it out for a dialog that must be answered.
 */
export function Modal({
  labelledBy,
  onDismiss,
  children,
}: {
  labelledBy: string;
  onDismiss?: () => void;
  children: ReactNode;
}) {
  useEffect(() => {
    if (!onDismiss) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onDismiss();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onDismiss]);

  return (
    <div
      className="fixed inset-0 z-[1070] flex items-start justify-center overflow-y-auto bg-[#0F2942]/40 p-4 sm:items-center"
      onMouseDown={(event) => {
        if (onDismiss && event.target === event.currentTarget) onDismiss();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        className="my-8 w-full max-w-lg rounded-2xl border border-line bg-white shadow-xl"
      >
        {children}
      </div>
    </div>
  );
}

/** The dialog's title, with a close button when onClose is given. */
export function ModalHeader({
  titleId,
  title,
  onClose,
}: {
  titleId: string;
  title: string;
  onClose?: () => void;
}) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-line px-5 py-4">
      <h2 id={titleId} className="text-base font-semibold text-ink">
        {title}
      </h2>
      {onClose && (
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="-m-1.5 rounded-lg p-1.5 text-muted transition-colors hover:bg-sidebar hover:text-ink"
        >
          <X className="h-5 w-5" />
        </button>
      )}
    </div>
  );
}
