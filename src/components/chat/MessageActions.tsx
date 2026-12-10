import { useEffect, useRef } from 'react';
import { Copy } from 'lucide-react';

import { cn } from '@/lib/utils';

interface MessageActionsProps {
  /** Which side of the bubble the menu lines up with: the contact's own messages sit on the right. */
  align: 'start' | 'end';
  onCopy: () => void;
  /** `returnFocus` is true for Escape, false for a tap elsewhere, which already moved focus on. */
  onClose: (returnFocus: boolean) => void;
}

/**
 * What a long press on a message offers. Copying happens on this tap rather than on the long press
 * itself: Safari and Firefox only let a page write to the clipboard from a tap, and a timer that
 * fires while a finger is still down is not one. Closes on Escape or a tap anywhere else.
 */
export const MessageActions = ({ align, onCopy, onClose }: MessageActionsProps) => {
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    ref.current?.querySelector('button')?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose(true);
    };
    const onPressElsewhere = (event: Event) => {
      if (!ref.current?.contains(event.target as Node)) onClose(false);
    };
    // Mouse and touch rather than pointer events, which some browsers leave out (Firefox's
    // touch emulation among them); closing twice on a device that sends both is harmless.
    const presses = ['mousedown', 'touchstart'];

    document.addEventListener('keydown', onKeyDown);
    presses.forEach((press) => document.addEventListener(press, onPressElsewhere, true));
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      presses.forEach((press) => document.removeEventListener(press, onPressElsewhere, true));
    };
  }, [onClose]);

  return (
    <div
      ref={ref}
      role="menu"
      aria-label="Message actions"
      data-testid="messageActions"
      className={cn(
        'absolute top-full z-10 mt-1 rounded-lg bg-popover p-1 text-popover-foreground shadow-md ring-1 ring-foreground/10',
        align === 'end' ? 'right-0' : 'left-0'
      )}
    >
      <button
        type="button"
        role="menuitem"
        data-testid="copyMessage"
        onClick={onCopy}
        className="flex items-center gap-2 rounded-md px-3 py-2 text-sm hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
      >
        <Copy className="size-4" aria-hidden="true" />
        Copy
      </button>
    </div>
  );
};

export default MessageActions;
