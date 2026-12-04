// The Chat panel of a call: the room's own chat (a call belongs to a chat
// room), read and written through chat's API while the panel is open.
import { LitElement, LocalizeController, call, css, customElement, html, nothing, property, state } from "ortus-kit";
import { t } from "./i18n.js";
import { icons } from "./lobby.js";
import { timeOfDay } from "./media.js";

interface Message {
  id: string;
  sender: string;
  user?: string | null;
  thread?: string | null;
  text: string;
  at: number;
  deleted?: boolean;
}

interface Page {
  messages: Message[];
  people: Record<string, { name: string }>;
}

@customElement("ortus-call-chat")
export class CallChat extends LitElement {
  static override styles = css`
    :host {
      flex: 1;
      min-block-size: 0;
      display: flex;
      flex-direction: column;
    }
    [role="log"] {
      flex: 1;
      min-block-size: 0;
      overflow-y: auto;
      display: flex;
      flex-direction: column;
      gap: 14px;
      padding-inline: 18px;
    }
    p {
      margin: 0;
      font-size: 14px;
      line-height: 1.5;
      overflow-wrap: anywhere;
    }
    b {
      font-weight: 600;
    }
    time {
      margin-inline-start: 6px;
      font-size: 12px;
      color: var(--ortus-text-3, #9198a8);
    }
    .quiet {
      color: var(--ortus-text-3, #9198a8);
    }
    form {
      display: flex;
      gap: 8px;
      padding-block: 14px 18px;
      padding-inline: 18px;
    }
    input {
      flex: 1;
      min-inline-size: 0;
      block-size: 44px;
      padding-inline: 12px;
      box-sizing: border-box;
      border-radius: 10px;
      border: 1px solid var(--ortus-line-input, #333846);
      background: var(--ortus-bg, #0a0b10);
      color: var(--ortus-text, #eceef3);
      font: 14px var(--ortus-font, system-ui, sans-serif);
    }
    button {
      flex: none;
      inline-size: 44px;
      block-size: 44px;
      border-radius: 10px;
      border: 0;
      background: var(--ortus-accent, #8ea2ff);
      color: var(--ortus-bg, #0a0b10);
      display: flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
    }
    button:dir(rtl) svg {
      transform: scaleX(-1);
    }
    input:focus-visible,
    button:focus-visible {
      outline: 2px solid var(--ortus-accent, #8ea2ff);
      outline-offset: 2px;
    }
  `;

  private readonly localize = new LocalizeController(this);
  @property() room = "";
  @state() private messages: Message[] = [];
  @state() private people: Record<string, { name: string }> = {};
  @state() private loaded = false;
  @state() private failed = false;
  private timer = 0;
  private lastSeen = "";

  override connectedCallback(): void {
    super.connectedCallback();
    void this.load();
    this.timer = window.setInterval(() => void this.load(), 4000);
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    clearInterval(this.timer);
  }

  private async load(): Promise<void> {
    if (!this.room) return;
    try {
      const r = await call<Page>("GET", `/chat/rooms/${encodeURIComponent(this.room)}/messages`);
      // The room's own talk: not threads' replies, not what was deleted.
      this.messages = r.messages.filter((m) => !m.thread && !m.deleted && m.text);
      this.people = r.people ?? {};
      this.failed = false;
    } catch {
      this.failed = true;
    } finally {
      this.loaded = true;
    }
  }

  override updated(): void {
    // The newest message in view when one arrives.
    const last = this.messages.at(-1)?.id ?? "";
    if (last !== this.lastSeen) {
      this.lastSeen = last;
      const log = this.renderRoot.querySelector('[role="log"]');
      if (log) log.scrollTop = log.scrollHeight;
    }
  }

  private async send(e: Event): Promise<void> {
    e.preventDefault();
    const field = (e.target as HTMLFormElement).elements.namedItem("message") as HTMLInputElement;
    const text = field.value.trim();
    if (!text) return;
    try {
      await call("POST", `/chat/rooms/${encodeURIComponent(this.room)}/messages`, { text });
      field.value = "";
      await this.load();
    } catch {
      this.failed = true;
    }
  }

  override render() {
    return html`
      <div role="log" aria-label=${t(this.localize, "chatTitle")}>
        ${this.messages.map(
          (m) => html`<p dir="auto"><b>${this.people[m.sender]?.name ?? m.sender}</b><time>${timeOfDay(m.at, this.localize.lang)}</time><br />${m.text}</p>`,
        )}
        ${this.loaded && !this.messages.length && !this.failed ? html`<p class="quiet">${t(this.localize, "noMessages")}</p>` : nothing}
        ${this.failed ? html`<p class="quiet" role="status">${t(this.localize, "chatUnavailable")}</p>` : nothing}
      </div>
      <form @submit=${this.send}>
        <input
          name="message"
          aria-label=${t(this.localize, "messageEveryoneLabel")}
          placeholder=${t(this.localize, "messageEveryone")}
          maxlength="4000"
          autocomplete="off"
          dir="auto"
        />
        <button type="submit" aria-label=${t(this.localize, "send")} title=${t(this.localize, "send")}>${icons.send}</button>
      </form>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "ortus-call-chat": CallChat;
  }
}
