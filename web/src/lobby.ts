// The lobby before joining a call (CallLobby board): the room's title (and
// its event's time), one's own camera preview, a microphone level, the
// camera, microphone and speaker to use (remembered in this browser), who
// is in already, and Join now or Join without camera. Joining hands the
// preview's stream to the call, so the camera does not start twice.
import { LitElement, LocalizeController, css, customElement, html, me, nothing, property, state } from "ortus-kit";
import { t } from "./i18n.js";
import {
  analyse,
  cameraConstraints,
  canChooseSpeaker,
  loudness,
  microphoneConstraints,
  findDevices,
  saveDevices,
  savedDevices,
  streamOf,
  type Devices,
} from "./media.js";

/** What joining takes: the stream (null without devices) and the choices. */
export interface JoinRequest {
  stream: MediaStream | null;
  muted: boolean;
  devices: Devices;
}

interface Choice {
  id: string;
  label: string;
}

const BARS = 5;

@customElement("ortus-call-lobby")
export class CallLobby extends LitElement {
  static override styles = css`
    :host {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 24px;
      min-block-size: var(--ortus-screen, 100vh);
      padding-block: 24px 40px;
      padding-inline: 32px;
      box-sizing: border-box;
      background: var(--ortus-bg, #0a0b10);
      color: var(--ortus-text, #eceef3);
      font-family: var(--ortus-font, system-ui, sans-serif);
    }
    header,
    .panes {
      inline-size: 100%;
      max-inline-size: 1040px;
    }
    header {
      display: flex;
      align-items: flex-start;
      gap: 12px;
    }
    header a {
      flex: none;
      inline-size: 44px;
      block-size: 44px;
      margin-inline-start: -12px;
      border-radius: 12px;
      display: flex;
      align-items: center;
      justify-content: center;
      color: var(--ortus-text-2, #c3c8d4);
    }
    header a:hover {
      background: var(--ortus-hover, #1e2230);
    }
    header a:dir(rtl) svg {
      transform: scaleX(-1);
    }
    .titles {
      display: flex;
      flex-direction: column;
      gap: 6px;
      min-inline-size: 0;
      padding-block-start: 6px;
    }
    .when {
      font-size: 13px;
      color: var(--ortus-accent-text, #a9b8ff);
    }
    h1 {
      margin: 0;
      font-size: 30px;
      font-weight: 600;
      letter-spacing: -0.02em;
      overflow-wrap: anywhere;
    }
    .panes {
      display: flex;
      flex-wrap: wrap;
      gap: 24px;
    }
    .preview-pane {
      flex: 999 1 520px;
      min-inline-size: 0;
      display: flex;
      flex-direction: column;
      gap: 14px;
    }
    .preview {
      position: relative;
      aspect-ratio: 16 / 10;
      border-radius: 20px;
      background: var(--ortus-surface-3, #161a26);
      border: 1px solid var(--ortus-line, #1e2129);
      overflow: hidden;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .preview video {
      position: absolute;
      inset: 0;
      inline-size: 100%;
      block-size: 100%;
      object-fit: cover;
      transform: scaleX(-1);
    }
    .off {
      display: flex;
    }
    .chip {
      position: absolute;
      inset-block-end: 16px;
      display: flex;
      align-items: center;
      gap: 8px;
      padding-block: 6px;
      padding-inline: 10px;
      border-radius: 8px;
      background: rgba(10, 11, 16, 0.7);
      font-size: 13px;
    }
    .chip.name {
      inset-inline-start: 16px;
      max-inline-size: calc(100% - 140px);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      display: block;
    }
    .chip.level {
      inset-inline-end: 16px;
    }
    [role="meter"] {
      display: flex;
      align-items: flex-end;
      gap: 3px;
      block-size: 16px;
    }
    [role="meter"] span {
      inline-size: 4px;
      border-radius: 2px;
      background: var(--ortus-line-input, #333846);
      transition: background calc(80ms * var(--ortus-motion, 1));
    }
    [role="meter"] span:nth-child(1) {
      block-size: 6px;
    }
    [role="meter"] span:nth-child(2) {
      block-size: 10px;
    }
    [role="meter"] span:nth-child(3) {
      block-size: 14px;
    }
    [role="meter"] span:nth-child(4) {
      block-size: 9px;
    }
    [role="meter"] span:nth-child(5) {
      block-size: 5px;
    }
    [role="meter"] span.on {
      background: var(--ortus-teal, #4fd1c5);
    }
    .toggles {
      display: flex;
      justify-content: center;
      gap: 10px;
    }
    .round {
      inline-size: 48px;
      block-size: 48px;
      border-radius: 50%;
      border: 1px solid var(--ortus-line-input, #333846);
      background: var(--ortus-surface-4, #1a1d29);
      color: var(--ortus-text, #eceef3);
      display: flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      transition: background calc(120ms * var(--ortus-motion, 1));
    }
    .round.is-off {
      background: color-mix(in srgb, var(--ortus-red, #ff7a6e) 22%, transparent);
      border-color: color-mix(in srgb, var(--ortus-red, #ff7a6e) 50%, transparent);
    }
    .side {
      flex: 1 1 340px;
      min-inline-size: 0;
      display: flex;
      flex-direction: column;
      gap: 16px;
    }
    .devices {
      display: flex;
      flex-direction: column;
      gap: 12px;
      padding: 18px;
      border-radius: 16px;
      background: var(--ortus-surface, #11131a);
      border: 1px solid var(--ortus-line, #1e2129);
    }
    label {
      font-size: 13px;
      color: var(--ortus-text-2, #c3c8d4);
    }
    select {
      block-size: 44px;
      min-inline-size: 0;
      padding-inline: 10px;
      border-radius: 10px;
      border: 1px solid var(--ortus-line-input, #333846);
      background: var(--ortus-field, #0e1016);
      color: var(--ortus-text, #eceef3);
      font: 14px var(--ortus-font, system-ui, sans-serif);
    }
    .who {
      display: flex;
      align-items: center;
      gap: 10px;
      font-size: 14px;
      color: var(--ortus-text-2, #c3c8d4);
    }
    .faces {
      display: flex;
    }
    .faces ortus-avatar {
      border: 2px solid var(--ortus-bg, #0a0b10);
    }
    .faces ortus-avatar + ortus-avatar {
      margin-inline-start: -8px;
    }
    .join,
    .plain {
      block-size: 48px;
      border-radius: 12px;
      font: 600 15px var(--ortus-font, system-ui, sans-serif);
      cursor: pointer;
    }
    .join {
      border: 0;
      background: var(--ortus-accent, #8ea2ff);
      color: var(--ortus-bg, #0a0b10);
    }
    .plain {
      border: 1px solid var(--ortus-line-input, #333846);
      background: transparent;
      color: var(--ortus-text, #eceef3);
      font-weight: 500;
    }
    .join:disabled,
    .plain:disabled {
      opacity: 0.6;
      cursor: progress;
    }
    .note {
      margin: 0;
      font-size: 14px;
      color: var(--ortus-text-3, #9198a8);
    }
    .error {
      margin: 0;
      color: #ff9a92;
    }
    button:focus-visible,
    select:focus-visible,
    a:focus-visible {
      outline: 2px solid var(--ortus-accent, #8ea2ff);
      outline-offset: 2px;
    }
    @media (max-width: 720px) {
      :host {
        padding-block: 8px 24px;
        padding-inline: 16px;
        gap: 16px;
      }
      header a {
        margin-inline-start: -8px;
      }
      h1 {
        font-size: 22px;
      }
      .preview-pane,
      .side {
        flex-basis: 100%;
      }
      /* Joining comes first, within reach; the devices after it. */
      .devices {
        order: 1;
      }
      .chip.name {
        inset-inline-start: 10px;
        inset-block-end: 10px;
        max-inline-size: calc(100% - 120px);
      }
      .chip.level {
        inset-inline-end: 10px;
        inset-block-end: 10px;
      }
    }
  `;

