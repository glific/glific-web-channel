import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Check, CheckCheck, Download, FileText, MapPin } from 'lucide-react';

import { ListMessage } from '@/components/chat/ListMessage';
import { MessageActions } from '@/components/chat/MessageActions';
import { useLongPress } from '@/hooks/useLongPress';
import { copyText } from '@/lib/clipboard';
import { interactiveOptions } from '@/lib/listReplies';
import { cn } from '@/lib/utils';
import { formatShortTime, whatsappToJsx } from '@/lib/whatsapp';
import type {
  WebChannelInteractiveContent,
  WebChannelInteractiveOption,
  WebChannelMessage,
} from '@/services/webChannelSocket';

export interface MessageBubbleProps {
  message: WebChannelMessage;
  // Tapping an option answers with its title, which is exactly what WhatsApp records for an
  // interactive reply — so the conversation reads the same on either channel.
  onSelectOption?: (option: WebChannelInteractiveOption) => void;
  // Answers a location request with the contact's current location.
  onShareLocation?: () => void;
}

const MEDIA_TYPES = ['image', 'audio', 'video', 'document'];

const MediaContent = ({ type, url, caption }: { type: string; url: string; caption?: string }) => (
  <div className="flex flex-col gap-1" data-testid="mediaContent">
    {type === 'image' && <img src={url} alt={caption || 'image'} className="max-h-64 rounded-lg" />}
    {type === 'video' && <video src={url} controls className="max-h-64 rounded-lg" />}
    {type === 'audio' && <audio src={url} controls className="w-64 max-w-full" />}
    {type === 'document' && (
      <a
        href={url}
        target="_blank"
        rel="noreferrer"
        download
        className="flex items-center gap-2 rounded-lg border bg-muted/40 px-3 py-2 hover:bg-muted"
      >
        <FileText className="size-5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate">{caption || 'Document'}</span>
        <Download className="size-4 shrink-0 text-muted-foreground" />
      </a>
    )}
    {caption && type !== 'document' && <span className="whitespace-pre-wrap">{whatsappToJsx(caption)}</span>}
  </div>
);

// The body of a location message is a maps URL, both server-side and for the local bubble.
const LocationContent = ({ url }: { url: string }) => (
  <a
    href={url}
    target="_blank"
    rel="noreferrer"
    className="inline-flex items-center gap-1 underline"
    data-testid="locationContent"
  >
    <MapPin className="size-4" /> Location
  </a>
);

// A location request's text sits in an object; anything that is not a string must never reach
// whatsappToJsx, which would throw and blank the whole chat.
const interactiveText = (content: WebChannelInteractiveContent, body: string): string => {
  const text = content.content?.text ?? (typeof content.body === 'string' ? content.body : content.body?.text);
  return typeof text === 'string' ? text : body;
};

// The bar under a list or a location request, as WhatsApp draws it.
const barButtonClass =
  '-mx-3 -mb-1 mt-2 flex items-center justify-center gap-2 border-t px-3 pt-2 pb-1 font-semibold text-primary hover:bg-primary/5 disabled:cursor-not-allowed disabled:opacity-60';

const InteractiveContent = ({
  content,
  body,
  onSelectOption,
  onShareLocation,
}: {
  content: WebChannelInteractiveContent;
  body: string;
  onSelectOption?: (option: WebChannelInteractiveOption) => void;
  onShareLocation?: () => void;
}) => {
  const options = interactiveOptions(content).filter((option) => !!option.title);
  const text = interactiveText(content, body);

  return (
    <div className="flex flex-col gap-2" data-testid="interactiveContent">
      {content.content?.header && <span className="font-semibold">{whatsappToJsx(content.content.header)}</span>}
      {content.type === 'list' && content.title && <span className="font-semibold">{content.title}</span>}
      {text && <span className="whitespace-pre-wrap">{whatsappToJsx(text)}</span>}
      {content.type === 'location_request_message' ? (
        <button
          type="button"
          data-testid="sendLocationButton"
          disabled={!onShareLocation}
          onClick={() => onShareLocation?.()}
          className={barButtonClass}
        >
          <MapPin className="size-4" />
          Send location
        </button>
      ) : content.type === 'list' ? (
        <ListMessage content={content} onSelectOption={onSelectOption} />
      ) : (
        options.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {options.map((option) => (
              // Bordered in the readable shade rather than filled, so the label stays in the page's
              // own text colour.
              <button
                key={option.title}
                type="button"
                data-testid="interactiveOption"
                disabled={!onSelectOption}
                onClick={() => onSelectOption?.(option)}
                className="rounded-full border-2 border-primary px-4 py-2 text-left text-sm font-semibold hover:bg-primary/10 disabled:cursor-not-allowed disabled:opacity-60"
              >
                <span className="block">{option.title}</span>
                {option.description && (
                  <span className="block text-xs text-muted-foreground">{option.description}</span>
                )}
              </button>
            ))}
          </div>
        )
      )}
    </div>
  );
};

// The contact's choice from a list, shown the way WhatsApp shows one: the title, and under it the
// option's description.
const ChosenOption = ({ title, description }: { title: string; description: string }) => (
  <div className="flex flex-col" data-testid="chosenOption">
    <span>{title}</span>
    <span className="text-[13px] text-muted-foreground">{description}</span>
  </div>
);

