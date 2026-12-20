/**
 * Copy `text` to the clipboard. Where the Clipboard API is missing or refused (some in-app
 * browsers), falls back to selecting `fallback`'s text and the legacy copy command. Resolves
 * false if neither worked; the text is then left selected, so the phone's own Copy is one tap away.
 */
export const copyText = async (text: string, fallback?: HTMLElement | null): Promise<boolean> => {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // refused: fall through to selecting the text
    }
  }

  if (!fallback) return false;

  // The bubble turns selection off on touch screens, where a long press is the copy gesture.
  fallback.style.userSelect = 'text';
  fallback.style.setProperty('-webkit-user-select', 'text');

  const selection = window.getSelection();
  const range = document.createRange();
  range.selectNodeContents(fallback);
  selection?.removeAllRanges();
  selection?.addRange(range);

  let copied = false;
  try {
    copied = document.execCommand('copy');
  } catch {
    copied = false;
  }

  if (copied) selection?.removeAllRanges();
  return copied;
};
