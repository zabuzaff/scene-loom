import type { ReactNode } from 'react';
import { Dialog as Primitive } from 'radix-ui';

export function Sheet({
  children,
  close,
  trigger,
}: {
  children: ReactNode;
  close: () => void;
  trigger: HTMLElement | null;
}) {
  return (
    <Primitive.Root
      open
      modal={false}
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <Primitive.Portal>
        <Primitive.Content
          className="help-panel floating-glass"
          aria-describedby={undefined}
          onInteractOutside={(event) => event.preventDefault()}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            trigger?.focus();
          }}
        >
          {children}
        </Primitive.Content>
      </Primitive.Portal>
    </Primitive.Root>
  );
}
