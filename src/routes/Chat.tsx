import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { Mic, MoreVertical, Pause, Plus, Send, Square, Trash2 } from 'lucide-react';
import type { Channel, Socket } from 'phoenix';

import { Button } from '@/components/ui/button';
import { AttachMenu, type AttachOption } from '@/components/chat/AttachMenu';
import { ComposerInput } from '@/components/chat/ComposerInput';
import { MessageBubble } from '@/components/chat/MessageBubble';
import { PendingAttachment } from '@/components/chat/PendingAttachment';
import { ChatMenu } from '@/components/chat/ChatMenu';
import { Logo } from '@/components/branding/Logo';
import { getBranding } from '@/services/branding';
import { cn } from '@/lib/utils';
import { useAudioRecorder } from '@/hooks/useAudioRecorder';
import { useLocationShare, type SharedLocation } from '@/hooks/useLocationShare';
import { useMediaSend } from '@/hooks/useMediaSend';
import { CAMERA_ACCEPT, DOCUMENT_ACCEPT, GALLERY_ACCEPT } from '@/services/webChannelMedia';
import {
  connectAndJoin,
  disconnect,
  pushLoadMore,
  pushNewMessage,
  type OutboundMedia,
  type WebChannelInteractiveOption,
  type WebChannelMessage,
} from '@/services/webChannelSocket';
import { clearWebChannelSession, getWebChannelContact, getWebChannelToken } from '@/services/webChannelAuth';
import { withChosenDescriptions } from '@/lib/listReplies';
import { takeTriggerKeywords } from '@/lib/triggerKeywords';
import { formatDateSeparator, getLocalDayKey } from '@/lib/whatsapp';

const PAGE_SIZE = 100;

// What the header says under the org's name. The contact is chatting WITH the organisation, so
// the presence shown is the channel's, not their own.
const CONNECTION_LABELS: Record<string, string> = {
  connecting: 'connecting…',
  open: 'online',
  reconnecting: 'reconnecting…',
};

// How close to the bottom, in px, still counts as reading the newest message.
const FOLLOW_THRESHOLD_PX = 48;

const STATUS_LABELS: Record<string, string> = {
  uploading: 'Uploading…',
  sending: 'Sending…',
};

const formatDuration = (seconds: number): string =>
  `${Math.floor(seconds / 60)}:${(seconds % 60).toString().padStart(2, '0')}`;

