import { expect, test, type Page } from "@playwright/test";

import { DARK_ACCENT_ORG, serveBranding } from "./support/branding";
import { seedSession } from "./support/auth";
import { tokenExpiringIn } from "./support/token";
import { mockPhoenix } from "./support/socket";

/**
 * Date separators between messages — glific#6341.
 *
 * The phone's clock, timezone and language are fixed, so each label is known: the separators are
 * worked out in the contact's local day, not the server's UTC one.
 */

test.use({ locale: "en-GB", timezoneId: "Asia/Kolkata" });

// 09:30 on Thursday 10 December 2026 in India.
const NOW = new Date("2026-12-10T04:00:00Z");

const text = (id: number, insertedAt: string) => ({
  id,
  body: `message ${id}`,
  type: "text",
  flow: "outbound",
  inserted_at: insertedAt,
});

const HISTORY = [
  text(1, "2025-10-28T06:00:00Z"), // 28 Oct last year
  text(2, "2026-10-28T06:00:00Z"), // Wed 28 Oct
  text(3, "2026-12-09T18:00:00Z"), // 23:30 on the 9th in India
  text(4, "2026-12-09T18:45:00Z"), // 00:15 on the 10th in India, still the 9th in UTC
];

const openChat = async (page: Page) => {
  await page.clock.install({ time: NOW });
  await serveBranding(page, DARK_ACCENT_ORG);
  await seedSession(page, tokenExpiringIn(3 * 24 * 3600), 42);
  await mockPhoenix(page, { messages: HISTORY });

  await page.goto("/chat");
  await expect(page.getByTestId("connectionStatus")).toHaveText("online");
};

test("labels each day once, in the contact's own timezone", async ({ page }) => {
  await openChat(page);

  await expect(page.getByTestId("dateSeparator")).toHaveText([
    "28 Oct 2025",
    "Wed 28 Oct",
    "Yesterday",
    "Today",
  ]);
});

test("moves Today to Yesterday at midnight without a reload", async ({ page }) => {
  await openChat(page);

  // Past midnight in India.
  await page.clock.fastForward("15:00:00");

  await expect(page.getByTestId("dateSeparator")).toHaveText([
    "28 Oct 2025",
    "Wed 28 Oct",
    "Wed 9 Dec",
    "Yesterday",
  ]);
});
