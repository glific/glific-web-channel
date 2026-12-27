import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { describe, it, expect, beforeEach, vi } from 'vitest';

import { clearWebChannelSession } from '@/services/webChannelAuth';
import { uploadMedia } from '@/services/webChannelMedia';
import {
  connectAndJoin,
  pushNewMediaMessage,
  pushLoadMore,
  pushNewLocationMessage,
  pushNewMessage,
} from '@/services/webChannelSocket';
import { Chat } from './Chat';
import { About } from './About';

vi.mock('@/services/webChannelAuth', () => ({
  getWebChannelContact: () => ({ contactId: 1, name: 'Priya', phone: '+919999999999' }),
  getWebChannelToken: () => 'contact-token',
  clearWebChannelSession: vi.fn(),
}));

vi.mock('@/services/branding', () => ({
  hasOrgProfile: (about: Record<string, unknown>) => Object.values(about).some(Boolean),
  getBranding: () => ({
    display_name: 'Test NGO',
    logo_url: null,
    primary_color: '#119656',
    primary_foreground: '#fafafa',
    secondary_color: '#eab308',
    about: { description: null, address: 'Bengaluru, Karnataka', website: null, email: null, hours: null },
  }),
}));

vi.mock('@/services/webChannelSocket', () => ({
  // a truthy channel, so the composer's send paths see a joined connection
  connectAndJoin: vi.fn(() => Promise.resolve({ socket: {}, channel: { id: 'ch' }, messages: [] })),
  disconnect: vi.fn(),
  pushLoadMore: vi.fn(() => Promise.resolve([])),
  pushNewMessage: vi.fn(() => Promise.resolve()),
  pushNewMediaMessage: vi.fn(() => Promise.resolve()),
  pushNewLocationMessage: vi.fn(() => Promise.resolve()),
}));

// Only the upload is stubbed: the accept list and the error copy are what the composer is being
// tested on here.
vi.mock('@/services/webChannelMedia', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/webChannelMedia')>()),
  uploadMedia: vi.fn(),
}));

// The recorder is unit-tested against a MediaRecorder stand-in; here it is driven directly.
const { recorderMock } = vi.hoisted(() => ({
  recorderMock: {
    isSupported: true,
    isRecording: false,
    isPaused: false,
    seconds: 0,
    error: null as string | null,
    start: vi.fn(),
    stop: vi.fn(),
    pause: vi.fn(),
    resume: vi.fn(),
    cancel: vi.fn(),
    finish: (_file: File) => {},
  },
}));

vi.mock('@/hooks/useAudioRecorder', () => ({
  useAudioRecorder: (onComplete: (file: File) => void) => {
    recorderMock.finish = onComplete;
    return recorderMock;
  },
}));

const mockedUpload = uploadMedia as unknown as ReturnType<typeof vi.fn>;
const mockedMediaPush = pushNewMediaMessage as unknown as ReturnType<typeof vi.fn>;
const mockedLocationPush = pushNewLocationMessage as unknown as ReturnType<typeof vi.fn>;
const mockedNewMessage = pushNewMessage as unknown as ReturnType<typeof vi.fn>;

const hosted = { url: 'https://cdn.test/cat.png', content_type: 'image/png' };
const file = new File(['bytes'], 'cat.png', { type: 'image/png' });

const uploadRejects = (code: string, status: number) =>
  mockedUpload.mockRejectedValueOnce({ response: { status, data: { error: { status, code } } } });

const renderChat = async () => {
  const rendered = render(
    <MemoryRouter>
      <Chat />
    </MemoryRouter>
  );
  // the composer is live only once the channel has joined
  await screen.findByTestId('composerInput');
  return rendered;
};

// While recording, the bar replaces the composer.
const renderChatWithoutComposer = async () => {
  render(
    <MemoryRouter>
      <Chat />
    </MemoryRouter>
  );
  await screen.findByTestId('recordingBar');
};

const pickFile = (picked = file) =>
  fireEvent.change(screen.getByTestId('fileInput'), { target: { files: [picked] } });