  private readonly localize = new LocalizeController(this);
  /** The chat room the call is in. */
  @property() room = "";
  @property() heading = "";
  /** The room's event, when it has one: "15:00 – 15:45 · starts in 3 minutes". */
  @property() when = "";
  /** Who is in the call already. */
  @property({ attribute: false }) inside: { id: string; name: string }[] = [];
  /** The preview starts once the room is known to have calls. */
  @property({ type: Boolean }) ready = false;
  @property({ type: Boolean }) busy = false;
  @property() error = "";
  @property() notice = "";

  @state() private stream: MediaStream | null = null;
  @state() private muted = false;
  @state() private cameraOn = true;
  @state() private noDevices = false;
  @state() private cameras: Choice[] = [];
  @state() private microphones: Choice[] = [];
  @state() private speakers: Choice[] = [];
  @state() private chosen: Devices = savedDevices();
  @state() private myName = "";
  @state() private myId = "";
  /** The stream went to the call: it is not this element's to stop. */
  private handedOff = false;
  /** Getting media (the preview, another camera or microphone): joining waits for it. */
  private work: Promise<void> = Promise.resolve();
  /** Join was pressed: waiting for the media before joining. */
  @state() private waiting = false;
  private started = false;
  private context: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private meterTimer = 0;
  private shownLevel = -1;

