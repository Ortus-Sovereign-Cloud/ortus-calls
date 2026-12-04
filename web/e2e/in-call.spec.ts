// In a call: the header's timer, the strip of people under the stage
// ("+N more" past six), and the panels beside it: the room's own chat
// (chat's API, mocked here: this test server has no chat), the people
// with their state, and the live notes with actions.
import { expect, test, type Page } from "@playwright/test";
import en from "../src/locales/en.js";

const OTHERS = [
  { id: "u-daniel", name: "Daniel Okafor", hand: true, muted: false },
  { id: "u-sofia", name: "Sofia Reyes", hand: false, muted: true },
  { id: "u-anna", name: "Anna Lis", hand: false, muted: false },
  { id: "u-jonas", name: "Jonas Berg", hand: false, muted: false },
  { id: "u-piotr", name: "Piotr Wójcik", hand: false, muted: false },
  { id: "u-ines", name: "Inês Costa", hand: false, muted: false },
];

/** Others in the call: every answer of the calls API about the call has them too. */
async function othersInside(page: Page): Promise<void> {
  await page.route("**/api/v1/calls/**", async (route) => {
    const response = await route.fetch();
    const body = await response.json().catch(() => null);
    if (!body?.call?.sessions) return route.fulfill({ response });
    for (const [i, p] of OTHERS.entries()) {
      body.call.sessions.push({
        session: `fake-${i}`,
        user: p.id,
        joinedAt: Date.now(),
        muted: p.muted,
        camera: false,
        screen: null,
        hand: p.hand ? Date.now() : null,
        doc: null,
      });
      body.call.people[p.id] = { name: p.name };
    }
    await route.fulfill({ response, json: body });
  });
}

/** The room's chat (chat's API shapes): what is posted is kept, in order. */
async function roomChat(page: Page, room: string): Promise<{ posted: unknown[] }> {
  const posted: unknown[] = [];
  const messages = [
    { id: "$1", sender: "@anna:test", text: "Could the reading room open onto the garden?", at: Date.parse("2026-12-04T15:08:00Z") },
    { id: "$2", sender: "@daniel:test", text: "Yes, option D does that. Showing it now.", at: Date.parse("2026-12-04T15:09:00Z") },
    { id: "$3", sender: "@daniel:test", thread: "$2", text: "A reply in a thread stays in its thread.", at: Date.parse("2026-12-04T15:10:00Z") },
    { id: "$4", sender: "@jonas:test", text: "", deleted: true, at: Date.parse("2026-12-04T15:11:00Z") },
    { id: "$5", sender: "@jonas:test", text: "The span over the garden door needs a deeper beam. I’ll send numbers.", at: Date.parse("2026-12-04T15:12:00Z") },
  ].map((m) => ({ room, seq: 0, user: null, thread: null, deleted: false, reactions: [], ...m }));
  const people: Record<string, { name: string; local: boolean }> = {
    "@anna:test": { name: "Anna Lis", local: true },
    "@daniel:test": { name: "Daniel Okafor", local: true },
    "@jonas:test": { name: "Jonas Berg", local: true },
    "@olena:test": { name: "Olena Hrytsenko", local: true },
  };
  await page.route(`**/api/v1/chat/rooms/${room}/messages`, async (route) => {
    if (route.request().method() === "POST") {
      const body = route.request().postDataJSON() as { text: string };
      posted.push(body);
      messages.push({ ...messages[0]!, id: `$${messages.length + 1}`, sender: "@olena:test", text: body.text, at: Date.parse("2026-12-04T15:14:00Z") });
      return route.fulfill({ json: { id: `$${messages.length}` } });
    }
    await route.fulfill({ json: { messages, people } });
  });
  return { posted };
}