describe('<Chat /> media, voice and location composers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedUpload.mockResolvedValue(hosted);
    recorderMock.isSupported = true;
    // jsdom has no object URLs; the picture preview needs one for a picked image.
    URL.createObjectURL = vi.fn(() => 'blob:preview');
    URL.revokeObjectURL = vi.fn();
    recorderMock.isRecording = false;
    recorderMock.isPaused = false;
    recorderMock.seconds = 0;
    recorderMock.error = null;
    Object.defineProperty(navigator, 'geolocation', {
      value: {
        getCurrentPosition: vi.fn((success: PositionCallback) =>
          success({ coords: { latitude: 12.9, longitude: 77.5 } } as GeolocationPosition)
        ),
      },
      configurable: true,
    });
  });

  it('uploads a picked file and sends it with the composer text as its caption', async () => {
    await renderChat();

    pickFile();
    expect(screen.getByTestId('pendingImagePreview')).toHaveAttribute('alt', 'cat.png');

    fireEvent.change(screen.getByTestId('composerInput'), { target: { value: 'my cat' } });
    fireEvent.click(screen.getByTestId('sendButton'));

    await waitFor(() => expect(mockedUpload).toHaveBeenCalledWith(file, 'image'));
    await waitFor(() =>
      expect(mockedMediaPush).toHaveBeenCalledWith(
        { id: 'ch' },
        { type: 'image', url: hosted.url, content_type: 'image/png', caption: 'my cat' }
      )
    );
    // the bubble appears once the server has it, showing the local file because the stored url
    // is not readable from the browser when the bucket is private; the composer is empty again
    expect(await screen.findByRole('img')).toHaveAttribute('src', 'blob:preview');
    expect(URL.createObjectURL).toHaveBeenLastCalledWith(file);
    await waitFor(() => expect(screen.queryByTestId('pendingAttachment')).not.toBeInTheDocument());
    expect(screen.getByTestId('composerInput')).toHaveValue('');
  });

  // The ticket's acceptance criterion: a failed upload is retried without re-composing.
  it('keeps the file and its caption when the upload fails, and retries on the same tap', async () => {
    uploadRejects('file_too_large', 413);
    await renderChat();

    pickFile();
    fireEvent.change(screen.getByTestId('composerInput'), { target: { value: 'my cat' } });
    fireEvent.click(screen.getByTestId('sendButton'));

    expect(await screen.findByTestId('composerError')).toHaveTextContent(/too large/i);
    expect(screen.getByTestId('pendingImagePreview')).toHaveAttribute('alt', 'cat.png');
    expect(screen.getByTestId('composerInput')).toHaveValue('my cat');
    expect(mockedMediaPush).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('sendButton'));

    await waitFor(() => expect(mockedMediaPush).toHaveBeenCalledTimes(1));
    expect(mockedUpload).toHaveBeenCalledTimes(2);
  });

  // The server has the last word: a file the widget lets through can still be refused there.
  it('shows the server-refused type in the widget’s own words', async () => {
    uploadRejects('unsupported_type', 415);
    await renderChat();

    pickFile();
    fireEvent.click(screen.getByTestId('sendButton'));

    expect(await screen.findByTestId('composerError')).toHaveTextContent(/cannot be sent/i);
  });

  // A picker's file-type filter is only a hint: "All files" ignores it.
  it('refuses a file type outside the list as soon as it is picked, and says what can be sent', async () => {
    await renderChat();

    pickFile(new File([''], 'virus.exe', { type: 'application/x-msdownload' }));

    expect(screen.getByTestId('composerError')).toHaveTextContent(/can't be sent/);
    expect(screen.getByTestId('composerError')).toHaveTextContent(/JPG or PNG photos/);
    expect(screen.queryByTestId('pendingAttachment')).not.toBeInTheDocument();
    expect(mockedUpload).not.toHaveBeenCalled();
  });

  it('discards an attachment without sending it', async () => {
    await renderChat();

    pickFile();
    fireEvent.click(screen.getByTestId('removeAttachmentButton'));

    expect(screen.queryByTestId('pendingAttachment')).not.toBeInTheDocument();
    expect(mockedUpload).not.toHaveBeenCalled();
  });

  it('sends a finished recording through the same upload-then-send path', async () => {
    await renderChat();
    fireEvent.click(screen.getByTestId('recordButton'));
    expect(recorderMock.start).toHaveBeenCalled();
    cleanup();

    recorderMock.isRecording = true;
    await renderChatWithoutComposer();
    fireEvent.click(screen.getByTestId('sendRecordingButton'));
    expect(recorderMock.stop).toHaveBeenCalled();
    recorderMock.isRecording = false;

    const recording = new File(['audio'], 'recording-1.webm', { type: 'audio/webm' });
    mockedUpload.mockResolvedValueOnce({ url: 'https://cdn.test/voice.webm', content_type: 'audio/webm' });
    await act(async () => recorderMock.finish(recording));

    await waitFor(() => expect(mockedUpload).toHaveBeenCalledWith(recording, 'audio'));
    await waitFor(() =>
      expect(mockedMediaPush).toHaveBeenCalledWith(
        { id: 'ch' },
        expect.objectContaining({ type: 'audio', url: 'https://cdn.test/voice.webm' })
      )
    );
  });

  it('sends a voice note with whatever caption was typed while recording', async () => {
    await renderChat();

    fireEvent.change(screen.getByTestId('composerInput'), { target: { value: 'listen to this' } });
    recorderMock.isRecording = true;
    fireEvent.change(screen.getByTestId('composerInput'), { target: { value: 'listen to this!' } });
    fireEvent.click(await screen.findByTestId('sendRecordingButton'));
    recorderMock.isRecording = false;
    const recording = new File(['audio'], 'recording-1.webm', { type: 'audio/webm' });
    mockedUpload.mockResolvedValueOnce({ url: 'https://cdn.test/voice.webm', content_type: 'audio/webm' });
    await act(async () => recorderMock.finish(recording));

    await waitFor(() =>
      expect(mockedMediaPush).toHaveBeenCalledWith(
        { id: 'ch' },
        expect.objectContaining({ type: 'audio', caption: 'listen to this!' })
      )
    );
    expect(screen.getByTestId('composerInput')).toHaveValue('');
  });

  it('replaces the composer with a recording bar while recording', async () => {
    recorderMock.isRecording = true;
    recorderMock.seconds = 65;

    render(
      <MemoryRouter>
        <Chat />
      </MemoryRouter>
    );

    await screen.findByTestId('recordingBar');
    expect(screen.getByTestId('recordingTimer')).toHaveTextContent('1:05');
    expect(screen.queryByTestId('composerInput')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('sendRecordingButton'));
    expect(recorderMock.stop).toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('pauseRecordingButton'));
    expect(recorderMock.pause).toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('cancelRecordingButton'));
    expect(recorderMock.cancel).toHaveBeenCalled();
  });

  it('offers resume, not pause, while a recording is paused', async () => {
    recorderMock.isRecording = true;
    recorderMock.isPaused = true;
    await renderChatWithoutComposer();

    expect(screen.getByTestId('recordingBar')).toHaveTextContent('Paused');
    expect(screen.queryByTestId('pauseRecordingButton')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('resumeRecordingButton'));
    expect(recorderMock.resume).toHaveBeenCalled();
  });

  // Stopped rather than sent: the note waits in the composer to be played back, then sent or removed.
  it('holds a stopped recording for review, and sends it only on Send', async () => {
    recorderMock.isRecording = true;
    await renderChatWithoutComposer();

    fireEvent.click(screen.getByTestId('reviewRecordingButton'));
    expect(recorderMock.stop).toHaveBeenCalled();

    recorderMock.isRecording = false;
    const recording = new File(['audio'], 'recording-1.webm', { type: 'audio/webm' });
    await act(async () => recorderMock.finish(recording));

    expect(await screen.findByTestId('pendingAudioPreview')).toHaveAttribute('src', 'blob:preview');
    expect(mockedUpload).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('sendButton'));
    await waitFor(() => expect(mockedUpload).toHaveBeenCalledWith(recording, 'audio'));
  });

  it('deletes a recording held for review without sending it', async () => {
    recorderMock.isRecording = true;
    await renderChatWithoutComposer();
    fireEvent.click(screen.getByTestId('reviewRecordingButton'));
    recorderMock.isRecording = false;
    await act(async () => recorderMock.finish(new File(['audio'], 'r.webm', { type: 'audio/webm' })));

    fireEvent.click(await screen.findByTestId('removeAttachmentButton'));

    expect(screen.queryByTestId('pendingAttachment')).not.toBeInTheDocument();
    expect(mockedUpload).not.toHaveBeenCalled();
  });

  it('hides the mic where the browser cannot record, rather than offering a dead button', async () => {
    recorderMock.isSupported = false;
    await renderChat();

    expect(screen.queryByTestId('recordButton')).not.toBeInTheDocument();
  });

  it('surfaces a denied microphone', async () => {
    recorderMock.error = 'Microphone access is blocked.';
    await renderChat();

    expect(screen.getByTestId('composerError')).toHaveTextContent(/microphone/i);
  });

  // As in WhatsApp: the mic until there is something to send.
  it('shows the mic while the composer is empty, and Send once something is typed', async () => {
    await renderChat();

    expect(screen.getByTestId('recordButton')).toBeInTheDocument();
    expect(screen.queryByTestId('sendButton')).not.toBeInTheDocument();

    fireEvent.change(screen.getByTestId('composerInput'), { target: { value: 'hi' } });

    expect(screen.getByTestId('sendButton')).toBeEnabled();
    expect(screen.queryByTestId('recordButton')).not.toBeInTheDocument();

    fireEvent.change(screen.getByTestId('composerInput'), { target: { value: '   ' } });

    expect(screen.getByTestId('recordButton')).toBeInTheDocument();
  });

  it('shows Send rather than the mic once a file is attached, even with no caption', async () => {
    await renderChat();

    pickFile();

    expect(screen.getByTestId('sendButton')).toBeEnabled();
    expect(screen.queryByTestId('recordButton')).not.toBeInTheDocument();
  });

  it('opens the attach menu from +, and closes it again', async () => {
    await renderChat();

    fireEvent.click(screen.getByTestId('attachButton'));
    expect(screen.getByTestId('attachMenu')).toBeInTheDocument();
    expect(screen.getByTestId('attachButton')).toHaveAttribute('aria-expanded', 'true');

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('attachMenu')).not.toBeInTheDocument();
    expect(screen.getByTestId('attachButton')).toHaveFocus();

    // a tap on the dimmed chat behind the sheet closes it too
    fireEvent.click(screen.getByTestId('attachButton'));
    fireEvent.click(screen.getByTestId('attachBackdrop'));
    expect(screen.queryByTestId('attachMenu')).not.toBeInTheDocument();
  });

  // One file input serves every option; each sets what the picker offers. `capture` is what makes
  // a phone open its camera rather than the gallery.
  it.each([
    ['camera', 'image/jpeg', true],
    ['gallery', 'video/mp4', false],
    ['document', 'application/pdf', false],
  ])('opens the picker for %s with the right file types', async (option, accepts, capture) => {
    await renderChat();
    const input = screen.getByTestId('fileInput') as HTMLInputElement;
    const click = vi.spyOn(input, 'click').mockImplementation(() => {});

    fireEvent.click(screen.getByTestId('attachButton'));
    fireEvent.click(screen.getByTestId(`attach-${option}`));

    expect(click).toHaveBeenCalled();
    expect(input.accept).toContain(accepts);
    expect(input.accept).not.toContain('/*');
    expect(input.hasAttribute('capture')).toBe(capture);
    expect(screen.queryByTestId('attachMenu')).not.toBeInTheDocument();
  });

  it('previews a picked picture, and shows any other file by name', async () => {
    await renderChat();

    pickFile();
    expect(screen.getByTestId('pendingImagePreview')).toHaveAttribute('src', 'blob:preview');

    fireEvent.click(screen.getByTestId('removeAttachmentButton'));
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:preview');

    pickFile(new File(['%PDF'], 'report.pdf', { type: 'application/pdf' }));
    expect(screen.getByTestId('pendingAttachmentName')).toHaveTextContent('report.pdf');
    expect(screen.queryByTestId('pendingImagePreview')).not.toBeInTheDocument();
  });

  it('shares the location and renders it as a map link', async () => {
    await renderChat();

    fireEvent.click(screen.getByTestId('attachButton'));
    fireEvent.click(screen.getByTestId('attach-location'));

    await waitFor(() =>
      expect(mockedLocationPush).toHaveBeenCalledWith({ id: 'ch' }, { latitude: 12.9, longitude: 77.5 })
    );
    expect(await screen.findByTestId('locationContent')).toHaveAttribute(
      'href',
      'https://www.google.com/maps?q=12.9,77.5'
    );
  });

  it('surfaces a refused location instead of doing nothing', async () => {
    Object.defineProperty(navigator, 'geolocation', {
      value: {
        getCurrentPosition: vi.fn((_success: PositionCallback, failure?: PositionErrorCallback) =>
          failure?.({ code: 1 } as GeolocationPositionError)
        ),
      },
      configurable: true,
    });
    await renderChat();

    fireEvent.click(screen.getByTestId('attachButton'));
    fireEvent.click(screen.getByTestId('attach-location'));

    expect(await screen.findByTestId('composerError')).toHaveTextContent(/blocked/i);
    expect(mockedLocationPush).not.toHaveBeenCalled();
  });

  it('sends plain text when nothing is attached', async () => {
    await renderChat();

    fireEvent.change(screen.getByTestId('composerInput'), { target: { value: 'hello' } });
    fireEvent.click(screen.getByTestId('sendButton'));

    expect(await screen.findByText('hello')).toBeInTheDocument();
    expect(mockedUpload).not.toHaveBeenCalled();
  });

  it('shows a single tick until the server accepts a message, then a double tick', async () => {
    let accept: (value: unknown) => void = () => {};
    mockedNewMessage.mockReturnValueOnce(new Promise((resolve) => (accept = resolve)));
    await renderChat();

    fireEvent.change(screen.getByTestId('composerInput'), { target: { value: 'hello' } });
    fireEvent.click(screen.getByTestId('sendButton'));

    expect(await screen.findByTestId('statusPending')).toBeInTheDocument();
    await act(async () => accept({}));
    expect(await screen.findByTestId('statusSent')).toBeInTheDocument();
    expect(screen.queryByTestId('statusPending')).not.toBeInTheDocument();
  });

  // Offline, the push is never answered: the message must not claim it was sent.
  it('keeps the single tick when the send fails', async () => {
    mockedNewMessage.mockRejectedValueOnce(new Error('new_message timeout'));
    await renderChat();

    fireEvent.change(screen.getByTestId('composerInput'), { target: { value: 'hello' } });
    fireEvent.click(screen.getByTestId('sendButton'));

    await waitFor(() => expect(mockedNewMessage).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(screen.getByTestId('statusPending')).toBeInTheDocument();
  });
});

