// The call screen (WebCall board): a room's call with tiles for everyone
// in it (video, or initials when the camera is off), who speaks, a raised
// hand, mute; the shared screen in the main area; controls to mute, turn
// the camera off, share the screen, raise a hand and leave.
//
// Media: one RTCPeerConnection to the call's media node. The first offer
// carries three sending transceivers (microphone, camera, screen), so
// sharing the screen later is a track swap, never a new negotiation; the
// media node offers each other person's tracks over a data channel, and
// this side answers. Remote tracks arrive with the sender's session as
// their stream id and the sender's own mid as their track id.
import { ApiError, LitElement, LocalizeController, call, css, customElement, html, nothing, state, type TemplateResult } from "ortus-kit";
import "./chat.js";
import { t } from "./i18n.js";
import { icons, type JoinRequest } from "./lobby.js";
import { SPEAKING, analyse, cameraConstraints, canChooseSpeaker, clock, loudness, streamOf, timeOfDay, type Devices } from "./media.js";

interface SessionInfo {
  session: string;
  user: string;
  joinedAt: number;
  muted: boolean;
  camera: boolean;
  screen: string | null;
  hand: number | null;
  doc: string | null;
}

interface Note {
  id: string;
  user: string;
  text: string;
  at: number;
}

interface ActionItem {
  id: string;
  title: string;
  assignee: string;
  due: number | null;
  path: string;
}

interface CallInfo {
  id: string;
  room: string;
  startedAt: number;
  sessions: SessionInfo[];
  people: Record<string, { name: string }>;
  notes: Note[];
  actions: ActionItem[];
}

interface Remote {
  stream: MediaStream;
  /** By the sender's own mid. */
  tracks: Map<string, MediaStreamTrack>;
}

/** An event of the calendar whose call is this room's. */
interface RoomEvent {
  summary: string;
  start: number;
  end: number | null;
  call?: string | null;
  cancelled?: boolean;
}

/** One of six tones for a person's initials, the same each time (classes t0–t5). */
function tone(text: string): string {
  let h = 0;
  for (const c of text) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return `t${h % 6}`;
}


