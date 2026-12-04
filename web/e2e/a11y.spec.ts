// WCAG 2.2 AA with axe on this app's screens: desktop and phone, light
// and dark. The page's CSP forbids inline scripts; the test bypasses it
// to put axe in.
import { expect, test } from "@playwright/test";
import en from "../src/locales/en.js";
import { axe } from "./axe.js";

test.use({ bypassCSP: true });

const PAGES = ["/calls"];

for (const [name, size] of [["desktop", { width: 1440, height: 900 }], ["phone", { width: 390, height: 844 }]] as const) {
  for (const scheme of ["light", "dark"] as const) {
    test(`the calls screens pass axe: ${name}, ${scheme}`, async ({ page }) => {
      await page.setViewportSize(size);
      await page.emulateMedia({ colorScheme: scheme });
      const failures: string[] = [];
      for (const path of PAGES) {
        await page.goto(path);
        // Live streams keep the network busy: wait for the screen instead.
        await page.locator("main#content > *").first().waitFor();
        await page.waitForTimeout(1000);
        failures.push(...(await axe(page)).map((f) => `${path}: ${f}`));
      }
      expect(failures).toEqual([]);
    });

    test(`the lobby and a call with each panel pass axe: ${name}, ${scheme}`, async ({ page }) => {
      await page.setViewportSize(size);
      await page.emulateMedia({ colorScheme: scheme });
      const room = `a11y-${name}-${scheme}-${Date.now()}`;
      // The room's chat (not in this test server): one message.
      await page.route(`**/api/v1/chat/rooms/${room}/messages`, (route) =>
        route.fulfill({ json: { messages: [{ id: "$1", sender: "@anna:test", text: "Hello everyone.", at: Date.now(), thread: null, deleted: false }], people: { "@anna:test": { name: "Anna Lis" } } } }),
      );
      const failures: string[] = [];
      await page.goto(`/calls?room=${room}`);
      const call = page.locator("ortus-call");
      await call.getByRole("meter").waitFor();
      await call.getByRole("combobox").first().waitFor();
      failures.push(...(await axe(page)).map((f) => `lobby: ${f}`));
      await call.getByRole("button", { name: en.joinNow }).click();
      await call.getByRole("button", { name: en.leave }).waitFor();
      await call.getByRole("timer").waitFor();
      failures.push(...(await axe(page)).map((f) => `call: ${f}`));
      for (const [panel, heading] of [[en.chat, en.chatTitle], [en.peopleCount.replace("{count}", "1"), en.peopleCount.replace("{count}", "1")], [en.notes, en.notes]]) {
        await call.getByRole("toolbar").getByRole("button", { name: panel, exact: true }).click();
        await call.getByRole("complementary", { name: heading }).waitFor();
        if (panel === en.chat) await call.getByText("Hello everyone.").waitFor();
        failures.push(...(await axe(page)).map((f) => `${panel} panel: ${f}`));
      }
      await call.getByRole("button", { name: en.leave }).click();
      expect(failures).toEqual([]);
    });
  }
}