// The navigation cases need somewhere to navigate to; the rest of this suite renders Chat alone.
const renderRouted = async () => {
  render(
    <MemoryRouter initialEntries={['/chat']}>
      <Routes>
        <Route path="/chat" element={<Chat />} />
        <Route path="/about" element={<About />} />
      </Routes>
    </MemoryRouter>
  );
  await screen.findByTestId('composerInput');
};

describe('the chat header and menu', () => {
  // The contact is chatting WITH the organisation, so the header carries the org's name and the
  // channel's presence — not the contact's own name, which they already know.
  it('names the organisation and shows the connection as its presence', async () => {
    await renderChat();

    expect(screen.getByTestId('orgName')).toHaveTextContent('Test NGO');
    expect(screen.getByTestId('connectionStatus')).toHaveTextContent('online');
  });

  // The whole identity block, the way WhatsApp opens contact info — reaching the organisation's
  // details should not require finding the menu first.
  it('opens the organisation details from the name and mark in the header', async () => {
    await renderRouted();

    fireEvent.click(screen.getByTestId('orgDetailsButton'));

    expect(await screen.findByTestId('webChannelAbout')).toBeInTheDocument();
    expect(screen.queryByTestId('webChannelChat')).not.toBeInTheDocument();
  });

  it('comes back to the chat on close, with the menu shut', async () => {
    await renderRouted();

    fireEvent.click(screen.getByTestId('chatMenuButton'));
    fireEvent.click(screen.getByTestId('menuAbout'));
    expect(await screen.findByTestId('webChannelAbout')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('aboutBack'));

    expect(await screen.findByTestId('webChannelChat')).toBeInTheDocument();
    expect(screen.queryByTestId('chatMenu')).not.toBeInTheDocument();
  });

  it('shows the contact their own profile, read-only', async () => {
    await renderChat();

    fireEvent.click(screen.getByTestId('chatMenuButton'));

    expect(screen.getByTestId('menuProfile')).toHaveTextContent('Priya');
    expect(screen.getByTestId('menuProfile')).toHaveTextContent('+919999999999');
    // No endpoint lets a contact change their own name or number, so there is nothing to press.
    expect(screen.getByTestId('menuProfile').tagName).toBe('DIV');
  });

  it('closes on the backdrop rather than trapping the contact in the menu', async () => {
    await renderChat();

    fireEvent.click(screen.getByTestId('chatMenuButton'));
    fireEvent.click(screen.getByTestId('chatMenuBackdrop'));

    expect(screen.queryByTestId('chatMenu')).not.toBeInTheDocument();
  });

  it('ends the session from the menu', async () => {
    await renderChat();

    fireEvent.click(screen.getByTestId('chatMenuButton'));
    fireEvent.click(screen.getByTestId('menuLogout'));

    expect(clearWebChannelSession).toHaveBeenCalled();
  });
});