@customElement("ortus-call")
export class WebCall extends LitElement {
  static override styles = css`
    :host {
      display: block;
      color: var(--ortus-text, #eceef3);
      font-size: 15px;
    }
    /* In a call the room takes the whole screen it gets: the stage, the
       people under it and the controls, with a panel beside them. */
    .call {
      display: grid;
      grid-template-columns: minmax(0, 1fr);
      grid-template-rows: auto minmax(0, 1fr) auto auto auto;
      grid-template-areas: "head" "stage" "strip" "msg" "controls";
      gap: 12px;
      block-size: var(--ortus-screen, 100vh);
      padding: 16px;
      box-sizing: border-box;
      background: var(--ortus-bg-rail, #07080c);
    }
    .call.with-panel {
      grid-template-columns: minmax(0, 1fr) minmax(300px, 380px);
      grid-template-areas: "head panel" "stage panel" "strip panel" "msg panel" "controls panel";
    }
    header {
      grid-area: head;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 12px;
      min-inline-size: 0;
    }
    header a {
      flex: none;
      inline-size: 40px;
      block-size: 40px;
      margin-inline-start: -8px;
      border-radius: 12px;
      display: flex;
      align-items: center;
      justify-content: center;
      color: inherit;
    }
    header a:hover {
      background: var(--ortus-hover, #1e2230);
    }
    header a:dir(rtl) svg {
      transform: scaleX(-1);
    }
    h1 {
      margin: 0;
      min-inline-size: 0;
      font-size: 17px;
      font-weight: 600;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .timer {
      font-size: 13px;
      color: var(--ortus-text-2, #c3c8d4);
      font-variant-numeric: tabular-nums;
    }
    .count {
      margin-inline-start: auto;
      font-size: 13px;
      color: var(--ortus-text-3, #9198a8);
    }
    section.stage {
      grid-area: stage;
      position: relative;
      min-inline-size: 0;
      min-block-size: 0;
      border-radius: 16px;
      background: var(--ortus-surface, #11131a);
      border: 1px solid var(--ortus-line, #1e2129);
      overflow: hidden;
      display: flex;
      flex-direction: column;
    }
    .stage-body {
      flex: 1;
      min-block-size: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 12px;
    }
    .stage-body video {
      max-inline-size: 100%;
      max-block-size: 100%;
      border-radius: 12px;
      background: #000;
    }
    .stage-body video.camera {
      inline-size: 100%;
      block-size: 100%;
      object-fit: contain;
      background: transparent;
    }
    .stage-label {
      position: absolute;
      inset-block-start: 12px;
      inset-inline-start: 12px;
      z-index: 1;
      max-inline-size: calc(100% - 24px);
      padding-block: 6px;
      padding-inline: 10px;
      box-sizing: border-box;
      border-radius: 8px;
      background: rgba(10, 11, 16, 0.78);
      font-size: 13px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .stage-doc {
      flex: 1;
      min-block-size: 0;
      overflow: auto;
      display: flex;
      padding-block-start: 48px;
    }
    .stage-doc ortus-docs-editor {
      flex: 1;
    }
    ul.strip {
      grid-area: strip;
      display: grid;
      grid-template-columns: repeat(6, minmax(0, 1fr));
      gap: 10px;
      margin: 0;
      padding: 0;
      list-style: none;
    }
    .tile,
    .more {
      position: relative;
      box-sizing: border-box;
      block-size: 96px;
      border-radius: 12px;
      background: var(--ortus-surface-3, #161a26);
      border: 1px solid var(--ortus-line, #1e2129);
      overflow: hidden;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 6px;
    }
    .tile.speaking {
      border: 2px solid var(--ortus-teal, #4fd1c5);
    }
    .tile video {
      position: absolute;
      inset: 0;
      inline-size: 100%;
      block-size: 100%;
      object-fit: cover;
    }
    .tile.video .label {
      position: absolute;
      inset-block-end: 6px;
      inset-inline: 8px;
      padding-block: 2px;
      padding-inline: 6px;
      border-radius: 6px;
      background: rgba(10, 11, 16, 0.72);
    }
    .avatar {
      --avatar-bg: #a9b6ff;
      --avatar-fg: #0a0b10;
    }
    .avatar.t1 {
      --avatar-bg: #f5b57a;
    }
    .avatar.t2 {
      --avatar-bg: #6fe0d5;
    }
    .avatar.t3 {
      --avatar-bg: #c6f06b;
    }
    .avatar.t4 {
      --avatar-bg: #ff9a92;
    }
    .avatar.t5 {
      --avatar-bg: #dde3f8;
    }
    .label {
      display: flex;
      flex-direction: column;
      align-items: center;
      max-inline-size: calc(100% - 16px);
      font-size: 12px;
      line-height: 1.3;
    }
    .label .name {
      max-inline-size: 100%;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .label .state {
      display: flex;
      align-items: center;
      gap: 4px;
      color: var(--ortus-text-2, #c3c8d4);
    }
    .hand {
      position: absolute;
      inset-block-start: 6px;
      inset-inline-end: 6px;
      inline-size: 26px;
      block-size: 26px;
      border-radius: 8px;
      background: #f5b57a;
      color: #0a0b10;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .more {
      inline-size: 100%;
      color: inherit;
      font: 600 14px var(--ortus-font, system-ui, sans-serif);
      cursor: pointer;
    }
    .msg {
      grid-area: msg;
      display: flex;
      flex-direction: column;
      gap: 4px;
    }
    .msg:empty {
      display: none;
    }
    .controls {
      grid-area: controls;
      justify-self: center;
      display: flex;
      flex-wrap: wrap;
      justify-content: center;
      gap: 8px;
      max-inline-size: 100%;
      box-sizing: border-box;
      padding: 10px;
      border-radius: 22px;
      background: var(--ortus-glass, rgba(28, 31, 44, 0.72));
      border: 1px solid var(--ortus-glass-line, rgba(255, 255, 255, 0.08));
      box-shadow: var(--ortus-glass-shadow, inset 0 1px 0 rgba(255, 255, 255, 0.07), 0 16px 40px rgba(0, 0, 0, 0.5));
      backdrop-filter: blur(16px);
    }
    .controls button {
      position: relative;
      min-inline-size: 48px;
      block-size: 48px;
      padding-inline: 12px;
      border-radius: 14px;
      border: 0;
      background: #262a36;
      color: inherit;
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      font: 500 14px var(--ortus-font, system-ui, sans-serif);
      cursor: pointer;
      transition: background calc(120ms * var(--ortus-motion, 1));
    }
    .controls button:hover {
      background: #2f3442;
    }
    .controls button[aria-pressed="true"],
    .controls button.on {
      background: var(--ortus-accent-soft, rgba(142, 162, 255, 0.2));
      color: #dfe5ff;
    }
    .controls button.is-off {
      background: color-mix(in srgb, var(--ortus-red, #ff7a6e) 22%, #262a36);
    }
    .controls button.leave {
      padding-inline: 18px;
      background: var(--ortus-red, #ff7a6e);
      color: #1a0705;
      font-weight: 600;
    }
    .controls .badge {
      font-size: 13px;
      font-variant-numeric: tabular-nums;
    }
    button:focus-visible,
    a:focus-visible,
    .input:focus-visible {
      outline: 2px solid var(--ortus-accent, #8ea2ff);
      outline-offset: 2px;
    }
    aside.panel {
      grid-area: panel;
      margin-block: -16px;
      margin-inline-end: -16px;
      min-block-size: 0;
      background: var(--ortus-surface-sunk, #0f1117);
      border-inline-start: 1px solid var(--ortus-line-soft, #1a1c24);
      display: flex;
      flex-direction: column;
    }
    .panel-head {
      display: flex;
      align-items: center;
      gap: 8px;
      padding-block: 10px 6px;
      padding-inline: 18px 8px;
    }
    .panel-head h2 {
      flex: 1;
      margin: 0;
      font-size: 15px;
      font-weight: 600;
    }
    .panel-head button {
      inline-size: 44px;
      block-size: 44px;
      border-radius: 10px;
      border: 0;
      background: none;
      color: var(--ortus-text-2, #c3c8d4);
      display: flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
    }
    .panel-head button:hover {
      background: var(--ortus-hover, #1e2230);
    }
    ul.people {
      margin: 0;
      padding-block: 0 12px;
      padding-inline: 10px;
      list-style: none;
      overflow-y: auto;
    }
    ul.people li {
      display: flex;
      align-items: center;
      gap: 10px;
      min-block-size: 48px;
      padding-inline: 8px;
      border-radius: 10px;
    }
    ul.people .who {
      flex: 1;
      min-inline-size: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      font-size: 14px;
    }
    ul.people .flags {
      display: flex;
      flex-wrap: wrap;
      justify-content: flex-end;
      gap: 4px;
    }
    ul.people .flag {
      padding-block: 2px;
      padding-inline: 8px;
      border-radius: 999px;
      background: #1e2230;
      color: var(--ortus-text-2, #c3c8d4);
      font-size: 12px;
    }
    ul.people .flag.hand {
      position: static;
      inline-size: auto;
      block-size: auto;
      background: #f5b57a;
      color: #0a0b10;
    }
    .note {
      margin: 0;
      color: var(--ortus-text-3, #9198a8);
      font-size: 14px;
    }
    .error {
      margin: 0;
      color: #ff9a92;
    }
    audio {
      display: none;
    }
    .notes {
      flex: 1;
      min-block-size: 0;
      overflow-y: auto;
      padding-block: 0 18px;
      padding-inline: 18px;
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    .notes h3 {
      margin: 0;
      font-size: 13px;
      font-weight: 600;
      color: var(--ortus-accent, #8ea2ff);
    }
    .lines p {
      margin: 0 0 8px;
      font-size: 14px;
      line-height: 1.5;
      color: #c3c8d4;
    }
    .lines strong {
      color: var(--ortus-text, #eceef3);
    }
    .input {
      inline-size: 100%;
      min-block-size: 40px;
      box-sizing: border-box;
      padding-block: 8px;
      padding-inline: 10px;
      border-radius: 10px;
      border: 1px solid var(--ortus-line-input, #333846);
      background: var(--ortus-field, #0d0f15);
      color: inherit;
      font: inherit;
      font-size: 14px;
    }
    .actions {
      padding-block: 14px;
      padding-inline: 16px;
      border-radius: 14px;
      background: #161922;
      font-size: 14px;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .actions .label {
      display: block;
      font-size: 13px;
      font-weight: 500;
      color: var(--ortus-text-3, #9198a8);
    }
    .actions a {
      color: inherit;
      text-decoration: none;
    }
    form.action {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 6px;
    }
    form.action .input:first-child {
      grid-column: 1 / -1;
    }
    form.action .add {
      grid-column: 1 / -1;
      block-size: 40px;
      border-radius: 10px;
      border: 0;
      background: #1e2230;
      color: inherit;
      cursor: pointer;
    }
    dialog {
      position: fixed;
      inset-block-start: 30%;
      display: grid;
      gap: 8px;
      min-inline-size: 320px;
      padding: 20px;
      border-radius: 18px;
      border: 1px solid #2a2e3a;
      background: #171a23;
      color: inherit;
    }
    dialog h2 {
      margin: 0 0 6px;
      font-size: 16px;
    }
    dialog button {
      block-size: 40px;
      border-radius: 12px;
      border: 0;
      background: #1e2230;
      color: inherit;
      text-align: start;
      padding-inline: 14px;
      cursor: pointer;
    }
    dialog .cancel {
      background: none;
      color: var(--ortus-text-3, #9198a8);
    }
    /* A phone: the call fills the screen above the shell's bar, the
       controls at the bottom within reach; a panel takes the place of the
       stage and the people while it is open. */
    @media (max-width: 720px) {
      .call,
      .call.with-panel {
        gap: 8px;
        padding-block: 4px 8px;
        padding-inline: 12px;
      }
      .call {
        grid-template-rows: auto minmax(160px, 1fr) auto auto auto;
      }
      .call.with-panel {
        grid-template-columns: minmax(0, 1fr);
        grid-template-rows: auto minmax(0, 1fr) auto auto;
        grid-template-areas: "head" "panel" "msg" "controls";
      }
      .call.with-panel section.stage,
      .call.with-panel ul.strip {
        display: none;
      }
      header {
        flex-wrap: nowrap;
        gap: 8px;
      }
      header a {
        inline-size: 44px;
        block-size: 44px;
      }
      h1 {
        flex: 1;
      }
      .count {
        display: none;
      }
      ul.strip {
        grid-template-columns: repeat(3, minmax(0, 1fr));
        gap: 8px;
      }
      .tile,
      .more {
        block-size: 80px;
      }
      aside.panel {
        margin: 0;
        border: 1px solid var(--ortus-line, #1e2129);
        border-radius: 16px;
      }
      .controls {
        justify-self: stretch;
        gap: 6px;
        padding: 6px;
        border-radius: 20px;
      }
      .controls button {
        min-inline-size: 44px;
        block-size: 44px;
        padding-inline: 8px;
      }
      .controls button.leave {
        flex: 1 1 auto;
      }
      .input {
        min-block-size: 44px;
      }
      form.action .add,
      dialog button {
        block-size: 44px;
      }
      dialog {
        min-inline-size: min(320px, calc(100vw - 16px));
        max-inline-size: calc(100vw - 16px);
        box-sizing: border-box;
      }
    }
  `;

