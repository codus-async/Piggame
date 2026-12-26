import {
  createContext,
  useContext,
  useId,
  useRef,
  type ComponentProps,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { XIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useModalLayer } from './modal';

interface DialogContextValue {
  open: boolean;
  onOpenChange?: (open: boolean) => void;
  titleId: string;
  descriptionId: string;
}

const DialogContext = createContext<DialogContextValue | null>(null);

interface DialogProps {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  children?: ReactNode;
}

function Dialog({ open = false, onOpenChange, children }: DialogProps) {
  const baseId = useId();
  return (
    <DialogContext.Provider
      value={{
        open,
        onOpenChange,
        titleId: `${baseId}-title`,
        descriptionId: `${baseId}-description`,
      }}
    >
      {children}
    </DialogContext.Provider>
  );
}

interface DialogContentProps extends ComponentProps<'div'> {
  showCloseButton?: boolean;
}

function DialogContent({
  className,
  children,
  showCloseButton = true,
  ...props
}: DialogContentProps) {
  const context = useContext(DialogContext);
  const panelRef = useRef<HTMLDivElement>(null);
  const open = Boolean(context?.open);
  useModalLayer(open, context?.onOpenChange, panelRef);

  if (!context || !open) return null;

  return createPortal(
    <>
      <div
        className="pig-modal-overlay"
        data-slot="dialog-overlay"
        aria-hidden="true"
        onClick={event => {
          if (event.target === event.currentTarget) context.onOpenChange?.(false);
        }}
      />
      <div
        ref={panelRef}
        data-slot="dialog-content"
        role="dialog"
        aria-modal="true"
        aria-labelledby={context.titleId}
        aria-describedby={context.descriptionId}
        tabIndex={-1}
        className={cn('pig-dialog-surface', className)}
        {...props}
      >
        {children}
        {showCloseButton && (
          <button
            type="button"
            data-slot="dialog-close"
            aria-label="Close"
            className="pig-dialog-close"
            onClick={() => context.onOpenChange?.(false)}
          >
            <XIcon aria-hidden="true" />
          </button>
        )}
      </div>
    </>,
    document.body,
  );
}

function DialogHeader({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="dialog-header"
      className={cn('flex flex-col gap-1.5 text-center sm:text-left', className)}
      {...props}
    />
  );
}

function DialogFooter({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn('flex flex-col-reverse gap-2 sm:flex-row sm:justify-end', className)}
      {...props}
    />
  );
}

function DialogTitle({ className, ...props }: ComponentProps<'h2'>) {
  const context = useContext(DialogContext);
  return (
    <h2
      data-slot="dialog-title"
      id={context?.titleId}
      className={cn('text-lg leading-none font-semibold tracking-tight', className)}
      {...props}
    />
  );
}

function DialogDescription({ className, ...props }: ComponentProps<'p'>) {
  const context = useContext(DialogContext);
  return (
    <p
      data-slot="dialog-description"
      id={context?.descriptionId}
      className={cn('text-muted-foreground text-sm leading-relaxed', className)}
      {...props}
    />
  );
}

export {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
};