describe('<Chat /> opened from a link', () => {
  const linkWith = (keywords: object) =>
    sessionStorage.setItem('glific_web_auto_trigger_keywords', JSON.stringify(keywords));

  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
    localStorage.clear();
  });

  it('puts ?text= in the composer, and sends nothing', async () => {
    linkWith({ text: 'I want to volunteer' });
    await renderChat();

    await waitFor(() => expect(screen.getByTestId('composerInput')).toHaveValue('I want to volunteer'));
    expect(mockedNewMessage).not.toHaveBeenCalled();
    expect(screen.queryByTestId('webChannelMessage')).not.toBeInTheDocument();
  });

  // Sent like a typed message, so the server matches it against web flows' keywords.
  it('sends ?start= as the contact\'s message, and shows it', async () => {
    linkWith({ start: 'adopt' });
    await renderChat();

    await waitFor(() => expect(mockedNewMessage).toHaveBeenCalledWith({ id: 'ch' }, 'adopt'));
    expect(await screen.findByTestId('content')).toHaveTextContent('adopt');
  });

  // Typing a keyword again restarts its flow; opening its link again does the same.
  it('sends the keyword again every time the link is opened', async () => {
    linkWith({ start: 'adopt' });
    const first = await renderChat();
    await waitFor(() => expect(mockedNewMessage).toHaveBeenCalledTimes(1));
    first.unmount();

    linkWith({ start: 'adopt' });
    await renderChat();

    await waitFor(() => expect(mockedNewMessage).toHaveBeenCalledTimes(2));
    expect(mockedNewMessage).toHaveBeenLastCalledWith({ id: 'ch' }, 'adopt');
  });

  it('does nothing without a link', async () => {
    await renderChat();

    expect(screen.getByTestId('composerInput')).toHaveValue('');
    expect(mockedNewMessage).not.toHaveBeenCalled();
  });
});