  private localize = new LocalizeController(this);
  @state() private room = "";
  @state() private name = "";
  @state() private kind = "";
  /** The room is known (its first answer came). */
  @state() private known = false;
  @state() private event: RoomEvent | null = null;
  /** The panel beside the stage. */
  @state() private panel: "chat" | "people" | "notes" | null = null;
  /** Who spoke last (the stage shows them when nothing is shared). */
  @state() private lastSpeaker = "";
  /** The devices chosen in the lobby. */
  private devices: Devices = { camera: "", microphone: "", speaker: "" };
  @state() private info: CallInfo | null = null;
  /** An end-to-end room: calls are not end to end yet, so none there. */
  @state() private sealed = false;
  @state() private session = "";
  @state() private joining = false;
  @state() private error = "";
  @state() private muted = false;
  @state() private camera = true;
  @state() private sharing = false;
  @state() private hand = false;
  @state() private noDevices = false;
  @state() private speaking = new Set<string>();
  @state() private version = 0;
  /** Docs installed (a document can be presented), and its element loaded. */
  @state() private docsInstalled = false;
  @state() private docsReady = false;
  @state() private choosing: { id: string; name: string }[] | null = null;
  /** What had focus before the "present what" dialog opened. */
  private opener: HTMLElement | null = null;

  override updated(): void {
    this.tick();
    // The call plays on the speaker chosen in the lobby, where the browser can.
    if (canChooseSpeaker && this.devices.speaker) {
      for (const a of this.renderRoot.querySelectorAll("audio")) {
        const el = a as HTMLAudioElement & { sinkId: string; setSinkId(id: string): Promise<void> };
        if (el.sinkId !== this.devices.speaker) void el.setSinkId(this.devices.speaker).catch(() => undefined);
      }
    }
    // The dialog opens as a modal: focus moves into it and Escape closes
    // it; once it is gone, focus goes back to the button that opened it.
    const d = this.renderRoot.querySelector<HTMLDialogElement>("dialog.modal");
    if (d && !d.open) {
      let a = document.activeElement;
      while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement;
      this.opener = a instanceof HTMLElement ? a : null;
      d.showModal();
    } else if (!d && this.opener) {
      const back = this.opener;
      this.opener = null;
      if (back.isConnected) back.focus();
    }
  }
  private pc: RTCPeerConnection | null = null;
  private channel: RTCDataChannel | null = null;
  private local: MediaStream | null = null;
  private screenStream: MediaStream | null = null;
  private senders: { audio?: RTCRtpSender; camera?: RTCRtpSender; screen?: RTCRtpTransceiver } = {};
  private remotes = new Map<string, Remote>();
  private timers: number[] = [];
  private audio: AudioContext | null = null;
  private meters = new Map<string, AnalyserNode>();

