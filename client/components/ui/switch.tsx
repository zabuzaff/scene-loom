import type { ComponentProps } from 'react';
import { Switch as Primitive } from 'radix-ui';

export function Switch({
  children,
  ...props
}: ComponentProps<typeof Primitive.Root>) {
  return (
    <Primitive.Root {...props} className="project-setting">
      {children}
      <span className="switch-track" aria-hidden="true">
        <Primitive.Thumb className="switch-thumb" />
      </span>
    </Primitive.Root>
  );
}
