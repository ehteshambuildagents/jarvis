/**
 * A single shared microphone stream plus an analyser, so the reactor can pulse
 * with the user's voice. Opening the mic more than once causes Chrome to drop
 * the earlier stream, so everything that needs audio goes through here.
 */

let stream: MediaStream | null = null
let ctx: AudioContext | null = null
let analyser: AnalyserNode | null = null
let buf: Uint8Array | null = null

/**
 * Times a slow microphone step, and says whether the PAGE froze while it ran (a timer that
 * should tick every 50 ms and did not). Quiet when everything is fast; a slow step is logged as a
 * warning, which the dev server forwards to its terminal: the only way to see what a real machine does.
 */
async function mesure<T>(nom: string, travail: () => Promise<T> | T): Promise<T> {
  const debut = performance.now()
  let dernier = debut
  let pireTrou = 0
  const battement = setInterval(() => {
    const n = performance.now()
    pireTrou = Math.max(pireTrou, n - dernier)
    dernier = n
  }, 50)
  try {
    return await travail()
  } finally {
    clearInterval(battement)
    const ms = Math.round(performance.now() - debut)
    if (ms > 800) console.warn(`[jarvis] micro : ${nom} — ${ms} ms, page figée au plus ${Math.round(pireTrou)} ms d'affilée`)
  }
}

export async function getMic(): Promise<MediaStream> {
  if (stream) return stream
  stream = await mesure('getUserMedia', () =>
    navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    }),
  )
  return stream
}

/**
 * Really let go of the microphone: stop the tracks (the browser's recording
 * indicator goes out) and tear the analyser down. The next getMic() asks again;
 * the permission is already granted, so it is quick and silent.
 */
export function releaseMic(): void {
  stream?.getTracks().forEach((t) => t.stop())
  stream = null
  void ctx?.close().catch(() => {})
  ctx = null
  analyser = null
  buf = null
}

/** Mute or unmute the shared stream without releasing it (for engines that
 *  keep a reference to the stream, like the voice-activity detector). */
export function setMicEnabled(on: boolean): void {
  stream?.getAudioTracks().forEach((t) => {
    t.enabled = on
  })
}

export async function startAnalyser(): Promise<void> {
  if (analyser) return
  const s = await getMic()
  ctx = await mesure('création de l’AudioContext', () => new AudioContext())
  const src = ctx.createMediaStreamSource(s)
  analyser = ctx.createAnalyser()
  analyser.fftSize = 512
  analyser.smoothingTimeConstant = 0.75
  src.connect(analyser)
  buf = new Uint8Array(analyser.frequencyBinCount)
}

/** 0..1 loudness. Returns 0 before the analyser is up. */
export function micLevel(): number {
  if (!analyser || !buf) return 0
  analyser.getByteFrequencyData(buf as Uint8Array<ArrayBuffer>)
  let sum = 0
  // Skip the lowest bins — they're mostly rumble and mains hum.
  for (let i = 4; i < buf.length; i++) sum += buf[i]
  const avg = sum / (buf.length - 4) / 255
  // Voice sits low in this range; stretch it so the visuals actually move.
  return Math.min(1, avg * 3.2)
}

/** Analyser fed from an <audio> element, so the orb reacts while JARVIS talks. */
export function attachOutputAnalyser(el: HTMLAudioElement): () => number {
  const c = new AudioContext()
  const src = c.createMediaElementSource(el)
  const a = c.createAnalyser()
  a.fftSize = 512
  a.smoothingTimeConstant = 0.7
  src.connect(a)
  a.connect(c.destination)
  const b = new Uint8Array(a.frequencyBinCount)
  return () => {
    a.getByteFrequencyData(b as Uint8Array<ArrayBuffer>)
    let sum = 0
    for (let i = 2; i < b.length; i++) sum += b[i]
    return Math.min(1, sum / (b.length - 2) / 255 * 3)
  }
}
