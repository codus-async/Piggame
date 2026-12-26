import {
  cloneElement,
  createContext,
  isValidElement,
  useCallback,
  useContext,
  useId,
  useRef,
  useState,
  type ComponentProps,
  type MouseEvent,
  type ReactElement,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { cn } from '@/lib/utils';
import { useModalLayer } from './modal';
import { buttonVariants } from './button';

interface AlertDialogContextValue {
  open: boolean;
  setOpen: (open: boolean) => void;
  titleId: string;
  descriptionId: string;
}

const AlertDialogContext = createContext<AlertDialogContextValue | null>(null);

interface AlertDialogProps {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  children?: ReactNode;
}

function AlertDialog({ open: controlledOpen, onOpenChange, children }: AlertDialogProps) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const onOpenChangeRef = useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;
  const open = controlledOpen ?? uncontrolledOpen;

  const setOpen = useCallback(
    (next: boolean): void => {
      if (controlledOpen === undefined) setUncontrolledOpen(next);
      onOpenChangeRef.current?.(next);
    },
    [controlledOpen],
  );
  const baseId = useId();

  return (
    <AlertDialogContext.Provider
      value={{
        open,
        setOpen,
        titleId: `${baseId}-title`,
        descriptionId: `${baseId}-description`,
      }}
    >
      {children}
    </AlertDialogContext.Provider>
  );
}

function AlertDialogTrigger({
  asChild = false,
  children,
  onClick,
  ...props
}: ComponentProps<'button'> & { asChild?: boolean }) {
  const context = useContext(AlertDialogContext);

  if (asChild && isValidElement(children)) {
    const child = children as ReactElement<{
      onClick?: (event: MouseEvent<HTMLButtonElement>) => void;
    }>;
    return cloneElement(child, {
      onClick: (event: MouseEvent<HTMLButtonElement>) => {
        child.props.onClick?.(event);
        if (!event.defaultPrevented) context?.setOpen(true);
      },
    });
  }

  return (
    <button
      type="button"
      {...props}
      onClick={event => {
        onClick?.(event);
        if (!event.defaultPrevented) context?.setOpen(true);
      }}
    >
      {children}
    </button>
  );
}

function AlertDialogContent({ className, children, ...props }: ComponentProps<'div'>) {
  const context = useContext(AlertDialogContext);
  const panelRef = useRef<HTMLDivElement>(null);
  const open = Boolean(context?.open);
  useModalLayer(open, context?.setOpen, panelRef);

  if (!context || !open) return null;

  return createPortal(
    <>
      <div
        className="pig-modal-overlay"
        data-slot="alert-dialog-overlay"
        aria-hidden="true"
        onClick={event => {
          if (event.target === event.currentTarget) context.setOpen(false);
        }}
      />
      <div
        ref={panelRef}
        data-slot="alert-dialog-content"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={context.titleId}
        aria-describedby={context.descriptionId}
        tabIndex={-1}
        className={cn('pig-dialog-surface pig-alert-dialog', className)}
        {...props}
      >
        {children}
      </div>
    </>,
    document.body,
  );
}

function AlertDialogHeader({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="alert-dialog-header"
      className={cn('flex flex-col gap-2 text-center sm:text-left', className)}
      {...props}
    />
  );
}

function AlertDialogFooter({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="alert-dialog-footer"
      className={cn('flex flex-col-reverse gap-2 sm:flex-row sm:justify-end', className)}
      {...props}
    />
  );
}

function AlertDialogTitle({ className, ...props }: ComponentProps<'h2'>) {
  const context = useContext(AlertDialogContext);
  return (
    <h2
      data-slot="alert-dialog-title"
      id={context?.titleId}
      className={cn('text-lg font-semibold tracking-tight', className)}
      {...props}
    />
  );
}

function AlertDialogDescription({ className, ...props }: ComponentProps<'p'>) {
  const context = useContext(AlertDialogContext);
  return (
    <p
      data-slot="alert-dialog-description"
      id={context?.descriptionId}
      className={cn('text-muted-foreground text-sm leading-relaxed', className)}
      {...props}
    />
  );
}

function AlertDialogAction({ className, onClick, ...props }: ComponentProps<'button'>) {
  const context = useContext(AlertDialogContext);
  return (
    <button
      type="button"
      className={cn(buttonVariants({ size: 'sm' }), className)}
      {...props}
      onClick={event => {
        onClick?.(event);
        if (!event.defaultPrevented) context?.setOpen(false);
      }}
    />
  );
}

function AlertDialogCancel({ className, onClick, ...props }: ComponentProps<'button'>) {
  const context = useContext(AlertDialogContext);
  return (
    <button
      type="button"
      className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), className)}
      {...props}
      onClick={event => {
        onClick?.(event);
        if (!event.defaultPrevented) context?.setOpen(false);
      }}
    />
  );
}

export {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
};
