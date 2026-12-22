import * as React from "react";
import { X } from "lucide-react";
import { cn } from "../../lib/utils";

type SheetProps = {
  id?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onRequestClose?: () => void;
  kicker?: string;
  title: string;
  children: React.ReactNode;
  className?: string;
  backdropClassName?: string;
};

export function Sheet({ id, open, onOpenChange, onRequestClose, kicker, title, children, className, backdropClassName }: SheetProps) {
  const ref = React.useRef<HTMLDialogElement>(null);

  React.useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    else if (!open && dialog.open) dialog.close();
  }, [open]);

  const requestClose = () => {
    if (onRequestClose) onRequestClose();
    else onOpenChange(false);
  };

  return (
    <dialog
      id={id}
      ref={ref}
      aria-labelledby="react-sheet-title"
      onCancel={(e) => {
        if (onRequestClose) {
          e.preventDefault();
          onRequestClose();
        }
      }}
      onClose={() => onOpenChange(false)}
      onClick={(e) => {
        if (e.target === ref.current) requestClose();
      }}
      className={cn(
        "sheet m-0 ml-auto h-full max-h-none w-full max-w-xl border-0 bg-surface p-0 text-ink shadow-2xl",
        backdropClassName ?? "backdrop:bg-black/40",
        className
      )}
    >
      {open ? (
        <div className="flex h-full flex-col">
          <header className="flex items-start justify-between gap-4 border-b border-border px-6 py-4">
            <div className="min-w-0">
              {kicker ? <p className="text-xs font-medium text-faint">{kicker}</p> : null}
              <h2 id="react-sheet-title" className="mt-0.5 font-serif text-xl font-medium tracking-tight text-ink">
                {title}
              </h2>
            </div>
            <button
              type="button"
              onClick={requestClose}
              aria-label="Close"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted hover:bg-hover hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold"
            >
              <X className="h-4 w-4" />
            </button>
          </header>
          <div className="flex-1 overflow-y-auto px-6 py-5">{children}</div>
        </div>
      ) : null}
    </dialog>
  );
}