describe('<Chat /> list replies', () => {
  // The server stores a list reply as its bare title; the description has to survive a reload.
  it('shows the chosen option\'s description on a reply loaded from history', async () => {
    (connectAndJoin as unknown as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      socket: {},
      channel: { id: 'ch' },
      messages: [
        {
          id: 1,
          body: 'Pick a subject',
          flow: 'outbound',
          inserted_at: '2026-11-16T09:50:00Z',
          interactive_content: {
            type: 'list',
            items: [{ title: 'Subjects', options: [{ title: 'Math', description: 'Algebra and geometry' }] }],
          },
        },
        { id: 2, body: 'Math', type: 'text', flow: 'inbound', inserted_at: '2026-11-16T09:51:00Z', interactive_content: {} },
      ],
    });

    await renderChat();

    expect(screen.getByTestId('chosenOption')).toHaveTextContent('Math');
    expect(screen.getByTestId('chosenOption')).toHaveTextContent('Algebra and geometry');
  });

  it('sends only the title when an option is tapped, and shows its description', async () => {
    (connectAndJoin as unknown as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      socket: {},
      channel: { id: 'ch' },
      messages: [
        {
          id: 1,
          body: 'Pick a subject',
          flow: 'outbound',
          inserted_at: '2026-11-16T09:50:00Z',
          interactive_content: {
            type: 'list',
            items: [{ title: 'Subjects', options: [{ title: 'Math', description: 'Algebra and geometry' }] }],
          },
        },
      ],
    });
    mockedNewMessage.mockResolvedValueOnce(undefined);

    await renderChat();
    fireEvent.click(screen.getByTestId('listButton'));
    fireEvent.click(screen.getByTestId('listOption'));
    fireEvent.click(screen.getByTestId('listSend'));

    expect(mockedNewMessage).toHaveBeenCalledWith(expect.anything(), 'Math');
    expect(await screen.findByTestId('chosenOption')).toHaveTextContent('Algebra and geometry');
  });
});