  override connectedCallback(): void {
    super.connectedCallback();
    me()
      .then((m) => ((this.myName = m.name), (this.myId = m.id)))
      .catch(() => undefined);
    navigator.mediaDevices?.addEventListener("devicechange", this.listDevices);
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    navigator.mediaDevices?.removeEventListener("devicechange", this.listDevices);
    this.stopMeter();
    if (!this.handedOff) for (const track of this.stream?.getTracks() ?? []) track.stop();
    this.stream = null;
    this.started = false;
  }

  override updated(changed: Map<string, unknown>): void {
    if (this.ready && !this.started) {
      this.started = true;
      this.queue(() => this.startPreview());
    }
    // Joining failed: the call stopped the stream, so start a new preview.
    if (changed.has("busy") && !this.busy && this.handedOff) {
      this.handedOff = false;
      this.stream = null;
      this.cameraOn = true;
      this.queue(() => this.startPreview());
    }
  }

  /** One media request at a time, in order. */
  private queue(job: () => Promise<void>): void {
    this.work = this.work.then(job, job).catch(() => undefined);
  }

  private async startPreview(): Promise<void> {
    this.chosen = await findDevices(this.chosen);
    const { camera, microphone } = this.chosen;
    // The remembered devices, else the default ones (a remembered one may
    // be unplugged), else the microphone alone, else nothing.
    const tries: MediaStreamConstraints[] = [
      { audio: microphoneConstraints(microphone), video: cameraConstraints(camera) },
      { audio: true, video: cameraConstraints("") },
      { audio: microphoneConstraints(microphone) },
      { audio: true },
    ];
    let stream: MediaStream | null = null;
    for (const constraints of tries) {
      try {
        stream = await navigator.mediaDevices.getUserMedia(constraints);
        break;
      } catch {
        // The next way.
      }
    }
    if (stream && !stream.getVideoTracks().length) this.cameraOn = false;
    if (!this.isConnected || this.handedOff) {
      for (const track of stream?.getTracks() ?? []) track.stop();
      return;
    }
    this.stream = stream;
    this.noDevices = !stream;
    for (const track of stream?.getAudioTracks() ?? []) track.enabled = !this.muted;
    this.startMeter();
    await this.listDevices();
  }

  /** The devices there are (with names once the browser allows them). */
  private readonly listDevices = async (): Promise<void> => {
    const all = await navigator.mediaDevices?.enumerateDevices().catch(() => []);
    if (!all) return;
    const of = (kind: MediaDeviceKind, name: string): Choice[] =>
      all.filter((d) => d.kind === kind && d.deviceId).map((d, i) => ({ id: d.deviceId, label: d.label || `${name} ${i + 1}` }));
    this.cameras = of("videoinput", t(this.localize, "camera"));
    this.microphones = of("audioinput", t(this.localize, "microphone"));
    this.speakers = canChooseSpeaker ? of("audiooutput", t(this.localize, "speaker")) : [];
    // What is in use is what the selects show (a remembered device may be gone).
    const video = this.stream?.getVideoTracks()[0]?.getSettings().deviceId;
    const audio = this.stream?.getAudioTracks()[0]?.getSettings().deviceId;
    this.chosen = {
      camera: video ?? (this.cameras.some((c) => c.id === this.chosen.camera) ? this.chosen.camera : ""),
      microphone: audio ?? (this.microphones.some((c) => c.id === this.chosen.microphone) ? this.chosen.microphone : ""),
      speaker: this.speakers.some((c) => c.id === this.chosen.speaker) ? this.chosen.speaker : "",
    };
  };