// No blue read tick: the widget cannot tell when an organisation has read a message.
const StatusTicks = ({ status }: { status?: WebChannelMessage['status'] }) =>
  status === 'pending' ? (
    <Check className="size-3.5" aria-label="sending" data-testid="statusPending" />
  ) : (
    <CheckCheck className="size-3.5" aria-label="sent" data-testid="statusSent" />
  );

const COPIED_NOTICE_MS = 1500;

// The menu key, or Shift+F10, opens a bubble's actions from the keyboard, as a right-click would.
const opensActions = (event: KeyboardEvent) =>
  event.target === event.currentTarget && (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10'));

// A lean single-conversation bubble in the WhatsApp visual style. Self-contained
// (no staff ChatMessage coupling: no templates/managed-phone logic).
export const MessageBubble = ({ message, onSelectOption, onShareLocation }: MessageBubbleProps) => {
  // "inbound" = the end user's own message -> sent (right); "outbound" = from NGO/flow -> received (left)
  const isSent = message.flow === 'inbound';
  const mediaUrl = message.media?.url;
  const isMedia = !!mediaUrl && !!message.type && MEDIA_TYPES.includes(message.type);
  const isLocation = message.type === 'location' && !!message.body;
  // Only an inbound-to-the-browser interactive message is answerable; the contact's own echoed
  // choice is just text.
  const interactive = !isSent && message.interactive_content?.type ? message.interactive_content : null;
  const chosenDescription = isSent ? message.interactive_content?.description : undefined;

  // The text as it was sent, WhatsApp markup included, the way WhatsApp copies it. An interactive
  // message copies its body, not its buttons; a picture with no caption has nothing to copy.
  const copyable = (interactive ? interactiveText(interactive, message.body) : message.body) ?? '';

  const contentRef = useRef<HTMLDivElement | null>(null);
  const bubbleRef = useRef<HTMLDivElement | null>(null);
  const [actionsOpen, setActionsOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const openActions = useCallback(() => {
    if (copyable) setActionsOpen(true);
  }, [copyable]);
  const closeActions = useCallback((returnFocus: boolean) => {
    setActionsOpen(false);
    if (returnFocus) bubbleRef.current?.focus({ preventScroll: true });
  }, []);
  const longPress = useLongPress(openActions);

  const handleCopy = async () => {
    closeActions(true);
    const copied = await copyText(copyable, contentRef.current);
    setNotice(copied ? 'Copied' : 'Selected: use Copy from your browser');
  };

  useEffect(() => {
    if (!notice) return undefined;
    const timer = setTimeout(() => setNotice(null), COPIED_NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  return (
    <div
      className={cn('flex w-full', isSent ? 'justify-end' : 'justify-start')}
      data-testid="webChannelMessage"
    >
      <div
        ref={bubbleRef}
        // Focusable only when there is something to copy, so the keyboard reaches its actions.
        tabIndex={copyable ? 0 : undefined}
        onKeyDown={(event) => {
          if (!opensActions(event)) return;
          event.preventDefault();
          openActions();
        }}
        {...(copyable ? longPress : {})}
        className={cn(
          // WhatsApp's shape: a small radius, square at the top on the speaker's side.
          'relative max-w-[75%] rounded-lg px-3 py-2 text-[15px] leading-snug shadow-sm',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          // On a phone a long press is the copy gesture, so it must not also start a text selection
          // or Safari's callout; a mouse still selects as usual.
          copyable && 'pointer-coarse:select-none [-webkit-touch-callout:none]',
          isSent
            ? 'rounded-tr-none bg-muted text-foreground ring-1 ring-foreground/10'
            : 'rounded-tl-none bg-card text-card-foreground ring-1 ring-foreground/10',
          actionsOpen && 'ring-2 ring-primary',
          // Never narrower than its button reads as a bar, but no wider than its text needs.
          (interactive?.type === 'list' || interactive?.type === 'location_request_message') && 'min-w-56'
        )}
      >
        {actionsOpen && (
          <MessageActions align={isSent ? 'end' : 'start'} onCopy={() => void handleCopy()} onClose={closeActions} />
        )}
        {notice && (
          <span
            role="status"
            data-testid="copyNotice"
            className={cn(
              'absolute top-full z-10 mt-1 rounded-md bg-foreground px-2 py-1 text-xs whitespace-nowrap text-background shadow-md',
              isSent ? 'right-0' : 'left-0'
            )}
          >
            {notice}
          </span>
        )}
        <div className="break-words whitespace-pre-wrap" data-testid="content" ref={contentRef}>
          {interactive ? (
            <InteractiveContent
              content={interactive}
              body={message.body}
              onSelectOption={onSelectOption}
              onShareLocation={onShareLocation}
            />
          ) : isMedia ? (
            <MediaContent type={message.type as string} url={mediaUrl as string} caption={message.body} />
          ) : isLocation ? (
            <LocationContent url={message.body} />
          ) : chosenDescription ? (
            <ChosenOption title={message.body} description={chosenDescription} />
          ) : (
            whatsappToJsx(message.body)
          )}
        </div>
        <span className="mt-1 flex items-center justify-end gap-1 text-[11px] text-muted-foreground tabular-nums">
          <span data-testid="date">{formatShortTime(message.inserted_at)}</span>
          {isSent && <StatusTicks status={message.status} />}
        </span>
      </div>
    </div>
  );
};

export default MessageBubble;