export const Chat = () => {
  const navigate = useNavigate();
  const contact = getWebChannelContact();
  const token = getWebChannelToken();
  const branding = getBranding();

  const [messages, setMessages] = useState<WebChannelMessage[]>([]);
  const displayed = useMemo(() => withChosenDescriptions(messages), [messages]);
  const [draft, setDraft] = useState('');
  const [connectionState, setConnectionState] = useState<'connecting' | 'open' | 'reconnecting'>('connecting');
  const [loadingMore, setLoadingMore] = useState(false);
  const loadingMoreRef = useRef(false);
  const loadMoreOffsetRef = useRef<number | null>(null);
  const reachedStartRef = useRef(false);
  const [menuOpen, setMenuOpen] = useState(false);

  const socketRef = useRef<Socket | null>(null);
  const channelRef = useRef<Channel | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const attachButtonRef = useRef<HTMLButtonElement | null>(null);
  const [attachOpen, setAttachOpen] = useState(false);
  // track seen ids so an echoed "new_message" push never duplicates an already-rendered message
  const seenIds = useRef<Set<string>>(new Set());
  const localCount = useRef(0);

  // Whether the conversation follows its newest message. True until the contact scrolls up to
  // read history, so a reply, a growing composer or a late-loading image never leaves the newest
  // message half hidden, while someone reading older messages is not pulled back down.
  const followNewest = useRef(true);

  const scrollToBottom = () => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  };

  // The contact's own message, rendered once the server has accepted it. Media and location are
  // appended on the ack rather than optimistically: a bubble for a file whose upload then failed
  // would claim something was said that was not.
  const appendLocal = useCallback((message: Omit<WebChannelMessage, 'id' | 'flow' | 'inserted_at'>) => {
    localCount.current += 1;
    const local: WebChannelMessage = {
      ...message,
      id: `local-${localCount.current}`,
      flow: 'inbound',
      inserted_at: new Date().toISOString(),
    };
    seenIds.current.add(String(local.id));
    followNewest.current = true;
    setMessages((prev) => [...prev, local]);
    requestAnimationFrame(scrollToBottom);
    return local.id;
  }, []);

  // Shown at once with a single tick, which turns double only when the server accepts it. A send
  // that fails or never reaches the server (the contact is offline) keeps the single tick.
  const sendText = useCallback(
    (channel: Channel, body: string) => {
      const id = appendLocal({ body, type: 'text', status: 'pending' });

      pushNewMessage(channel, body)
        .then(() =>
          setMessages((prev) => prev.map((message) => (message.id === id ? { ...message, status: 'sent' } : message)))
        )
        .catch(() => {});
    },
    [appendLocal]
  );

  const getChannel = useCallback(() => channelRef.current, []);

  const handleMediaSent = useCallback(
    (sent: OutboundMedia) => {
      appendLocal({
        body: sent.caption ?? '',
        type: sent.type,
        media: { url: sent.url, content_type: sent.content_type },
      });
      setDraft('');
    },
    [appendLocal]
  );

  const handleLocationSent = useCallback(
    ({ latitude, longitude }: SharedLocation) =>
      appendLocal({ body: `https://www.google.com/maps?q=${latitude},${longitude}`, type: 'location' }),
    [appendLocal]
  );

  const media = useMediaSend(getChannel, handleMediaSent);
  const location = useLocationShare(getChannel, handleLocationSent);

  // Whether the recording being stopped goes straight out, or waits in the composer to be played
  // back first.
  const sendOnStop = useRef(false);

  // A finished recording is a file like any other, so it takes the same upload-then-send path —
  // including the retry bar, if either half fails. Held for review, it is a pending attachment the
  // contact can play, remove or send.
  const recorder = useAudioRecorder((file: File) => {
    media.attach(file);
    // A voice note can carry a caption like any other attachment: whatever is in the composer
    // when the recording ends is about to be cleared by the send either way.
    if (sendOnStop.current) void media.send(draft);
  });

  const stopRecording = (send: boolean) => {
    sendOnStop.current = send;
    recorder.stop();
  };

  const busy = media.status === 'uploading' || media.status === 'sending';
  const hasContent = !!media.pending || !!draft.trim();

  const closeAttach = useCallback(() => {
    setAttachOpen(false);
    attachButtonRef.current?.focus();
  }, []);

  // One file input serves every picker option; each one only changes what the picker offers.
  // `capture` is what makes a phone open its camera instead of the gallery.
  const pickFile = (accept: string, capture = false) => {
    const input = fileInputRef.current;
    if (!input) return;
    input.accept = accept;
    if (capture) input.setAttribute('capture', 'environment');
    else input.removeAttribute('capture');
    input.click();
  };

  const handleAttach = (option: AttachOption) => {
    setAttachOpen(false);
    if (option === 'camera') pickFile(CAMERA_ACCEPT, true);
    else if (option === 'gallery') pickFile(GALLERY_ACCEPT);
    else if (option === 'document') pickFile(DOCUMENT_ACCEPT);
    else location.share();
  };
  const composerError = media.error ?? recorder.error ?? location.error;

  useLayoutEffect(() => {
    if (followNewest.current) scrollToBottom();
  }, [messages]);

  // The list's own size changes as the composer grows and shrinks, and a bubble's as its image or
  // video loads; neither re-renders, so each is followed here.
  useEffect(() => {
    const el = listRef.current;
    if (!el) return undefined;

    const follow = () => {
      if (followNewest.current) scrollToBottom();
    };
    const resizes = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(follow);
    resizes?.observe(el);
    el.addEventListener('load', follow, true);

    return () => {
      resizes?.disconnect();
      el.removeEventListener('load', follow, true);
    };
  }, []);

  // A link's keywords, once the chat has joined (see lib/triggerKeywords). `text` is only ever
  // pre-filled; `start` is sent as the contact's message.
  const applyTriggerKeywords = (channel: Channel) => {
    const link = takeTriggerKeywords();
    if (!link) return;

    if (link.text) setDraft((current) => current || (link.text as string));

    if (link.start) sendText(channel, link.start);
  };

  // open socket + join channel on mount
  useEffect(() => {
    if (!token || !contact) {
      navigate('/login');
      return undefined;
    }

    let active = true;

    connectAndJoin({
      token,
      handlers: {
        onOpen: () => active && setConnectionState('open'),
        onError: () => active && setConnectionState('reconnecting'),
        onNewMessage: (message) => {
          if (!active) return;
          if (seenIds.current.has(String(message.id))) return;
          seenIds.current.add(String(message.id));
          setMessages((prev) => [...prev, message]);
        },
      },
    })
      .then(({ socket, channel, messages: initial }) => {
        if (!active) {
          disconnect(socket, channel);
          return;
        }
        socketRef.current = socket;
        channelRef.current = channel;
        initial.forEach((m) => seenIds.current.add(String(m.id)));
        setMessages(initial);
        setConnectionState('open');
        const initialReachedStart = initial.length < PAGE_SIZE;
        reachedStartRef.current = initialReachedStart;
        // jump to the newest message after the first paint
        requestAnimationFrame(scrollToBottom);
        applyTriggerKeywords(channel);
      })
      .catch(() => {
        if (active) setConnectionState('reconnecting');
      });

    return () => {
      active = false;
      disconnect(socketRef.current, channelRef.current);
      socketRef.current = null;
      channelRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // reverse-infinite scroll: prepend older page when the user scrolls to the top
  const handleScroll = () => {
    const el = listRef.current;
    if (el) followNewest.current = el.scrollHeight - el.scrollTop - el.clientHeight < FOLLOW_THRESHOLD_PX;
    if (!el || el.scrollTop > 0 || loadingMoreRef.current || reachedStartRef.current || !channelRef.current) return;

    const offset = messages.length;
    if (loadMoreOffsetRef.current === offset) return;
    loadMoreOffsetRef.current = offset;

    loadingMoreRef.current = true;
    setLoadingMore(true);
    const previousHeight = el.scrollHeight;

    pushLoadMore(channelRef.current, offset)
      .then((older) => {
        if (older.length === 0) {
          reachedStartRef.current = true;
          return;
        }
        const fresh = older.filter((m) => !seenIds.current.has(String(m.id)));
        fresh.forEach((m) => seenIds.current.add(String(m.id)));
        const reachedStartNow = older.length < PAGE_SIZE;
        reachedStartRef.current = reachedStartNow;
        setMessages((prev) => [...fresh, ...prev]);
        // preserve scroll position across the prepend
        requestAnimationFrame(() => {
          const node = listRef.current;
          if (node) node.scrollTop = node.scrollHeight - previousHeight;
        });
      })
      .catch(() => {
        // Allow retrying the same page after a failed request.
        loadMoreOffsetRef.current = null;
      })
      .finally(() => {
        loadingMoreRef.current = false;
        setLoadingMore(false);
      });
  };

  // An interactive option is answered as ordinary text, the way WhatsApp records one, so nothing
  // downstream — the message row, the staff inbox, a future flow — has to know it came from a tap.
  // The bubble finds the option's description from the list itself (see withChosenDescriptions).
  const handleSelectOption = (option: WebChannelInteractiveOption) => {
    if (!channelRef.current || !option.title) return;

    sendText(channelRef.current, option.title);
  };

  const handleSend = () => {
    // With a file attached the composer's text is its caption, so the same button sends both.
    if (media.pending) {
      void media.send(draft);
      return;
    }

    const body = draft.trim();
    if (!body || !channelRef.current) return;

    setDraft('');
    sendText(channelRef.current, body);
  };

  const handleLogout = () => {
    disconnect(socketRef.current, channelRef.current);
    clearWebChannelSession();
    navigate('/login');
  };

  return (
    <div className="relative mx-auto flex h-[100svh] w-full max-w-2xl flex-col bg-background" data-testid="webChannelChat">
      <header className="flex items-center gap-3 bg-brand px-4 py-3 text-brand-foreground">
        {/* The whole identity block, the way WhatsApp opens contact info — a 44px mark and two
            lines of text make a far better thumb target than any icon added beside them. */}
        <button
          type="button"
          aria-label={`About ${branding.display_name}`}
          data-testid="orgDetailsButton"
          onClick={() => navigate('/about')}
          className="flex min-w-0 flex-1 items-center gap-3 rounded-lg text-left hover:opacity-90"
        >
          <Logo size={44} />
          <div className="min-w-0">
            <div className="truncate font-bold" data-testid="orgName">
              {branding.display_name}
            </div>
            <div className="text-xs text-brand-foreground" data-testid="connectionStatus">
              {CONNECTION_LABELS[connectionState]}
            </div>
          </div>
        </button>
        <button
          type="button"
          aria-label="Menu"
          data-testid="chatMenuButton"
          onClick={() => setMenuOpen(true)}
          className="rounded-full p-1.5 hover:bg-white/10"
        >
          <MoreVertical className="size-5" />
        </button>
      </header>

      <ChatMenu
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
        orgName={branding.display_name}
        contactName={contact?.name}
        contactPhone={contact?.phone}
        onAbout={() => {
          setMenuOpen(false);
          navigate('/about');
        }}
        onLogout={handleLogout}
      />

      <div
        className="flex flex-1 flex-col gap-2 overflow-y-auto px-4 py-4"
        ref={listRef}
        onScroll={handleScroll}
        data-testid="messageList"
      >
        {loadingMore && <div className="py-1 text-center text-xs text-muted-foreground">Loading…</div>}
        {displayed.map((message, index) => {
          const dayKey = getLocalDayKey(message.inserted_at);
          const previousDayKey = index > 0 ? getLocalDayKey(displayed[index - 1].inserted_at) : '';
          const showDateSeparator = Boolean(dayKey && (index === 0 || dayKey !== previousDayKey));
          const dateLabel = showDateSeparator ? formatDateSeparator(message.inserted_at) : '';

          return (
            <div key={message.id} className="contents">
              {dateLabel && (
                <div className="py-2 text-center text-xs text-muted-foreground" data-testid="dateSeparator" role="separator">
                  {dateLabel}
                </div>
              )}
              <MessageBubble
                message={message}
                onSelectOption={handleSelectOption}
                onShareLocation={location.isSupported && !location.isSharing ? location.share : undefined}
              />
            </div>
          );
        })}
      </div>

      <footer className="flex flex-col gap-2 border-t px-4 py-3">
        {composerError && (
          <span className="text-xs text-destructive" data-testid="composerError">
            {composerError}
          </span>
        )}

        {media.pending && (
          <PendingAttachment
            pending={media.pending}
            status={STATUS_LABELS[media.status]}
            disabled={busy}
            onRemove={media.discard}
          />
        )}

        {recorder.isRecording ? (
          <div className="flex items-center gap-2" data-testid="recordingBar">
            <Button
              variant="ghost"
              size="icon"
              aria-label="cancel recording"
              data-testid="cancelRecordingButton"
              onClick={recorder.cancel}
            >
              <Trash2 />
            </Button>
            <span
              className={cn('size-2.5 rounded-full bg-destructive', !recorder.isPaused && 'animate-pulse')}
              aria-hidden="true"
            />
            <span className="text-sm tabular-nums" data-testid="recordingTimer">
              {formatDuration(recorder.seconds)}
            </span>
            <span className="text-sm text-muted-foreground">{recorder.isPaused ? 'Paused' : 'Recording…'}</span>
            <div className="flex-1" />
            {recorder.isPaused ? (
              <Button
                variant="ghost"
                size="icon"
                aria-label="resume recording"
                data-testid="resumeRecordingButton"
                onClick={recorder.resume}
              >
                <Mic />
              </Button>
            ) : (
              <Button
                variant="ghost"
                size="icon"
                aria-label="pause recording"
                data-testid="pauseRecordingButton"
                onClick={recorder.pause}
              >
                <Pause />
              </Button>
            )}
            <Button
              variant="ghost"
              size="icon"
              aria-label="stop and review recording"
              data-testid="reviewRecordingButton"
              onClick={() => stopRecording(false)}
            >
              <Square />
            </Button>
            <Button
              size="icon"
              aria-label="send recording"
              data-testid="sendRecordingButton"
              onClick={() => stopRecording(true)}
            >
              <Send />
            </Button>
          </div>
        ) : (
          <div className="flex items-end gap-2">
            <input
              ref={fileInputRef}
              type="file"
              hidden
              data-testid="fileInput"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) media.attach(file);
                // cleared so picking the same file again still fires a change event
                e.target.value = '';
              }}
            />
            <Button
              ref={attachButtonRef}
              variant="ghost"
              size="icon"
              className="size-10"
              aria-label="attach"
              aria-haspopup="menu"
              aria-expanded={attachOpen}
              data-testid="attachButton"
              onClick={() => setAttachOpen((open) => !open)}
              disabled={busy}
            >
              <Plus />
            </Button>
            <ComposerInput
              value={draft}
              placeholder={media.pending ? 'Add a caption' : 'Type a message'}
              onChange={setDraft}
              onSubmit={handleSend}
            />
            {/* As in WhatsApp: the mic until there is something to send, then Send. */}
            {!hasContent && recorder.isSupported ? (
              <Button
                size="icon"
                className="size-10"
                aria-label="record voice note"
                data-testid="recordButton"
                onClick={recorder.start}
                disabled={busy}
              >
                <Mic />
              </Button>
            ) : (
              <Button
                size="icon"
                className="size-10"
                aria-label={media.status === 'failed' ? 'retry sending' : 'send message'}
                data-testid="sendButton"
                onClick={handleSend}
                disabled={busy || !hasContent}
              >
                <Send />
              </Button>
            )}
          </div>
        )}
      </footer>

      {attachOpen && (
        <AttachMenu
          onPick={handleAttach}
          onClose={closeAttach}
          disabled={location.isSharing ? ['location'] : []}
        />
      )}
    </div>
  );
};

export default Chat;