  private startMeter(): void {
    this.stopMeter();
    if (!this.stream?.getAudioTracks().length) return;
    this.context = new AudioContext();
    this.analyser = analyse(this.context, this.stream);
    this.meterTimer = window.setInterval(() => this.showLevel(), 100);
  }

  private stopMeter(): void {
    clearInterval(this.meterTimer);
    this.meterTimer = 0;
    this.analyser = null;
    void this.context?.close().catch(() => undefined);
    this.context = null;
  }

  /**
   * The meter's bars follow the microphone. It is written to the page
   * directly (no render ten times a second), and its value changes in
   * steps, so a screen reader reads it when asked, not all the time.
   */
  private showLevel(): void {
    const meter = this.renderRoot.querySelector<HTMLElement>('[role="meter"]');
    if (!meter) return;
    const heard = this.analyser && !this.muted ? loudness(this.analyser) : 0;
    // Loudness grows slowly with the voice: the bars follow its square root.
    const level = heard < 1 ? 0 : Math.min(BARS, Math.max(1, Math.round(Math.sqrt(heard / 16) * BARS)));
    if (level === this.shownLevel) return;
    this.shownLevel = level;
    meter.querySelectorAll("span").forEach((bar, i) => bar.classList.toggle("on", i < level));
    meter.setAttribute("aria-valuenow", String(level * 20));
  }

  private toggleMicrophone(): void {
    this.muted = !this.muted;
    for (const track of this.stream?.getAudioTracks() ?? []) track.enabled = !this.muted;
  }

  private async toggleCamera(): Promise<void> {
    if (this.cameraOn) {
      this.dropVideo();
      this.cameraOn = false;
      return;
    }
    this.cameraOn = true;
    this.queue(() => this.useCamera(this.chosen.camera));
  }

  /** The camera is off: its light goes out too. */
  private dropVideo(): void {
    for (const track of this.stream?.getVideoTracks() ?? []) {
      track.stop();
      this.stream?.removeTrack(track);
    }
    this.requestUpdate();
  }

  private async useCamera(device: string): Promise<void> {
    this.dropVideo();
    try {
      const got = await navigator.mediaDevices.getUserMedia({ video: cameraConstraints(device) });
      const track = got.getVideoTracks()[0]!;
      if (!this.cameraOn || this.handedOff || !this.isConnected) {
        track.stop();
        return;
      }
      if (this.stream) this.stream.addTrack(track);
      else this.stream = got;
      this.requestUpdate();
    } catch {
      this.cameraOn = false;
    }
  }

  private async useMicrophone(device: string): Promise<void> {
    try {
      const got = await navigator.mediaDevices.getUserMedia({ audio: microphoneConstraints(device) });
      const track = got.getAudioTracks()[0]!;
      // The stream went to the call meanwhile: it is not ours to change.
      if (this.handedOff || !this.isConnected) {
        track.stop();
        return;
      }
      for (const old of this.stream?.getAudioTracks() ?? []) {
        old.stop();
        this.stream?.removeTrack(old);
      }
      track.enabled = !this.muted;
      if (this.stream) this.stream.addTrack(track);
      else this.stream = got;
      this.noDevices = false;
      this.startMeter();
    } catch {
      // The old microphone stays.
    }
  }

  private choose(kind: keyof Devices, e: Event): void {
    const id = (e.target as HTMLSelectElement).value;
    this.chosen = { ...this.chosen, [kind]: id };
    const list = kind === "camera" ? this.cameras : kind === "microphone" ? this.microphones : this.speakers;
    saveDevices(this.chosen, { [kind]: list.find((c) => c.id === id)?.label ?? "" });
    if (kind === "camera" && this.cameraOn) this.queue(() => this.useCamera(id));
    if (kind === "microphone") this.queue(() => this.useMicrophone(id));
  }

