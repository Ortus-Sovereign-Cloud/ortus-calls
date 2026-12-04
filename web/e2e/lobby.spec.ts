// The lobby before a call: one's own preview, the devices to use
// (remembered in this browser), a microphone level, who is in already, the
// event's time for an event's room, and joining with or without a camera.
import { expect, test, type Page } from "@playwright/test";
import en from "../src/locales/en.js";

/** Pretends others are in the room's call (the lobby reads them from GET /calls/rooms/:room). */
async function othersInside(page: Page, people: { id: string; name: string }[]): Promise<void> {
  await page.route("**/api/v1/calls/rooms/*", async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const response = await route.fetch();
    const body = await response.json();
    const call = body.call ?? {
      id: "fake-call",
      room: body.name,
      startedAt: Date.now() - 60_000,
      sessions: [],
      people: {},
      notes: [],
      actions: [],
    };
    for (const [i, p] of people.entries()) {
      call.sessions.push({
        session: `fake-${i}`,
        user: p.id,
        joinedAt: Date.now(),
        muted: false,
        camera: false,
        screen: null,
        hand: null,
        doc: null,
      });
      call.people[p.id] = { name: p.name };
    }
    await route.fulfill({ response, json: { ...body, call } });
  });
}

/** A calendar is installed, with an event whose call is this room's. */
async function eventFor(page: Page, room: string, summary: string, start: string, end: string): Promise<void> {
  await page.route("**/api/v1/apps", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    body.apps.push({ id: "calendar", group: "plan", path: "/calendar" });
    await route.fulfill({ response, json: body });
  });
  await page.route("**/api/v1/calendar/events?**", (route) =>
    route.fulfill({
      json: {
        events: [
          { summary: "Another meeting", start: Date.parse(start), end: Date.parse(end), call: "/calls?room=elsewhere" },
          { summary, start: Date.parse(start), end: Date.parse(end), call: `/calls?room=${room}` },
        ],
      },
    }),
  );
}

test("the lobby shows one's preview, the devices, a microphone level and who is in", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const room = `lobby-check-${Date.now()}`;
  await othersInside(page, [
    { id: "u-daniel", name: "Daniel Okafor" },
    { id: "u-sofia", name: "Sofia Reyes" },
    { id: "u-anna", name: "Anna Lis" },
  ]);
  await page.goto(`/calls?room=${room}`);
  const lobby = page.locator("ortus-call-lobby");
  await expect(lobby.getByRole("heading", { level: 1, name: `# ${room}` })).toBeVisible();

  // One's own camera, playing, with one's name.
  const preview = lobby.getByLabel(en.cameraPreview);
  await expect(preview).toBeVisible();
  await expect.poll(() => preview.evaluate((v: HTMLVideoElement) => v.videoWidth > 0 && v.readyState >= 2), { timeout: 10_000 }).toBe(true);
  await expect(lobby.getByText("Olena Hrytsenko (you)")).toBeVisible();

  // The microphone's level moves with the (fake) microphone's beeps.
  const meter = lobby.getByRole("meter", { name: en.micLevel });
  await expect(meter).toBeVisible();
  // (The fake microphone beeps briefly: keep the highest value the meter showed.)
  await meter.evaluate((m) => {
    const w = window as unknown as { highest: number };
    w.highest = 0;
    new MutationObserver(() => (w.highest = Math.max(w.highest, Number(m.getAttribute("aria-valuenow"))))).observe(m, { attributes: true });
  });
  await expect.poll(() => page.evaluate(() => (window as unknown as { highest: number }).highest), { timeout: 10_000 }).toBeGreaterThan(0);

  // The devices to use.
  const camera = lobby.getByLabel(en.camera, { exact: true });
  const microphone = lobby.getByLabel(en.microphone, { exact: true });
  await expect(camera).toBeVisible();
  await expect(microphone).toBeVisible();
  expect(await camera.locator("option").count()).toBeGreaterThan(0);
  const mics = await microphone.locator("option").evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value));
  expect(mics.length).toBeGreaterThan(0);

  // Who is in already.
  await expect(lobby.getByText("Daniel, Sofia, and Anna are in")).toBeVisible();

  // The chosen microphone is remembered in this browser.
  const last = mics.at(-1)!;
  await microphone.selectOption(last);
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("ortus.calls.devices") ?? "{}").microphone)).toBe(last);
  const name = await microphone.locator(`option[value="${last}"]`).textContent();
  // (The browser may give the device another id next time: it is found by its name then.)
  await page.reload();
  const again = page.locator("ortus-call-lobby").getByLabel(en.microphone, { exact: true });
  await expect.poll(() => again.evaluate((s: HTMLSelectElement) => s.selectedOptions[0]?.textContent)).toBe(name);

  // The microphone and the camera can be turned off before joining.
  await lobby.getByRole("button", { name: en.cameraOff }).click();
  await expect(lobby.getByRole("img", { name: en.cameraOffPreview })).toBeVisible();
  await lobby.getByRole("button", { name: en.cameraOn }).click();
  await expect(lobby.getByLabel(en.cameraPreview)).toBeVisible();
  await lobby.getByRole("button", { name: en.micOff }).click();
  await expect(lobby.getByRole("button", { name: en.micOn })).toBeVisible();
  expect(errors).toEqual([]);
});

