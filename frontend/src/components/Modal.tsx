import { useEffect, useRef, type ReactNode } from "react";

export function Modal({ open, onClose, children, className = "" }: {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  className?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog ref={ref} className={className} onCancel={(event) => { event.preventDefault(); onClose(); }} onClose={onClose}>
      {children}
    </dialog>
  );
}

export function DialogHeading({ title, description, onClose }: {
  title: string;
  description?: string;
  onClose: () => void;
}) {
  return (
    <div className="dialog-heading">
      <div><h2>{title}</h2>{description && <p>{description}</p>}</div>
      <button className="icon-button" aria-label="Close" title="Close" type="button" onClick={onClose}>×</button>
    </div>
  );
}