  private async join(withCamera: boolean): Promise<void> {
    if (this.waiting || this.handedOff) return;
    // The preview's camera and microphone may still be on their way.
    this.waiting = true;
    await this.work;
    this.waiting = false;
    if (!this.isConnected) return;
    if (!withCamera) {
      this.dropVideo();
      this.cameraOn = false;
    }
    saveDevices(this.chosen);
    this.stopMeter();
    this.handedOff = true;
    const detail: JoinRequest = { stream: this.stream, muted: this.muted, devices: this.chosen };
    this.dispatchEvent(new CustomEvent<JoinRequest>("join", { detail }));
  }

  /** "Daniel, Sofia and Anna are in" (first names; past three, "and 2 others"). */
  private whoIsIn(): string {
    const firsts = this.inside.map((p) => p.name.split(/\s+/)[0] || p.name);
    const shown = firsts.length > 3 ? [...firsts.slice(0, 2), t(this.localize, "othersCount", { count: firsts.length - 2 })] : firsts;
    const names = new Intl.ListFormat(this.localize.lang, { style: "long", type: "conjunction" }).format(shown);
    return t(this.localize, "alreadyIn", { count: this.inside.length, names });
  }

  private select(id: string, kind: keyof Devices, label: string, choices: Choice[]) {
    return html`<label for=${id}>${label}</label>
      <select id=${id} @change=${(e: Event) => this.choose(kind, e)}>
        ${choices.map((c) => html`<option value=${c.id} ?selected=${c.id === this.chosen[kind]}>${c.label}</option>`)}
      </select>`;
  }

  override render() {
    const video = this.stream?.getVideoTracks()[0];
    const you = t(this.localize, "youSuffix", { name: this.myName || t(this.localize, "you") });
    return html`
      <header>
        <a href=${`/chat?room=${encodeURIComponent(this.room)}`} aria-label=${t(this.localize, "backToChannel")}
          ><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
            <path d="M15 18l-6-6 6-6" /></svg
        ></a>
        <div class="titles">
          ${this.when ? html`<span class="when">${this.when}</span>` : nothing}
          <h1 dir="auto">${this.heading}</h1>
        </div>
      </header>
      ${
        this.ready
          ? html`<div class="panes">
              <section class="preview-pane" aria-label=${t(this.localize, "preview")}>
                <div class="preview">
                  ${
                    video && this.cameraOn
                      ? html`<video autoplay playsinline muted aria-label=${t(this.localize, "cameraPreview")} .srcObject=${streamOf(video)}></video>`
                      : html`<span class="off" role="img" aria-label=${t(this.localize, "cameraOffPreview")}
                          ><ortus-avatar size="120" radius="60" .name=${this.myName} .user=${this.myId}></ortus-avatar
                        ></span>`
                  }
                  <span class="chip name" dir="auto">${you}</span>
                  <span class="chip level">
                    <svg
                      width="14"
                      height="14"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="2"
                      stroke-linecap="round"
                      aria-hidden="true"
                    >
                      <rect x="9" y="3" width="6" height="11" rx="3" />
                      <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
                    </svg>
                    <span role="meter" aria-label=${t(this.localize, "micLevel")} aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"
                      ><span></span><span></span><span></span><span></span><span></span
                    ></span>
                  </span>
                </div>
                <div class="toggles">
                  <button
                    class="round ${this.muted ? "is-off" : ""}"
                    aria-label=${t(this.localize, this.muted ? "micOn" : "micOff")}
                    title=${t(this.localize, this.muted ? "micOn" : "micOff")}
                    ?disabled=${!this.stream?.getAudioTracks().length}
                    @click=${this.toggleMicrophone}
                  >
                    ${this.muted ? icons.micOff : icons.mic}
                  </button>
                  <button
                    class="round ${this.cameraOn ? "" : "is-off"}"
                    aria-label=${t(this.localize, this.cameraOn ? "cameraOff" : "cameraOn")}
                    title=${t(this.localize, this.cameraOn ? "cameraOff" : "cameraOn")}
                    @click=${this.toggleCamera}
                  >
                    ${this.cameraOn ? icons.camera : icons.cameraOff}
                  </button>
                </div>
              </section>
              <section class="side" aria-label=${t(this.localize, "devicesAndJoining")}>
                <div class="devices">
                  ${this.cameras.length ? this.select("camera", "camera", t(this.localize, "camera"), this.cameras) : nothing}
                  ${this.microphones.length ? this.select("microphone", "microphone", t(this.localize, "microphone"), this.microphones) : nothing}
                  ${this.speakers.length ? this.select("speaker", "speaker", t(this.localize, "speaker"), this.speakers) : nothing}
                  ${this.noDevices ? html`<p class="note">${t(this.localize, "lobbyNoDevices")}</p>` : nothing}
                </div>
                <div class="who">
                  ${
                    this.inside.length
                      ? html`<span class="faces" aria-hidden="true">
                            ${this.inside.slice(0, 4).map((p) => html`<ortus-avatar size="32" radius="16" .name=${p.name} .user=${p.id}></ortus-avatar>`)}
                          </span>
                          <span>${this.whoIsIn()}</span>`
                      : html`<span>${t(this.localize, "nobodyIn")}</span>`
                  }
                </div>
                ${this.error ? html`<p class="error" role="alert">${this.error}</p>` : nothing}
                <button class="join" ?disabled=${this.busy || this.waiting} @click=${() => this.join(true)}>
                  ${this.busy || this.waiting ? t(this.localize, "joining") : t(this.localize, "joinNow")}
                </button>
                <button class="plain" ?disabled=${this.busy || this.waiting} @click=${() => this.join(false)}>${t(this.localize, "joinWithoutCamera")}</button>
              </section>
            </div>`
          : html`<div class="panes">
              ${this.error ? html`<p class="error" role="alert">${this.error}</p>` : nothing}
              ${this.notice ? html`<p class="note">${this.notice}</p>` : nothing}
            </div>`
      }
    `;
  }
}

