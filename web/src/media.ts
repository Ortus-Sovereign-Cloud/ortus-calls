// What the lobby and the call share: the loudness of a microphone, the
// devices one chose (remembered in this browser), and one MediaStream per
// track (a video element keeps its source between renders).

/** The devices chosen in the lobby, by device id ("" is the default). */
export interface Devices {
  camera: string;
  microphone: string;
  speaker: string;
}

const KEY = "ortus.calls.devices";
const NAMES = "ortus.calls.deviceNames";
const KINDS: Record<keyof Devices, MediaDeviceKind> = { camera: "videoinput", microphone: "audioinput", speaker: "audiooutput" };

/** The devices this browser chose last time (none when storage is off). */
export function savedDevices(): Devices {
  const none = { camera: "", microphone: "", speaker: "" };
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Devices>;
    return {
      camera: typeof raw.camera === "string" ? raw.camera : "",
      microphone: typeof raw.microphone === "string" ? raw.microphone : "",
      speaker: typeof raw.speaker === "string" ? raw.speaker : "",
    };
  } catch {
    return none;
  }
}

/** Remembers the devices, and their names (a browser may give a device a new id). */
export function saveDevices(devices: Devices, names: Partial<Devices> = {}): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(devices));
    const before = JSON.parse(localStorage.getItem(NAMES) ?? "{}") as Partial<Devices>;
    localStorage.setItem(NAMES, JSON.stringify({ ...before, ...names }));
  } catch {
    // Private windows and blocked storage: the choice lasts this visit.
  }
}

/**
 * The remembered devices as the browser knows them now: by id, else by
 * name (ids may change between visits), else the default ("").
 */
export async function findDevices(devices: Devices): Promise<Devices> {
  let names: Partial<Devices> = {};
  try {
    names = JSON.parse(localStorage.getItem(NAMES) ?? "{}") as Partial<Devices>;
  } catch {
    // None remembered.
  }
  const all = await navigator.mediaDevices?.enumerateDevices().catch(() => []);
  if (!all?.length) return devices;
  const out = { ...devices };
  for (const kind of Object.keys(KINDS) as (keyof Devices)[]) {
    const there = all.filter((d) => d.kind === KINDS[kind]);
    if (!devices[kind] || there.some((d) => d.deviceId === devices[kind])) continue;
    out[kind] = there.find((d) => d.label && d.label === names[kind])?.deviceId ?? "";
  }
  return out;
}

/** The camera at the call's size: the chosen one ("" the default). */
export function cameraConstraints(device: string): MediaTrackConstraints {
  return { width: 640, height: 360, ...(device ? { deviceId: { exact: device } } : {}) };
}

export function microphoneConstraints(device: string): MediaTrackConstraints | true {
  return device ? { deviceId: { exact: device } } : true;
}

/** Whether this browser can play a call on a chosen speaker. */
export const canChooseSpeaker = typeof HTMLMediaElement !== "undefined" && "setSinkId" in HTMLMediaElement.prototype;

const buffer = new Uint8Array(512);

/** The loudness of what an analyser hears now (0 silence, ~6 speech, up to 128). */
export function loudness(analyser: AnalyserNode): number {
  const buf = buffer.length >= analyser.fftSize ? buffer.subarray(0, analyser.fftSize) : new Uint8Array(analyser.fftSize);
  analyser.getByteTimeDomainData(buf);
  let sum = 0;
  for (const v of buf) sum += (v - 128) * (v - 128);
  return Math.sqrt(sum / buf.length);
}

/** Above this loudness, someone speaks. */
export const SPEAKING = 6;

/** An analyser on a stream's first audio track (null without one). */
export function analyse(context: AudioContext, stream: MediaStream | null): AnalyserNode | null {
  const track = stream?.getAudioTracks()[0];
  if (!track) return null;
  const analyser = context.createAnalyser();
  analyser.fftSize = 512;
  context.createMediaStreamSource(new MediaStream([track])).connect(analyser);
  return analyser;
}

const streams = new WeakMap<MediaStreamTrack, MediaStream>();

/** One stream per track: a video keeps playing when the screen renders again. */
export function streamOf(track: MediaStreamTrack): MediaStream {
  let stream = streams.get(track);
  if (!stream) {
    stream = new MediaStream([track]);
    streams.set(track, stream);
  }
  return stream;
}

/** Elapsed time as a clock: 18:42, or 1:05:09 past an hour. */
export function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const two = (n: number): string => String(n).padStart(2, "0");
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h}:${two(m)}:${two(s % 60)}` : `${two(m)}:${two(s % 60)}`;
}

/** A time of day on the 24-hour clock. */
export function timeOfDay(ms: number, lang: string): string {
  return new Date(ms).toLocaleTimeString(lang || undefined, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
}