describe('<Chat /> date separators', () => {
  // Local wall-clock times, relative to the real today, so the labels hold in any timezone.
  const daysAgo = (days: number, hour: number, minute = 0) => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), now.getDate() - days, hour, minute).toISOString();
  };

  const text = (id: number, insertedAt: string) => ({
    id,
    body: `message ${id}`,
    type: 'text',
    flow: 'outbound',
    inserted_at: insertedAt,
  });

  const separators = () => screen.getAllByTestId('dateSeparator').map((separator) => separator.textContent);

  it('puts one separator above the first message of each day', async () => {
    (connectAndJoin as unknown as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      socket: {},
      channel: { id: 'ch' },
      messages: [
        text(1, daysAgo(1, 9)),
        text(2, daysAgo(1, 23, 59)),
        text(3, daysAgo(0, 0, 1)),
        text(4, daysAgo(0, 0, 2)),
      ],
    });

    await renderChat();

    expect(separators()).toEqual(['Yesterday', 'Today']);
  });

  it('keeps a single separator for a day split across two loaded pages', async () => {
    const page = Array.from({ length: 100 }, (_, i) => text(1000 + i, daysAgo(1, 10, i % 60)));
    (connectAndJoin as unknown as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      socket: {},
      channel: { id: 'ch' },
      messages: page,
    });
    (pushLoadMore as unknown as ReturnType<typeof vi.fn>).mockResolvedValueOnce([
      text(1, daysAgo(9, 8)),
      text(2, daysAgo(1, 7)),
    ]);

    await renderChat();
    expect(separators()).toEqual(['Yesterday']);

    fireEvent.scroll(screen.getByTestId('messageList'));

    await waitFor(() => expect(screen.getAllByTestId('dateSeparator')).toHaveLength(2));
    expect(separators()[1]).toBe('Yesterday');
  });
});
