import { Command } from 'cmdk';
import { Search } from 'lucide-react';
import type { ReactNode } from 'react';
import { Dialog, DialogContent, DialogTitle, GlassClose } from './dialog';

export function CommandDialog({
  open,
  onOpenChange,
  onCloseAutoFocus,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCloseAutoFocus: () => void;
  children: ReactNode;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="scene-search"
        aria-describedby={undefined}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          onCloseAutoFocus();
        }}
      >
        <DialogTitle className="sr-only">Find a scene</DialogTitle>
        <Command label="Find a scene">
          <div className="search-input">
            <Search size={17} aria-hidden="true" />
            <Command.Input placeholder="Search scene titles…" />
            <GlassClose aria-label="Close scene search" />
          </div>
          <Command.List className="search-results">
            <Command.Empty>No scenes match that title.</Command.Empty>
            {children}
          </Command.List>
        </Command>
      </DialogContent>
    </Dialog>
  );
}

export const CommandItem = Command.Item;
