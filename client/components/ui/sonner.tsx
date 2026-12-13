import { Check, CircleAlert } from 'lucide-react';
import { Toaster as Sonner, toast } from 'sonner';

export function Toaster() {
  return (
    <Sonner
      position="bottom-center"
      theme="dark"
      icons={{ success: <Check size={17} />, info: <CircleAlert size={17} /> }}
      toastOptions={{ classNames: { toast: 'studio-toast floating-glass' } }}
    />
  );
}

export function notify(message: string) {
  const paste = message.indexOf(' Paste ');
  if (paste !== -1) {
    toast.success(message.slice(0, paste), {
      description: message.slice(paste + 1),
    });
  } else {
    toast.info(message);
  }
}
