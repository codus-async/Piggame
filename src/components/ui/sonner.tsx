import type * as React from 'react';
import { Toaster as Sonner, type ToasterProps } from 'sonner';

type Props = ToasterProps & { theme?: 'light' | 'dark' };

function Toaster({ theme = 'light', ...props }: Props) {
  return (
    <Sonner
      theme={theme}
      className="toaster group"
      style={
        {
          '--normal-bg': 'var(--popover)',
          '--normal-text': 'var(--popover-foreground)',
          '--normal-border': 'var(--border)',
        } as React.CSSProperties
      }
      toastOptions={{
        classNames: {
          toast: 'font-sans',
        },
      }}
      {...props}
    />
  );
}

export { Toaster };