  override connectedCallback(): void {
    super.connectedCallback();
    this.room = new URLSearchParams(location.search).get("room") ?? "";
    void this.load();
    this.timers.push(window.setInterval(() => void this.load(), 3000));
    this.timers.push(window.setInterval(this.tick, 1000));
    call<{ apps: { id: string }[] }>("GET", "/apps")
      .then((r) => {
        this.docsInstalled = r.apps.some((a) => a.id === "docs");
        if (r.apps.some((a) => a.id === "calendar")) void this.findEvent();
      })
      .catch(() => undefined);
    window.addEventListener("pagehide", this.gone);
    window.addEventListener("pageshow", this.back);
  }

  /**
   * The page is closed or reloaded: its place in the call ends now, not
   * when its heartbeat runs out (else the person shows twice on return).
   */
  private readonly gone = (): void => {
    if (!this.session) return;
    void fetch(`/api/v1/calls/sessions/${encodeURIComponent(this.session)}/leave`, {
      method: "POST",
      headers: { "X-Requested-With": "ortus", Accept: "application/json" },
      keepalive: true,
    }).catch(() => undefined);
    this.session = "";
  };

  /** Back from the browser's page cache: its place ended, so join again. */
  private readonly back = (event: PageTransitionEvent): void => {
    if (event.persisted) location.reload();
  };

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    window.removeEventListener("pagehide", this.gone);
    window.removeEventListener("pageshow", this.back);
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
    this.hangUp();
  }

  /** The call's elapsed time, written straight to the header each second. */
  private readonly tick = (): void => {
    const el = this.renderRoot?.querySelector<HTMLElement>(".timer");
    if (!el || !this.info) return;
    const text = clock(Date.now() - this.info.startedAt);
    if (el.textContent === text) return;
    el.textContent = text;
    el.setAttribute("aria-label", t(this.localize, "elapsed", { time: text }));
  };

  /**
   * The event this room is the call of (the calendar makes a private room
   * for an event with a call): its title and time, for the lobby. The
   * calendar may be off or fail; then the room's name is enough.
   */
  private async findEvent(): Promise<void> {
    const now = Date.now();
    const r = await call<{ events: RoomEvent[] }>("GET", `/calendar/events?from=${now - 12 * 3_600_000}&to=${now + 12 * 3_600_000}`).catch(() => null);
    const ours = new Set([`/calls?room=${this.room}`, `/calls?room=${encodeURIComponent(this.room)}`]);
    const found = (r?.events ?? []).filter((e) => e.call && ours.has(e.call) && !e.cancelled).sort((a, b) => Math.abs(a.start - now) - Math.abs(b.start - now))[0];
    if (found) this.event = found;
  }

  private async load(): Promise<void> {
    if (!this.room) return;
    // An answer to a poll sent before joining knows nothing of the session.
    const asked = this.session;
    try {
      const r = await call<{ call: CallInfo | null; name: string; kind?: string; encrypted: boolean }>("GET", `/calls/rooms/${encodeURIComponent(this.room)}`);
      if (this.session !== asked) return;
      this.name = r.name;
      this.kind = r.kind ?? "";
      this.known = true;
      this.sealed = r.encrypted;
      this.info = r.call;
      if (this.session && (!r.call || !r.call.sessions.some((s) => s.session === this.session))) {
        // Our part ended (the media node went, or we were away too long).
        this.hangUp();
      }
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) {
        this.error = t(this.localize, "notFound");
        this.known = false;
      } else this.error = String(e);
    }
  }

  /** Joins with what the lobby chose: its stream (camera or not), muted or not. */
  private async join(e: CustomEvent<JoinRequest>): Promise<void> {
    this.joining = true;
    this.error = "";
    const { stream, muted, devices } = e.detail;
    this.local = stream;
    this.devices = devices;
    this.muted = muted;
    this.camera = !!stream?.getVideoTracks().length;
    this.noDevices = !stream;
    try {
      const r = await call<{ call: CallInfo; session: string; ice_servers?: RTCIceServer[] }>("POST", `/calls/rooms/${encodeURIComponent(this.room)}/join`);
      this.session = r.session;
      this.info = r.call;
      await this.connect(r.ice_servers ?? []);
      this.watch("me", this.local);
      await this.report();
      this.timers.push(window.setInterval(() => void this.report(), 10_000));
    } catch (e) {
      this.error = e instanceof ApiError ? e.message : String(e);
      this.hangUp();
    } finally {
      this.joining = false;
    }
  }

  /**
   * The connection to the media node: directly, or through its TURN relay
   * (`iceServers`) where only web ports get through. `?ice=relay` in the
   * address uses the relay only (to check it works).
   */
  private async connect(iceServers: RTCIceServer[]): Promise<void> {
    const relayOnly = new URLSearchParams(location.search).get("ice") === "relay" && iceServers.length > 0;
    const pc = new RTCPeerConnection({ iceServers, iceTransportPolicy: relayOnly ? "relay" : "all" });
    this.pc = pc;
    const channel = pc.createDataChannel("signalling");
    this.channel = channel;
    channel.onmessage = (e) => this.onPart(String(e.data));
    const audio = this.local?.getAudioTracks()[0] ?? null;
    const video = this.local?.getVideoTracks()[0] ?? null;
    this.senders.audio = pc.addTransceiver(audio ?? "audio", { direction: "sendonly", streams: this.local ? [this.local] : [] }).sender;
    this.senders.camera = pc.addTransceiver(video ?? "video", { direction: "sendonly", streams: this.local ? [this.local] : [] }).sender;
    this.senders.screen = pc.addTransceiver(this.screenStream?.getVideoTracks()[0] ?? "video", { direction: "sendonly" });
    pc.ontrack = (e) => this.track(e);
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "connected" && this.pc === pc) this.error = "";
      if (pc.connectionState !== "failed" || this.pc !== pc) return;
      // The network changed: a new connection on the same session (the
      // node replaces the old one), the same tracks.
      this.error = t(this.localize, "reconnecting");
      window.setTimeout(() => {
        if (this.pc !== pc || !this.session) return;
        pc.close();
        this.connect(iceServers).catch(() => undefined);
      }, 1000);
    };
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    const r = await call<{ answer: RTCSessionDescriptionInit }>("POST", `/calls/sessions/${encodeURIComponent(this.session)}/offer`, { offer: { type: "offer", sdp: offer.sdp } });
    await pc.setRemoteDescription(r.answer);
  }

  /** Parts of a message from the media node (session descriptions come
   * in parts of at most 16 KB). */
  private parts: { id: string; got: string[] } | null = null;
  /** Offers are taken one at a time. */
  private signalling: Promise<void> = Promise.resolve();

  private onPart(raw: string): void {
    let part: { id?: string; part?: number; of?: number; data?: string };
    try {
      part = JSON.parse(raw) as typeof part;
    } catch {
      return;
    }
    const { id, part: i, of, data } = part;
    if (typeof id !== "string" || typeof i !== "number" || typeof of !== "number" || typeof data !== "string" || of < 1 || of > 64 || i >= of) return;
    if (!this.parts || this.parts.id !== id || this.parts.got.length !== of) this.parts = { id, got: new Array<string>(of).fill("") };
    this.parts.got[i] = data;
    if (this.parts.got.some((x) => x === "")) return;
    const whole = this.parts.got.join("");
    this.parts = null;
    this.signalling = this.signalling.then(() => this.signal(whole)).catch(() => undefined);
  }

  private sendParts(text: string): void {
    const id = Math.random().toString(36).slice(2, 10);
    const size = 16 * 1024;
    const of = Math.max(1, Math.ceil(text.length / size));
    for (let i = 0; i < of; i++) this.channel?.send(JSON.stringify({ id, part: i, of, data: text.slice(i * size, (i + 1) * size) }));
  }

  /** The media node offers others' tracks (or stops them); we answer. */
  private async signal(data: string): Promise<void> {
    const pc = this.pc;
    if (!pc) return;
    const msg = JSON.parse(data) as RTCSessionDescriptionInit & { n?: number };
    if (msg.type !== "offer") return;
    await pc.setRemoteDescription({ type: "offer", sdp: msg.sdp });
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    // The offer's number goes back with the answer.
    this.sendParts(JSON.stringify({ type: "answer", sdp: answer.sdp, n: msg.n }));
  }

  private track(e: RTCTrackEvent): void {
    const session = e.streams[0]?.id;
    if (!session) return;
    const remote = this.remotes.get(session) ?? { stream: new MediaStream(), tracks: new Map() };
    remote.tracks.set(e.track.id, e.track);
    remote.stream.addTrack(e.track);
    this.remotes.set(session, remote);
    if (e.track.kind === "audio") this.watch(session, new MediaStream([e.track]));
    e.track.onended = () => {
      remote.tracks.delete(e.track.id);
      this.version++;
    };
    this.version++;
  }

  /** Who speaks: the loudness of each person's audio. */
  private watch(who: string, stream: MediaStream | null): void {
    if (!stream?.getAudioTracks().length) return;
    this.audio ??= new AudioContext();
    const analyser = analyse(this.audio, stream);
    if (!analyser) return;
    this.meters.set(who, analyser);
    if (this.meters.size === 1) {
      this.timers.push(
        window.setInterval(() => {
          const now = new Set<string>();
          for (const [k, a] of this.meters) if (loudness(a) > SPEAKING) now.add(k);
          if ([...now].join() !== [...this.speaking].join()) this.speaking = now;
          const other = [...now].find((k) => k !== "me");
          if (other && other !== this.lastSpeaker) this.lastSpeaker = other;
        }, 250),
      );
    }
  }

  /** Says what this side shows (and that it is still here). */
  private async report(extra: Record<string, unknown> = {}): Promise<void> {
    if (!this.session) return;
    const screen = this.sharing ? (this.senders.screen?.mid ?? null) : null;
    const r = await call<{ call: CallInfo }>("POST", `/calls/sessions/${encodeURIComponent(this.session)}/state`, { muted: this.muted, camera: this.camera, hand: this.hand, screen, ...extra }).catch(() => null);
    if (r) this.info = r.call;
  }

  /** "Share screen": the screen, or (with Docs) a document to present. */
  private async share(): Promise<void> {
    if (this.sharing || this.mine()?.doc) {
      if (this.sharing) await this.stopScreen();
      else await this.report({ doc: null });
      return;
    }
    if (!this.docsInstalled) {
      await this.toggleScreen();
      return;
    }
    const r = await call<{ items: { id: string; name: string; mime: string }[] }>("GET", "/drive/items").catch(() => ({ items: [] }));
    this.choosing = r.items.filter((i) => i.mime === "application/vnd.ortus.doc");
  }

  private async present(doc: string): Promise<void> {
    this.choosing = null;
    if (this.sharing) await this.stopScreen();
    await this.report({ doc });
  }

  /** What arrives: per sender, how many tracks carry media (for checks
   * and a load test). */
  async stats(): Promise<{ senders: number; flowing: number }> {
    const report = await this.pc?.getStats();
    let flowing = 0;
    report?.forEach((r: { type?: string; bytesReceived?: number }) => {
      if (r.type === "inbound-rtp" && (r.bytesReceived ?? 0) > 0) flowing++;
    });
    return { senders: this.remotes.size, flowing };
  }

  private mine(): SessionInfo | undefined {
    return this.info?.sessions.find((s) => s.session === this.session);
  }

  private loadDocs(): void {
    if (this.docsReady) return;
    const url = "/assets/apps/docs/app.js";
    void import(/* @vite-ignore */ url).then(() => (this.docsReady = true)).catch(() => undefined);
  }

  private async addNote(e: Event): Promise<void> {
    e.preventDefault();
    const field = (e.target as HTMLFormElement).elements.namedItem("note") as HTMLInputElement;
    const text = field.value.trim();
    if (!text) return;
    const r = await call<{ call: CallInfo }>("POST", `/calls/sessions/${encodeURIComponent(this.session)}/notes`, { text }).catch((err) => ((this.error = String(err)), null));
    if (r) {
      this.info = r.call;
      field.value = "";
    }
  }

  private async addAction(e: Event): Promise<void> {
    e.preventDefault();
    const form = e.target as HTMLFormElement;
    const title = (form.elements.namedItem("title") as HTMLInputElement).value.trim();
    const assignee = (form.elements.namedItem("assignee") as HTMLSelectElement).value;
    const time = (form.elements.namedItem("due") as HTMLInputElement).value;
    if (!title || !assignee) return;
    let due: number | null = null;
    if (time) {
      const [h, m] = time.split(":").map(Number);
      const d = new Date();
      d.setHours(h ?? 0, m ?? 0, 0, 0);
      due = d.getTime();
    }
    try {
      const r = await call<{ call: CallInfo }>("POST", `/calls/sessions/${encodeURIComponent(this.session)}/actions`, { title, assignee, due });
      this.info = r.call;
      form.reset();
    } catch (err) {
      this.error = err instanceof ApiError ? err.message : String(err);
    }
  }

  private toggleMute(): void {
    this.muted = !this.muted;
    for (const t of this.local?.getAudioTracks() ?? []) t.enabled = !this.muted;
    void this.report();
  }

  private async toggleCamera(): Promise<void> {
    const tracks = this.local?.getVideoTracks() ?? [];
    if (!this.camera && !tracks.length) {
      // Joined without a camera: start it now, on the same sender (no new
      // negotiation, as with the screen).
      try {
        const got = await navigator.mediaDevices.getUserMedia({ video: cameraConstraints(this.devices.camera) });
        const track = got.getVideoTracks()[0]!;
        if (!this.session) {
          track.stop();
          return;
        }
        if (this.local) this.local.addTrack(track);
        else this.local = got;
        await this.senders.camera?.replaceTrack(track);
      } catch {
        return;
      }
    }
    this.camera = !this.camera;
    for (const t of this.local?.getVideoTracks() ?? []) t.enabled = this.camera;
    void this.report();
  }

  private async toggleScreen(): Promise<void> {
    if (this.sharing) {
      await this.stopScreen();
      return;
    }
    try {
      this.screenStream = await navigator.mediaDevices.getDisplayMedia({ video: true });
    } catch {
      return;
    }
    const track = this.screenStream.getVideoTracks()[0]!;
    track.onended = () => void this.stopScreen();
    await this.senders.screen?.sender.replaceTrack(track);
    this.sharing = true;
    await this.report();
  }

  private async stopScreen(): Promise<void> {
    for (const t of this.screenStream?.getTracks() ?? []) t.stop();
    this.screenStream = null;
    await this.senders.screen?.sender.replaceTrack(null);
    this.sharing = false;
    await this.report();
  }

  private toggleHand(): void {
    this.hand = !this.hand;
    void this.report();
  }

  private async leave(): Promise<void> {
    if (this.session) await call("POST", `/calls/sessions/${encodeURIComponent(this.session)}/leave`).catch(() => undefined);
    this.hangUp();
    location.assign(`/chat?room=${encodeURIComponent(this.room)}`);
  }

  private hangUp(): void {
    for (const t of [...(this.local?.getTracks() ?? []), ...(this.screenStream?.getTracks() ?? [])]) t.stop();
    this.pc?.close();
    this.pc = null;
    this.channel = null;
    this.session = "";
    this.local = null;
    this.screenStream = null;
    this.sharing = false;
    this.remotes.clear();
    this.meters.clear();
    void this.audio?.close();
    this.audio = null;
  }

  private nameOf(s: SessionInfo): string {
    if (s.session === this.session) return t(this.localize, "you");
    return this.info?.people[s.user]?.name ?? "";
  }

  /** A person's name as the strip and the panels show it: "Olena Hrytsenko (you)". */
  private shownName(s: SessionInfo): string {
    const name = this.info?.people[s.user]?.name ?? "";
    return s.session === this.session ? t(this.localize, "youSuffix", { name: name || t(this.localize, "you") }) : name;
  }

  /** The camera's track: the video track that is not the screen. */
  private cameraOf(s: SessionInfo): MediaStreamTrack | undefined {
    if (s.session === this.session) return this.local?.getVideoTracks()[0];
    return [...(this.remotes.get(s.session)?.tracks.entries() ?? [])].find(([mid, t]) => t.kind === "video" && mid !== s.screen)?.[1];
  }

  private isSpeaking(s: SessionInfo): boolean {
    return this.speaking.has(s.session === this.session ? "me" : s.session) && !s.muted;
  }

  private tile(s: SessionInfo): TemplateResult {
    const track = s.camera ? this.cameraOf(s) : undefined;
    const speaking = this.isSpeaking(s);
    const full = this.shownName(s);
    // Short in the strip: "Olena (you)".
    const own = this.info?.people[s.user]?.name ?? "";
    const label = s.session === this.session && own ? t(this.localize, "youSuffix", { name: own.split(/\s+/)[0] || own }) : full;
    return html`<li>
      <div class="tile ${speaking ? "speaking" : ""} ${track ? "video" : ""}" role="group" aria-label=${full}>
        ${track
          ? html`<video autoplay playsinline muted .srcObject=${streamOf(track)}></video>`
          : html`<ortus-avatar class="avatar ${tone(full)}" aria-hidden="true" size="40" radius="20" .name=${this.info?.people[s.user]?.name ?? full} .user=${s.user}></ortus-avatar>`}
        <span class="label">
          <span class="name" dir="auto">${label}</span>
          ${s.muted
            ? html`<span class="state">${icons.micOff}${t(this.localize, "muted")}</span>`
            : speaking
              ? html`<span class="state">${t(this.localize, "speaking")}</span>`
              : nothing}
        </span>
        ${s.hand ? html`<span class="hand" role="img" aria-label=${t(this.localize, "handRaised")}>${icons.hand}</span>` : nothing}
      </div>
    </li>`;
  }

  /** The strip under the stage: oneself first, at most six places ("+3 more" opens People). */
  private strip(sessions: SessionInfo[]): TemplateResult {
    const mine = sessions.filter((s) => s.session === this.session);
    const ordered = [...mine, ...sessions.filter((s) => s.session !== this.session)];
    const shown = ordered.length > 6 ? ordered.slice(0, 5) : ordered;
    const rest = ordered.length - shown.length;
    return html`<ul class="strip" aria-label=${t(this.localize, "participants")}>
      ${shown.map((s) => this.tile(s))}
      ${rest > 0
        ? html`<li><button class="more" aria-label=${t(this.localize, "peopleCount", { count: ordered.length })} @click=${() => (this.panel = "people")}>${t(this.localize, "moreCount", { count: rest })}</button></li>`
        : nothing}
    </ul>`;
  }

  /** Who the stage shows when nothing is shared: the last one to speak (oneself when alone). */
  private speakerOnStage(sessions: SessionInfo[]): SessionInfo | undefined {
    const others = sessions.filter((s) => s.session !== this.session);
    return others.find((s) => s.session === this.lastSpeaker) ?? others[0] ?? sessions.find((s) => s.session === this.session);
  }

  private stage(): TemplateResult {
    const presentingDoc = this.info?.sessions.find((s) => s.doc);
    if (presentingDoc?.doc) {
      this.loadDocs();
      const mine = presentingDoc.session === this.session;
      return html`<span class="stage-label">${t(this.localize, "presenting", { who: mine ? t(this.localize, "you") : this.nameOf(presentingDoc) })}</span>
        <div class="stage-doc">${this.docsReady ? html`<ortus-docs-editor embedded doc=${presentingDoc.doc}></ortus-docs-editor>` : nothing}</div>`;
    }
    const presenter = this.info?.sessions.find((s) => s.screen);
    if (presenter) {
      const mine = presenter.session === this.session;
      const track = mine ? this.screenStream?.getVideoTracks()[0] : this.remotes.get(presenter.session)?.tracks.get(presenter.screen!);
      return html`<span class="stage-label">${t(this.localize, "presenting", { who: mine ? t(this.localize, "you") : this.nameOf(presenter) })}</span>
        <div class="stage-body">${track ? html`<video class="screen" autoplay playsinline muted .srcObject=${streamOf(track)}></video>` : nothing}</div>`;
    }
    const speaker = this.speakerOnStage(this.info?.sessions ?? []);
    if (!speaker) return html`<div class="stage-body"></div>`;
    const track = speaker.camera ? this.cameraOf(speaker) : undefined;
    const name = this.shownName(speaker);
    return html`<span class="stage-label" dir="auto">${name}</span>
      <div class="stage-body">
        ${track
          ? html`<video class="camera" autoplay playsinline muted .srcObject=${streamOf(track)}></video>`
          : html`<ortus-avatar class="avatar ${tone(name)}" aria-hidden="true" size="120" radius="60" .name=${this.info?.people[speaker.user]?.name ?? name} .user=${speaker.user}></ortus-avatar>`}
      </div>`;
  }

  private notesPanel(): TemplateResult {
    const info = this.info;
    if (!info) return html``;
    const name = (user: string): string => info.people[user]?.name ?? "";
    const when = (ms: number): string => timeOfDay(ms, document.documentElement.lang);
    return html`<section class="notes" aria-label=${t(this.localize, "liveNotes")}>
      <h3>${t(this.localize, "liveNotes")}</h3>
      <div class="lines">${info.notes.map((n) => html`<p><strong>${name(n.user)}:</strong> ${n.text}</p>`)}</div>
      <form @submit=${this.addNote}><input class="input" name="note" aria-label=${t(this.localize, "addNote")} placeholder=${t(this.localize, "addNote")} maxlength="1000" /></form>
      <div class="actions">
        <span class="label">${t(this.localize, "actionItems")}</span>
        ${info.actions.map((a) => html`<a href=${a.path}>• ${a.title} — ${name(a.assignee)}${a.due ? `, ${when(a.due)}` : ""}</a>`)}
        <form class="action" @submit=${this.addAction}>
          <input class="input" name="title" aria-label=${t(this.localize, "actionTitle")} placeholder=${t(this.localize, "actionTitle")} maxlength="300" />
          <select class="input" name="assignee" aria-label=${t(this.localize, "whoDoesIt")}>
            ${[...new Set(info.sessions.map((s) => s.user))].map((u) => html`<option value=${u}>${name(u)}</option>`)}
          </select>
          <input class="input" type="time" name="due" aria-label=${t(this.localize, "dueAt")} />
          <button class="add">${t(this.localize, "add")}</button>
        </form>
      </div>
    </section>`;
  }

  private peoplePanel(sessions: SessionInfo[]): TemplateResult {
    return html`<ul class="people">
      ${sessions.map((s) => {
        const full = this.shownName(s);
        return html`<li>
          <ortus-avatar class="avatar ${tone(full)}" aria-hidden="true" size="32" radius="16" .name=${this.info?.people[s.user]?.name ?? full} .user=${s.user}></ortus-avatar>
          <span class="who" dir="auto">${full}</span>
          <span class="flags">
            ${s.hand ? html`<span class="flag hand">${t(this.localize, "handRaised")}</span>` : nothing}
            ${this.isSpeaking(s) ? html`<span class="flag">${t(this.localize, "speaking")}</span>` : nothing}
            ${s.muted ? html`<span class="flag">${t(this.localize, "muted")}</span>` : nothing}
            ${s.camera ? nothing : html`<span class="flag">${t(this.localize, "cameraOffState")}</span>`}
          </span>
        </li>`;
      })}
    </ul>`;
  }

  private panelView(sessions: SessionInfo[]): TemplateResult {
    const panel = this.panel!;
    const heading = panel === "chat" ? t(this.localize, "chatTitle") : panel === "people" ? t(this.localize, "peopleCount", { count: sessions.length }) : t(this.localize, "notes");
    return html`<aside class="panel" aria-labelledby="panel-heading">
      <div class="panel-head">
        <h2 id="panel-heading">${heading}</h2>
        <button aria-label=${t(this.localize, "close")} title=${t(this.localize, "close")} @click=${this.closePanel}>${icons.close}</button>
      </div>
      ${panel === "chat" ? html`<ortus-call-chat .room=${this.room}></ortus-call-chat>` : panel === "people" ? this.peoplePanel(sessions) : this.notesPanel()}
    </aside>`;
  }

  /** Closing a panel: focus goes back to the control that opens it. */
  private async closePanel(): Promise<void> {
    const panel = this.panel;
    this.panel = null;
    await this.updateComplete;
    this.renderRoot.querySelector<HTMLElement>(`.controls [data-panel="${panel}"]`)?.focus();
  }

  private openPanel(panel: "chat" | "people" | "notes"): void {
    this.panel = this.panel === panel ? null : panel;
  }

  /** The room's name as its people know it (an event's room by the event's title). */
  private heading(): string {
    if (this.event) return this.event.summary;
    return this.kind === "channel" ? `# ${this.name}` : this.name;
  }

  /** "15:00 – 15:45 · starts in 3 minutes", for an event's room. */
  private whenLine(): string {
    const e = this.event;
    if (!e) return "";
    const lang = this.localize.lang;
    const span = e.end ? `${timeOfDay(e.start, lang)} – ${timeOfDay(e.end, lang)}` : timeOfDay(e.start, lang);
    const minutes = Math.round((e.start - Date.now()) / 60_000);
    const rtf = new Intl.RelativeTimeFormat(lang, { numeric: "auto" });
    const relative = Math.abs(minutes) >= 60 ? rtf.format(Math.round(minutes / 60), "hour") : rtf.format(minutes, "minute");
    return `${span} · ${t(this.localize, minutes > 0 ? "startsIn" : "startedAgo", { when: relative })}`;
  }

  override render(): TemplateResult {
    void this.version;
    const sessions = this.info?.sessions ?? [];
    if (!this.session) {
      const inside = [...new Map(sessions.map((s) => [s.user, { id: s.user, name: this.info?.people[s.user]?.name ?? "" }])).values()];
      return html`<ortus-call-lobby
        .room=${this.room}
        .heading=${this.heading()}
        .when=${this.whenLine()}
        .inside=${inside}
        .ready=${this.known && !this.sealed}
        .busy=${this.joining}
        .error=${this.error}
        .notice=${this.sealed ? t(this.localize, "notInSealed") : ""}
        @join=${this.join}
      ></ortus-call-lobby>`;
    }
    const audios = [...this.remotes.entries()].flatMap(([session, r]) => [...r.tracks.values()].filter((t) => t.kind === "audio").map((t) => html`<audio autoplay .srcObject=${streamOf(t)} data-session=${session}></audio>`));
    const sharing = this.sharing || !!this.mine()?.doc;
    const presenting = sessions.find((s) => s.doc || s.screen);
    return html`<div class="call ${this.panel ? "with-panel" : ""}">
        <header>
          <a href=${`/chat?room=${encodeURIComponent(this.room)}`} aria-label=${t(this.localize, "backToChannel")}><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M15 18l-6-6 6-6" /></svg></a>
          <h1 dir="auto">${this.heading()}</h1>
          <span class="timer" role="timer"></span>
          ${sessions.length ? html`<span class="count">${t(this.localize, "inCall", { count: sessions.length })}</span>` : nothing}
        </header>
        <section class="stage" aria-label=${presenting ? t(this.localize, "presenting", { who: presenting.session === this.session ? t(this.localize, "you") : this.nameOf(presenting) }) : t(this.localize, "mainStage")}>${this.stage()}</section>
        ${this.strip(sessions)}
        <div class="msg">${this.noDevices ? html`<p class="note">${t(this.localize, "noDevices")}</p>` : nothing}${this.error ? html`<p class="error" role="alert">${this.error}</p>` : nothing}</div>
        <div class="controls" role="toolbar" aria-label=${t(this.localize, "callControls")}>
          <!-- The label says what a press does; no pressed state on top of it. -->
          <button class=${this.muted ? "is-off" : ""} aria-label=${t(this.localize, this.muted ? "unmute" : "mute")} title=${t(this.localize, this.muted ? "unmute" : "mute")} @click=${this.toggleMute}>${this.muted ? icons.micOff : icons.mic}</button>
          <button class=${this.camera ? "" : "is-off"} aria-label=${t(this.localize, this.camera ? "cameraOff" : "cameraOn")} title=${t(this.localize, this.camera ? "cameraOff" : "cameraOn")} @click=${this.toggleCamera}>${this.camera ? icons.camera : icons.cameraOff}</button>
          <button aria-pressed=${sharing ? "true" : "false"} aria-label=${t(this.localize, this.sharing ? "stopSharing" : this.mine()?.doc ? "stopPresenting" : "shareScreen")} title=${t(this.localize, this.sharing ? "stopSharing" : this.mine()?.doc ? "stopPresenting" : "shareScreen")} @click=${this.share}>${icons.screen}</button>
          <button class=${this.hand ? "on" : ""} aria-label=${t(this.localize, this.hand ? "lowerHand" : "raiseHand")} title=${t(this.localize, this.hand ? "lowerHand" : "raiseHand")} @click=${this.toggleHand}>${icons.hand}</button>
          <button aria-pressed=${this.panel === "chat" ? "true" : "false"} aria-label=${t(this.localize, "chat")} title=${t(this.localize, "chat")} data-panel="chat" @click=${() => this.openPanel("chat")}>${icons.chat}</button>
          <button aria-pressed=${this.panel === "people" ? "true" : "false"} aria-label=${t(this.localize, "peopleCount", { count: sessions.length })} title=${t(this.localize, "people")} data-panel="people" @click=${() => this.openPanel("people")}>${icons.people}<span class="badge" aria-hidden="true">${sessions.length}</span></button>
          <button aria-pressed=${this.panel === "notes" ? "true" : "false"} aria-label=${t(this.localize, "notes")} title=${t(this.localize, "notes")} data-panel="notes" @click=${() => this.openPanel("notes")}>${icons.notes}</button>
          <button class="leave" @click=${this.leave}>${t(this.localize, "leave")}</button>
        </div>
        ${this.panel ? this.panelView(sessions) : nothing}
      </div>
      ${audios}
      ${this.choosing
        ? html`<dialog class="modal" aria-label=${t(this.localize, "presentWhat")} @close=${() => (this.choosing = null)}>
            <h2>${t(this.localize, "presentWhat")}</h2>
            <button class="choice" @click=${() => ((this.choosing = null), void this.toggleScreen())}>${t(this.localize, "yourScreen")}</button>
            ${this.choosing.map((d) => html`<button class="choice" @click=${() => this.present(d.id)}>${d.name}</button>`)}
            <button class="cancel" @click=${() => (this.choosing = null)}>${t(this.localize, "cancel")}</button>
          </dialog>`
        : nothing}`;
  }
}