/** The controls' icons (shared with the call). */
export const icons = {
  mic: html`<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
    <rect x="9" y="3" width="6" height="11" rx="3" />
    <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
  </svg>`,
  micOff: html`<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
    <path d="M15 10V6a3 3 0 0 0-5.7-1.3M9 9v2a3 3 0 0 0 5 2.2M5 11a7 7 0 0 0 11.5 5.4M19 11a7 7 0 0 1-.4 2.3M12 18v3M3 3l18 18" />
  </svg>`,
  camera: html`<svg
    width="20"
    height="20"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <rect x="3" y="6" width="13" height="12" rx="2" />
    <path d="M16 10l5-3v10l-5-3" />
  </svg>`,
  cameraOff: html`<svg
    width="20"
    height="20"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path d="M16 16v1a1 1 0 0 1-1 1H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h1M10 6h5a1 1 0 0 1 1 1v3l5-3v10M3 3l18 18" />
  </svg>`,
  screen: html`<svg
    width="20"
    height="20"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <rect x="3" y="4" width="18" height="12" rx="2" />
    <path d="M8 20h8M12 16v4M12 13V7M9 10l3-3 3 3" />
  </svg>`,
  hand: html`<svg
    width="20"
    height="20"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path d="M18 11V6a2 2 0 0 0-4 0v5M14 10V4a2 2 0 0 0-4 0v6M10 10.5V6a2 2 0 0 0-4 0v8" />
    <path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15" />
  </svg>`,
  chat: html`<svg
    width="20"
    height="20"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z" />
  </svg>`,
  people: html`<svg
    width="20"
    height="20"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <circle cx="9" cy="8" r="3.5" />
    <path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M18 14a6.5 6.5 0 0 1 3.5 6" />
  </svg>`,
  notes: html`<svg
    width="20"
    height="20"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z" />
    <path d="M14 3v6h6M8 13h8M8 17h5" />
  </svg>`,
  send: html`<svg
    width="18"
    height="18"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path d="M4 12l16-8-6 16-2-7z" />
  </svg>`,
  close: html`<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
    <path d="M6 6l12 12M18 6L6 18" />
  </svg>`,
};

declare global {
  interface HTMLElementTagNameMap {
    "ortus-call-lobby": CallLobby;
  }
}
