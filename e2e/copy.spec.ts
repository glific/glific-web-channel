import { expect, test, type Page } from "@playwright/test";

import { DARK_ACCENT_ORG, serveBranding } from "./support/branding";
import { seedSession } from "./support/auth";
import { tokenExpiringIn } from "./support/token";
import { mockPhoenix } from "./support/socket";

/**
 * Copying a message — glific#6340.
 *
 * Only Chromium lets a test read the real clipboard, so the page's clipboard is wrapped to record
 * what was written; whether the browser then accepted it is the browser's business.
 */

const REFERENCE = "Your reference is *AB-123*";

const recordClipboard = (page: Page) =>
  page.addInitScript(() => {
    const copied: string[] = [];
    (window as unknown as { __copied: string[] }).__copied = copied;
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: (text: string) => {
          copied.push(text);
          return Promise.resolve();
        },
      },
    });
  });

const copied = (page: Page) =>
  page.evaluate(() => (window as unknown as { __copied: string[] }).__copied);

const openChat = async (page: Page) => {
  await recordClipboard(page);
  await serveBranding(page, DARK_ACCENT_ORG);
  await seedSession(page, tokenExpiringIn(3600), 42);
  await mockPhoenix(page, {
    messages: [
      { id: 1, body: REFERENCE, type: "text", flow: "outbound", inserted_at: new Date().toISOString() },
    ],
  });

  await page.goto("/chat");
  await expect(page.getByTestId("connectionStatus")).toHaveText("online");
  return page.getByText("AB-123").locator("xpath=ancestor::*[@tabindex][1]");
};

test("a long press offers Copy, which copies the message as it was sent", async ({ page, isMobile }) => {
  test.skip(!isMobile, "touch only; desktop is covered below");
  const bubble = await openChat(page);

  // Playwright has no long press, so the pointer events a held finger produces are sent directly.
  await bubble.dispatchEvent("pointerdown", { pointerType: "touch", clientX: 10, clientY: 10, isPrimary: true });
  await page.waitForTimeout(700);
  await bubble.dispatchEvent("pointerup", { pointerType: "touch", clientX: 10, clientY: 10, isPrimary: true });

  await page.getByTestId("copyMessage").tap();

  await expect(page.getByTestId("copyNotice")).toHaveText("Copied");
  expect(await copied(page)).toEqual([REFERENCE]);
});

test("a right-click offers Copy on desktop", async ({ page, isMobile }) => {
  test.skip(isMobile, "desktop only");
  const bubble = await openChat(page);

  await bubble.click({ button: "right" });
  await page.getByTestId("copyMessage").click();

  await expect(page.getByTestId("copyNotice")).toHaveText("Copied");
  expect(await copied(page)).toEqual([REFERENCE]);
});

test("a tap elsewhere closes the menu without copying", async ({ page }) => {
  const bubble = await openChat(page);

  await bubble.click({ button: "right" });
  await expect(page.getByTestId("messageActions")).toBeVisible();
  await page.getByTestId("composerInput").click();

  await expect(page.getByTestId("messageActions")).toBeHidden();
  await expect(page.getByTestId("composerInput")).toBeFocused();
  expect(await copied(page)).toEqual([]);
});