test("in a call: the timer, the strip, and the Chat, People and Notes panels", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const room = `harbour-call-${Date.now()}`;
  await othersInside(page);
  const chat = await roomChat(page, room);
  // An event's room: the calendar names it.
  await page.route("**/api/v1/apps", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    body.apps.push({ id: "calendar", group: "plan", path: "/calendar" });
    await route.fulfill({ response, json: body });
  });
  await page.route("**/api/v1/calendar/events?**", (route) =>
    route.fulfill({
      json: { events: [{ summary: "Client review, Harbour Library", start: Date.now(), end: Date.now() + 2_700_000, call: `/calls?room=${room}` }] },
    }),
  );

  await page.goto(`/calls?room=${room}`);
  const call = page.locator("ortus-call");
  await call.getByRole("button", { name: en.joinNow }).click();
  await expect(call.getByRole("button", { name: en.leave })).toBeVisible();
  await expect(call.getByRole("heading", { level: 1, name: "Client review, Harbour Library" })).toBeVisible();

  // The timer counts from the call's start (the server's startedAt).
  const timer = call.getByRole("timer");
  await expect(timer).toHaveText(/^\d\d:\d\d$/);
  const { call: info } = await (await page.request.get(`/api/v1/calls/rooms/${room}`)).json();
  await page.clock.setFixedTime(info.startedAt + 18 * 60_000 + 42_000);
  await expect(timer).toHaveText("18:42");
  await expect(timer).toHaveAttribute("aria-label", "Time in the call: 18:42");

  // The strip: oneself first, who is muted, a raised hand, and "+2 more" past six.
  const strip = call.getByRole("list", { name: en.participants });
  await expect(strip.getByRole("group", { name: "Olena Hrytsenko (you)" })).toBeVisible();
  await expect(strip.getByRole("group", { name: "Sofia Reyes" })).toContainText(en.muted);
  await expect(strip.getByRole("group", { name: "Daniel Okafor" }).getByRole("img", { name: en.handRaised })).toBeVisible();
  await expect(strip.getByRole("group")).toHaveCount(5);
  await expect(strip.getByRole("button", { name: "People, 7" })).toHaveText("+2 more");
  // The stage shows someone (the last to speak, or the first one in).
  await expect(call.getByRole("region", { name: en.mainStage })).toBeVisible();

  // People: everyone, with their state; "+2 more" opens it too.
  await strip.getByRole("button", { name: "People, 7" }).click();
  const people = call.getByRole("complementary", { name: "People, 7" });
  await expect(people.getByRole("listitem")).toHaveCount(7);
  await expect(people.getByRole("listitem").filter({ hasText: "Inês Costa" })).toBeVisible();
  await expect(people.getByRole("listitem").filter({ hasText: "Daniel Okafor" })).toContainText(en.handRaised);
  await call.getByRole("button", { name: en.mute }).click();
  await expect(people.getByRole("listitem").filter({ hasText: "Olena Hrytsenko (you)" })).toContainText(en.muted);
  await expect(call.getByRole("toolbar", { name: en.callControls }).getByRole("button", { name: "People, 7" })).toHaveAttribute("aria-pressed", "true");
  await people.getByRole("button", { name: en.close }).click();
  await expect(people).toHaveCount(0);

  // Notes: the live notes and actions to tasks, as before.
  await call.getByRole("button", { name: en.notes }).click();
  const notes = call.getByRole("complementary", { name: en.notes });
  await notes.getByLabel(en.addNote).fill("Option D opens the reading room onto the garden.");
  await notes.getByLabel(en.addNote).press("Enter");
  await expect(notes.getByText("Option D opens the reading room onto the garden.")).toBeVisible();
  await expect(notes.getByLabel(en.actionTitle)).toBeVisible();
  await expect(notes.getByLabel(en.whoDoesIt)).toBeVisible();
  await expect(notes.getByLabel(en.dueAt)).toBeVisible();
  await expect(notes.getByRole("button", { name: en.add })).toBeVisible();

  // Chat: the room's own messages (not thread replies, not deleted ones), and a message to everyone.
  await call.getByRole("button", { name: en.chat, exact: true }).click();
  const panel = call.getByRole("complementary", { name: en.chatTitle });
  const log = panel.getByRole("log");
  await expect(log.getByText("Could the reading room open onto the garden?")).toBeVisible();
  await expect(log).toContainText("15:08");
  await expect(log.getByText("A reply in a thread stays in its thread.")).toHaveCount(0);
  await expect(log.locator("p")).toHaveCount(3);
  const field = panel.getByLabel(en.messageEveryoneLabel);
  await expect(field).toHaveAttribute("placeholder", en.messageEveryone);
  await field.fill("I'll check the beam with Jonas.");
  await panel.getByRole("button", { name: en.send }).click();
  await expect(log.getByText("I'll check the beam with Jonas.")).toBeVisible();
  expect(chat.posted).toEqual([{ text: "I'll check the beam with Jonas." }]);
  await expect(field).toHaveValue("");

  await page.screenshot({ path: "test-results/screens/next-ui-call-active.png" });
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await call.getByRole("button", { name: en.leave }).click();
  expect(errors).toEqual([]);
});