test("Join without camera joins with no video track, and the camera can start later", async ({ page }) => {
  const room = `no-camera-${Date.now()}`;
  await page.goto(`/calls?room=${room}`);
  const call = page.locator("ortus-call");
  await expect(call.getByText(en.nobodyIn)).toBeVisible();
  await call.getByRole("button", { name: en.joinWithoutCamera }).click();
  await expect(call.getByRole("button", { name: en.leave })).toBeVisible();

  const video = () =>
    call.evaluate((el) => {
      const me = el as unknown as { local: MediaStream | null; senders: { camera?: RTCRtpSender } };
      return { local: me.local?.getVideoTracks().length ?? 0, sent: !!me.senders.camera?.track };
    });
  expect(await video()).toEqual({ local: 0, sent: false });
  const mine = call.getByRole("group", { name: "Olena Hrytsenko (you)" });
  await expect(mine).toBeVisible();
  await expect(mine.locator("video")).toHaveCount(0);

  // Turning the camera on later sends it on the same connection.
  await call.getByRole("button", { name: en.cameraOn }).click();
  await expect(call.getByRole("button", { name: en.cameraOff })).toBeVisible();
  expect(await video()).toEqual({ local: 1, sent: true });

  await call.getByRole("button", { name: en.leave }).click();
  await expect(page).toHaveURL(/\/chat\?room=/);
});

test("an event's room shows the event's title and time; Join now joins with the camera", async ({ page }) => {
  const room = `harbour-review-${Date.now()}`;
  await page.clock.setFixedTime(new Date("2026-12-04T14:57:00Z"));
  await eventFor(page, room, "Client review, Harbour Library", "2026-12-04T15:00:00Z", "2026-12-04T15:45:00Z");
  await othersInside(page, [
    { id: "u-daniel", name: "Daniel Okafor" },
    { id: "u-sofia", name: "Sofia Reyes" },
    { id: "u-anna", name: "Anna Lis" },
  ]);
  await page.goto(`/calls?room=${room}`);
  const lobby = page.locator("ortus-call-lobby");
  await expect(lobby.getByRole("heading", { level: 1, name: "Client review, Harbour Library" })).toBeVisible();
  await expect(lobby.getByText("15:00 – 15:45 · starts in 3 minutes")).toBeVisible();
  await expect(lobby.getByText("Daniel, Sofia, and Anna are in")).toBeVisible();
  await expect.poll(() => lobby.getByLabel(en.cameraPreview).evaluate((v: HTMLVideoElement) => v.videoWidth > 0), { timeout: 10_000 }).toBe(true);
  await page.screenshot({ path: "test-results/screens/next-ui-call-lobby.png" });

  await page.unrouteAll({ behavior: "ignoreErrors" });
  await lobby.getByRole("button", { name: en.joinNow }).click();
  const call = page.locator("ortus-call");
  await expect(call.getByRole("button", { name: en.leave })).toBeVisible();
  const sent = await call.evaluate((el) => !!(el as unknown as { senders: { camera?: RTCRtpSender } }).senders.camera?.track);
  expect(sent).toBe(true);
  await call.getByRole("button", { name: en.leave }).click();
});

test("Join now pressed before the camera and microphone are ready waits for them", async ({ page }) => {
  // A slow camera: every request for media takes 1.5 s.
  await page.addInitScript(() => {
    const md = navigator.mediaDevices;
    const real = md.getUserMedia.bind(md);
    md.getUserMedia = (c) => new Promise((resolve) => setTimeout(resolve, 1500)).then(() => real(c));
  });
  await page.goto(`/calls?room=slow-camera-${Date.now()}`);
  const call = page.locator("ortus-call");
  await call.getByRole("button", { name: en.joinNow }).click();
  await expect(call.getByRole("button", { name: en.leave })).toBeVisible({ timeout: 10_000 });
  const media = await call.evaluate((el) => {
    const me = el as unknown as { local: MediaStream | null; senders: { audio?: RTCRtpSender; camera?: RTCRtpSender } };
    return {
      audio: me.local?.getAudioTracks()[0]?.readyState,
      sentAudio: !!me.senders.audio?.track,
      sentCamera: !!me.senders.camera?.track,
    };
  });
  expect(media).toEqual({ audio: "live", sentAudio: true, sentCamera: true });
  await expect(call.getByText(en.noDevices)).toHaveCount(0);

  // Closing a panel puts focus back on the control that opened it.
  await call.getByRole("button", { name: en.notes }).click();
  await call.getByRole("complementary", { name: en.notes }).getByRole("button", { name: en.close }).click();
  await expect(call.getByRole("button", { name: en.notes })).toBeFocused();
  await call.getByRole("button", { name: en.leave }).click();
});
