import { useEffect, useRef, useState } from 'react'
import { Scene } from './scene/Scene'
import { Hud } from './ui/Hud'
import { Boot } from './ui/Boot'
import { Accueil } from './ui/Accueil'
import { Ignition } from './ui/Ignition'
import { Diagnostics } from './ui/Diagnostics'
import { useStore } from './store'
import { startVoice, type Voice, type VoiceMode } from './lib/voice'
import { createSpeaker, cycleVoice, currentVoiceName } from './lib/tts'
import * as sfx from './lib/sfx'
import * as music from './lib/music'
import * as hands from './lib/hands'
import { listenForClap } from './lib/clap'
import * as camera from './lib/camera'
import * as kokoro from './lib/kokoro'
import { TTS_ENGINE } from './config'
import { forTool, attention } from './lib/fillers'
import {
  ask,
  warm,
  interrupt,
  watchServers,
  watchPanels,
  watchBlades,
  watchCapture,
  watchConfirm,
  watchUi,
  watchConnection,
  connectedLabels,
  usingBridge,
  type Msg,
} from './lib/brain'
import { startAnalyser, micLevel, permissionMicro } from './lib/audio'
import { parseAnswer } from './lib/confirm'
import { caps, probeCapabilities } from './lib/capabilities'
import { env, PUSH_TO_TALK } from './config'
import { startRecording } from './lib/historique'
import { startJobs } from './lib/jobs'
import { registerActions } from './lib/actions'
import { waitBoot } from './lib/boot-skip'

/**
 * The conversation.
 *
 * This used to be a sequential loop — greet, await a capture, await an answer,
 * repeat — with the microphone opened and closed around each step. That shape
 * cannot be interrupted: while it is awaiting the answer, nothing is listening,
 * so there is no way for the user to get a word in.
 *
 * It is an event machine now. The voice loop runs continuously and pushes
 * events at us; every one of them is legal in every phase. Saying anything at
 * all stops him talking, and whatever you say next becomes the new turn.
 */

/** How long to wait for someone to start speaking after he wakes. Generous:
 *  people say his name and *then* think about what they wanted. */
const AWAIT_SPEECH_MS = 14000

/** After an answer, how long the mic stays open for a follow-up before he
 *  drops back to standby. Long enough that you don't have to say the name
 *  again to continue a thought. */
const FOLLOW_UP_MS = 11000
/** ⌘ must stay down alone this long before it opens the microphone: shorter is a shortcut (⌘R, ⌘C…). */
const CMD_HOLD_MS = 220

/** crypto.randomUUID needs a secure context, which a LAN address over plain
 *  http is not. Not worth failing a whole turn over an id. */
const newId = () =>
  globalThis.crypto?.randomUUID?.() ??
  `id${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`

/** The same mishearings voice.ts accepts for the wake word — otherwise a turn
 *  that woke him as "travis" gets that word sent on to the model as a question. */
const NAME = '(?:jarvis|jarvys|jervis|travis|jarviss|java\'s|jarv)'
/** A bare vocative — "Jarvis", "hey jarvis" — with nothing asked. */
const BARE_NAME = new RegExp(`^(?:hey|hi|ok|okay|yo)?\\s*${NAME}[\\s,.!?]*$`, 'i')
/** A leading vocative on a real command: "Jarvis, what's the weather". */
const LEADING_NAME = new RegExp(`^(?:hey|hi|ok|okay|yo)?\\s*${NAME}\\b[\\s,.:!?-]*`, 'i')

/**
 * Telling him to go away.
 *
 * "Jarvis, logout" drops him back to standby, where nothing but his name is
 * acted on again. The name is optional — by the time you are dismissing him you
 * are already talking to him — but the phrase has to be the whole utterance.
 * That last part matters: "put the computer to sleep" and "log out of my
 * account" are jobs for him, not instructions to stop listening, and an
 * unanchored match would swallow both. Only a bare dismissal counts.
 */
const LOGOUT = new RegExp(
  `^(?:hey|hi|ok|okay|yo)?\\s*(?:${NAME}[\\s,.:!?-]*)?` +
    `(?:log ?out|log off|sign ?out|sign off|stand ?down|go to sleep|` +
    `goodnight|good night|goodbye|good bye|bye|dismissed|` +
    `that (?:will|'?ll) be all|that'?s all)` +
    `(?:\\s+(?:please|now|sir|thanks|thank you|${NAME}))*[\\s,.!?]*$`,
  'i',
)

/**
 * "Jarvis, barre de texte" — a typed command bar, for a request easier to
 * type than to say, or a room where saying it out loud isn't an option. The
 * phrase has to be the whole utterance, same reasoning as LOGOUT: "put a
 * text box on the barre" is a job for him, not a request for the bar.
 */
const TEXTBAR = new RegExp(
  `^(?:${NAME}[\\s,.:!?-]*)?` +
    `(?:ouvre|affiche|montre|open|show)?\\s*(?:la|the)?\\s*` +
    `(?:barre de texte|text bar)` +
    `(?:\\s+(?:please|s'?il te pla[iî]t|s'?il vous pla[iî]t|stp|${NAME}))*[\\s,.!?]*$`,
  'i',
)

/**
 * Started by the launcher, into a window nobody can see.
 *
 * The ignition button assumes someone is looking at it, and the clap listener
 * assumes someone is in the room with a screen. Run as a background assistant
 * there is neither, so `?auto=1` powers him up on load instead. Chrome is
 * started with its autoplay policy relaxed for exactly this case — without that
 * the audio context comes up suspended and he boots deaf and mute.
 */
const AUTO =
  typeof window !== 'undefined' &&
  new URLSearchParams(window.location.search).has('auto')

export default function App() {
  const store = useStore
  const phase = useStore((s) => s.phase)
  const textBarOpen = useStore((s) => s.textBarOpen)
  const [textValue, setTextValue] = useState('')
  const history = useRef<Msg[]>([])
  const speaker = useRef<ReturnType<typeof createSpeaker> | null>(null)
  const voice = useRef<Voice | null>(null)
  /** Set while the bridge waits for a spoken yes/no. The next utterance is the
   *  answer; it must not become a new turn or interrupt the one in flight. */
  const confirmWait = useRef<((r: { ok: boolean; always: boolean }) => void) | null>(null)

  /**
   * Monotonic turn counter. Every await in a turn checks it on the way out:
   * if it has moved, that turn was superseded by a barge-in and must not touch
   * the phase, the speaker, or the busy state on its way to the floor.
   */
  const turn = useRef(0)
  const booting = useRef(false)
  const idleTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const voicePoll = useRef<ReturnType<typeof setInterval> | null>(null)
  /** Push-to-talk: the MICRO button or Space is physically down. */
  const pttHeld = useRef(false)
  /** Held, or released but the last words are still being transcribed. The
   *  voice loop only listens while this is true. */
  const pttActive = useRef(false)
  const pttGuard = useRef<ReturnType<typeof setTimeout> | null>(null)
  /** Left ⌘ is down and waiting out CMD_HOLD_MS. */
  const cmdTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  /** The current hold was started by ⌘ (so ⌘ coming up ends it). */
  const cmdHeld = useRef(false)

  // -- helpers --------------------------------------------------------------

  const clearIdle = () => {
    if (idleTimer.current) clearTimeout(idleTimer.current)
    idleTimer.current = null
  }

  const silence = () => {
    speaker.current?.cancel()
    speaker.current = null
  }

  const goDormant = () => {
    clearIdle()
    silence()
    turn.current++
    const s = store.getState()
    s.setCaption('')
    s.setActiveTool(null)
    music.working(false)
    music.duck(false)
    sfx.duck(false)
    s.setPhase('dormant')
  }

  /**
   * Dismissed. Acknowledge, then go quiet.
   *
   * The acknowledgement is the point: silence in answer to "logout" is
   * indistinguishable from not having heard it, and the next thing anyone does
   * about that is say it again, louder. Standing down happens after the line
   * finishes rather than before, because goDormant cancels whatever is
   * speaking — including this. The timeout is the guard against a speech engine
   * that never reports the end of a sentence; missing the acknowledgement is a
   * blemish, staying awake after being told to go is the actual failure.
   */
  const standDown = () => {
    clearIdle()
    silence()
    turn.current++
    const s = store.getState()
    s.setCaption('')
    s.setPhase('speaking')

    const bye = createSpeaker()
    speaker.current = bye
    bye.say('Standing by, sir.')
    const done = () => {
      if (speaker.current === bye) speaker.current = null
      goDormant()
    }
    void Promise.race([
      bye.end(),
      new Promise((r) => setTimeout(r, 3000)),
    ]).then(done, done)
  }

  /** Open the mic and wait. `window` is how long before he gives up. */
  const listen = (window: number) => {
    clearIdle()
    // Push-to-talk: the microphone is closed between presses, so there is no
    // follow-up window to keep open. The next turn starts with the next press.
    if (PUSH_TO_TALK) {
      goDormant()
      return
    }
    const s = store.getState()
    s.setCaption('')
    s.setPhase('listening')
    sfx.play('listen')
    idleTimer.current = setTimeout(goDormant, window)
  }

  // -- one turn -------------------------------------------------------------

  const respond = async (said: string): Promise<void> => {
    const mine = ++turn.current
    const stale = () => mine !== turn.current

    clearIdle()
    const s = store.getState()
    // Last turn's panels and blades go now, before the new answer starts
    // putting its own up. Anything the model marked sticky survives.
    s.clearPanels()
    s.clearBlades()
    s.setCaption('')
    s.pushTurn({ id: newId(), role: 'user', text: said })
    s.setPhase('thinking')

    const spk = createSpeaker()
    speaker.current = spk
    sfx.duck(true)
    music.duck(true)

    const turnId = newId()
    let started = false
    let filled = false

    try {
      const { text } = await ask(said, history.current, {
        onText: (delta) => {
          if (stale()) return
          if (!started) {
            started = true
            store.getState().setPhase('speaking')
            // The answer arriving is what ends the tool phase — a timer would
            // clear the readout while a slow tool was still running.
            store.getState().setActiveTool(null)
            music.working(false)
            store.getState().pushTurn({ id: turnId, role: 'jarvis', text: '' })
          }
          store.getState().appendToLastTurn(delta)
          spk.push(delta)
        },
        onTool: (name) => {
          if (stale()) return
          // Only claim the tooling phase while he has nothing to say yet.
          // Setting it unconditionally pinned the machine in 'tooling' for the
          // rest of any answer that called a tool after it started talking,
          // which also broke the reactor's lip-sync for the remainder.
          if (!started) store.getState().setPhase('tooling')
          store.getState().setActiveTool(name)
          sfx.play('tool')
          music.working(true)
          // Say something the moment work starts — a tool can take ten seconds
          // and silence that long reads as a crash. Once per turn only; a
          // chain of five tools shouldn't produce five apologies.
          if (!filled && !started) {
            filled = true
            spk.say(forTool(name))
          }
        },
      })

      if (stale()) return

      // The bridge keeps conversation state in its own session, so history is
      // only threaded through on the direct path.
      if (!usingBridge) {
        history.current.push({ role: 'user', content: said })
        history.current.push({ role: 'assistant', content: text || '…' })
        if (history.current.length > 16) {
          history.current = history.current.slice(-16)
        }
      }

      await spk.end()
      if (stale()) return
      sfx.play('done')
    } catch (err) {
      if (stale()) return
      console.error(err)
      sfx.play('error')
      store
        .getState()
        .setError(err instanceof Error ? err.message : 'Une erreur est survenue.')
    } finally {
      if (!stale()) {
        speaker.current = null
        sfx.duck(false)
        music.duck(false)
        store.getState().setActiveTool(null)
        music.working(false)
        // Stay open. Having to say his name again to add one more sentence is
        // the difference between a conversation and a vending machine.
        listen(FOLLOW_UP_MS)
      }
    }
  }

  // -- voice events ---------------------------------------------------------

  /** What the voice loop should do with what it hears, derived from phase. */
  const mode = (): VoiceMode => {
    // Push-to-talk: deaf to everything unless the button is held.
    if (PUSH_TO_TALK && !pttActive.current) return 'deaf'
    switch (store.getState().phase) {
      case 'offline':
      case 'boot':
        return 'deaf'
      case 'dormant':
        return 'wake'
      case 'waking':
      case 'listening':
        return 'command'
      default:
        return 'guard' // thinking, tooling, speaking
    }
  }

  const onWake = (trailing: string) => {
    const phase = store.getState().phase
    if (phase === 'offline' || phase === 'boot') return

    // "Jarvis, logout" said to someone who is already asleep. Stay asleep, and
    // say nothing about it — waking up to announce that he is standing down is
    // exactly the noise the command exists to avoid.
    if (trailing && LOGOUT.test(trailing)) {
      goDormant()
      return
    }

    // "Jarvis, barre de texte" — open the typed bar instead of listening.
    if (trailing && TEXTBAR.test(trailing)) {
      store.getState().setError(null)
      sfx.play('wake')
      store.getState().setPhase('listening')
      store.getState().setTextBarOpen(true)
      return
    }

    store.getState().setError(null)
    sfx.play('wake')

    // "Jarvis, what's happening in AI this week" in one breath. Waiting for a
    // greeting he didn't need is the most common way an assistant wastes time.
    if (trailing) {
      void respond(trailing)
      return
    }

    store.getState().setPhase('waking')

    // Answer to his name. Deliberately NOT awaited any more: the microphone is
    // already open and the echo filter knows his voice, so the user can talk
    // straight over the greeting instead of waiting it out.
    const greeting = createSpeaker()
    speaker.current = greeting
    greeting.say(attention())
    void greeting.end()

    listen(AWAIT_SPEECH_MS)
  }

  // Refreshed on every render so the listener added once at mount never calls
  // a stale `respond`.
  const demandeRef = useRef<(said: string) => void>(() => {})
  demandeRef.current = (said) => void respond(said)

  /** Enter in the text bar: run the typed line exactly like a spoken one,
   *  then close it. Empty text just closes the bar — an accidental Enter
   *  shouldn't wake a request out of nothing. */
  const submitTextBar = (text: string) => {
    const said = text.trim()
    store.getState().setTextBarOpen(false)
    setTextValue('')
    if (said) void respond(said)
  }

  /** Escape in the text bar: close it, said nothing. */
  const closeTextBar = () => {
    store.getState().setTextBarOpen(false)
    setTextValue('')
    if (store.getState().phase === 'listening') goDormant()
  }

  /**
   * Someone started talking. This is the whole point of the rewrite: he stops,
   * immediately, whatever he was doing.
   */
  const onSpeechStart = () => {
    clearIdle()
    const phase = store.getState().phase
    if (phase === 'offline' || phase === 'boot' || phase === 'dormant') return

    // Someone answering a confirmation is not interrupting the turn. Stop the
    // question being read out, and leave the turn alone.
    if (confirmWait.current) {
      silence()
      return
    }

    const wasBusy =
      phase === 'thinking' || phase === 'tooling' || phase === 'speaking'

    silence()
    if (wasBusy) {
      // Abandon the answer in flight. The turn counter moves in respond()'s
      // replacement; bumping it here covers the case where nothing replaces it.
      turn.current++
      interrupt()
      store.getState().setActiveTool(null)
      music.working(false)
      sfx.duck(false)
      music.duck(false)
    }
    store.getState().setPhase('listening')
  }

  const onUtterance = (text: string) => {
    const phase = store.getState().phase
    if (phase === 'offline' || phase === 'boot' || phase === 'dormant') return

    // A confirmation is pending: this utterance is the answer, nothing else.
    // Unclear speech is a refusal, never a yes.
    if (confirmWait.current) {
      const answer = parseAnswer(text)
      const settle = confirmWait.current
      confirmWait.current = null
      settle({ ok: answer.ok, always: answer.always })
      return
    }

    // Dismissed mid-conversation. Checked before the vocative strip, so
    // "Jarvis, logout" is read as an instruction to him rather than as a
    // question about logging out of something.
    if (LOGOUT.test(text)) {
      standDown()
      return
    }

    // People keep using his name as a vocative once they're already talking to
    // him. Strip it rather than sending "jarvis" to the model as a question.
    if (BARE_NAME.test(text)) {
      listen(AWAIT_SPEECH_MS)
      return
    }
    const said = text.replace(LEADING_NAME, '').trim()
    if (!said) {
      listen(AWAIT_SPEECH_MS)
      return
    }

    void respond(said)
  }

  const onPartial = (text: string) => {
    store.getState().setCaption(text)
  }

  const onVoiceError = (message: string) => {
    store.getState().setError(message)
  }

  // -- push-to-talk ---------------------------------------------------------

  /** A held button that never reports being released must not leave the
   *  microphone open for ever. */
  const PTT_MAX_MS = 60_000

  /** MICRO or Space goes down: open the microphone and start a turn. */
  const pttPress = async () => {
    if (!PUSH_TO_TALK || pttHeld.current) return
    const phase = store.getState().phase
    if (phase === 'offline') {
      void powerOn() // the first press is also the click the browser needs
      return
    }
    if (phase === 'boot') return

    pttHeld.current = true
    pttActive.current = true
    clearIdle()
    const s = store.getState()
    s.setError(null)
    // Pressing while he talks is speaking over him: he stops, as before.
    onSpeechStart()
    if (!confirmWait.current) s.setCaption('')
    s.setPhase('listening')
    sfx.play('listen')

    if (pttGuard.current) clearTimeout(pttGuard.current)
    pttGuard.current = setTimeout(() => void pttRelease(), PTT_MAX_MS)

    await voice.current?.open()
  }

  /** MICRO or Space comes up: close the microphone and send what was said. */
  const pttRelease = async () => {
    if (!pttHeld.current) return
    pttHeld.current = false
    if (pttGuard.current) clearTimeout(pttGuard.current)
    pttGuard.current = null
    try {
      // Resolves after the last words have been transcribed and handed to
      // onUtterance, which starts the turn (phase -> thinking) synchronously.
      await voice.current?.close()
    } finally {
      pttActive.current = false
    }
    // Nothing was said: back to rest with the microphone closed.
    if (store.getState().phase === 'listening' && !confirmWait.current) goDormant()
  }

  /** Space in always-listening mode: power on, interrupt, or start a turn. */
  const startTurnFromKey = () => {
    const phase = store.getState().phase
    if (phase === 'offline') {
      void powerOn()
    } else if (phase === 'boot') {
      /* ignore — the boot sequence owns the phase until it finishes */
    } else if (phase === 'thinking' || phase === 'tooling' || phase === 'speaking') {
      onSpeechStart()
      listen(AWAIT_SPEECH_MS)
    } else {
      onWake('')
    }
  }

  // -- power on -------------------------------------------------------------

  const powerOn = async () => {
    // The ignition button and the space bar can both land here, and the phase
    // only moves after the first await — so without this a double press boots
    // twice, arming two voice loops and two download polls.
    if (booting.current) return
    booting.current = true
    // The dashboard's data (agenda, mail, Google, site) loads while the screen boots.
    // Not at page load: opening the page must not ask Claude anything by itself.
    startJobs()

    try {
      await ignite()
    } catch (err) {
      // The guard must not outlive a failed boot. Audio unlock can be refused,
      // the microphone prompt dismissed, the bridge unreachable at the wrong
      // moment — and with the flag still latched the ignition button was dead
      // for the rest of the page, recoverable only by reloading. Reset it and
      // put the button back so the user can simply press it again.
      booting.current = false
      console.error('[jarvis] power-up failed:', err)
      store.getState().setPhase('offline')
      store
        .getState()
        .setError(
          err instanceof Error
            ? `Le démarrage a échoué : ${err.message}`
            : 'Le démarrage a échoué. Cliquez pour réessayer.',
        )
    }
  }

  const ignite = async () => {
    const s = store.getState()

    // Must happen inside the click handler — browsers won't start an
    // AudioContext or speech synthesis without a user gesture.
    await sfx.unlockAudio()
    sfx.play('boot')
    // The score. Must be started from inside this click handler for the same
    // reason as the rest of the audio.
    music.enable()
    music.playBoot()
    music.startAmbient()

    s.setPhase('boot')

    watchServers((servers) => store.getState().setConnected(servers))
    watchPanels((panel) => store.getState().pushPanel(panel))
    watchBlades((blade) => store.getState().pushBlade(blade))

    /**
     * JARVIS asking to see something.
     *
     * Announced on screen for as long as it takes, with whatever he said he was
     * looking for. The camera's own light is on too, but a hardware light that
     * appears with no explanation is exactly the thing that makes people
     * distrust an assistant — so the interface says it before they have to ask.
     */
    /**
     * The bridge asking for a spoken yes before it runs a sensitive tool.
     * The question is read out, the next utterance is parsed as the answer,
     * and silence for 20 seconds is a refusal.
     */
    watchConfirm(
      (req) =>
        new Promise((resolve) => {
          const done = (r: { ok: boolean; always: boolean }) => {
            clearTimeout(timer)
            confirmWait.current = null
            // Back to the busy phase so the voice loop returns to guard mode.
            store.getState().setPhase('tooling')
            resolve(r)
          }
          const timer = setTimeout(() => done({ ok: false, always: false }), 20_000)
          confirmWait.current = done

          const question =
            req.level === 'N3'
              ? `Action critique : ${req.action}. Tu confirmes ?`
              : `${req.action}. Je peux ? Dis oui, non, ou toujours.`
          store.getState().setCaption(
            PUSH_TO_TALK ? `${question} (maintenez MICRO pour répondre)` : question,
          )
          const spk = speaker.current ?? createSpeaker()
          speaker.current = spk
          spk.say(question)
          // Mic open for the answer, without cancelling the turn.
          store.getState().setPhase('listening')
        }),
    )

    watchCapture(async (req) => {
      const note =
        req.mode === 'watch'
          ? req.when === 'past'
            ? req.reason || 'reviewing the last few seconds'
            : `${req.reason || 'watching'} · ${req.seconds}s`
          : req.reason || 'taking a look'
      store.getState().setLooking(note)

      // The past is only available if something has been remembering it, and
      // that only happens while the camera is on screen. Answering plainly
      // beats opening the camera and recording the next few seconds instead,
      // which is a different question from the one that was asked.
      if (req.mode === 'watch' && req.when === 'past' && camera.bufferedSeconds() < 1) {
        store.getState().setLooking(null)
        return {
          error:
            'There is no recent footage — the camera has to be open on screen ' +
            'for me to remember what just happened. Ask me to open the camera, ' +
            'and I can watch from then on.',
        }
      }

      // Held for the whole capture. Without this the stream can be torn down by
      // whoever else was using it half way through a six-second watch.
      let held = false
      try {
        await camera.holdCamera()
        held = true
        if (req.mode === 'look') return camera.grabFrame()
        if (req.when === 'past') {
          const grid = camera.recentGrid(req.seconds, 9)
          return grid ?? { error: 'There is not enough recent footage to review.' }
        }
        return await camera.watchAhead(req.seconds, 9)
      } catch (err) {
        return {
          error:
            (err as DOMException)?.name === 'NotAllowedError'
              ? 'The camera is not permitted, so I cannot see anything.'
              : `The camera could not be read: ${(err as Error)?.message ?? err}`,
        }
      } finally {
        if (held) camera.releaseCamera()
        store.getState().setLooking(null)
      }
    })

    // The interface is JARVIS's to drive. These arrive out of band, pushed
    // mid-turn the way panels are, so a command can retint the reactor or put
    // something into orbit while he is still speaking the sentence about it.
    watchUi((op, args) => {
      const s = store.getState()
      const a = (args ?? {}) as Record<string, never>
      switch (op) {
        case 'patch':
          s.applyUi(args)
          break
        case 'orbit':
          if (a.action === 'add') s.addOrbit(args)
          else if (a.action === 'remove') s.removeOrbit(String(a.id))
          else s.clearOrbits()
          break
        case 'effect':
          s.fireEffect(a.kind)
          break
        case 'reset':
          s.resetUi()
          break
        case 'screen':
          s.clearScreen(a.what ?? 'all')
          break
        default:
          console.warn('[jarvis] unknown ui op:', op, args)
      }
    })
    // In bridge mode the conversation lives in the agent session, which is tied
    // to the socket — so a drop silently wipes his memory while the transcript
    // on screen still shows it. Better to say so than to let him quietly forget.
    watchConnection((state) => {
      if (state === 'lost') {
        store.getState().setError('Connexion au pont perdue — reconnexion en cours.')
      } else if (state === 'reconnected') {
        store
          .getState()
          .setError('Pont reconnecté. La conversation précédente n’a pas été conservée.')
      }
    })
    const warming = warm().catch((err: Error) => s.setError(err.message))

    if (!usingBridge && !env.anthropicKey) {
      s.setError(
        'Aucune clé API Anthropic — copiez .env.example vers .env.local et renseignez VITE_ANTHROPIC_API_KEY.',
      )
    }

    // Pull the neural voice down during the boot sequence so the first
    // "Hey Jarvis" isn't waiting on an 86MB download. Deliberately not awaited
    // — if it's slow, JARVIS comes up on the system voice and swaps over the
    // moment the model is ready.
    if (TTS_ENGINE === 'kokoro') {
      void kokoro.load()
      voicePoll.current = setInterval(() => {
        const p = kokoro.loadProgress()
        if (kokoro.isReady() || kokoro.isUnavailable()) {
          store.getState().setBootNote('')
          if (voicePoll.current) clearInterval(voicePoll.current)
          voicePoll.current = null
        } else if (p > 0 && p < 1) {
          store.getState().setBootNote(`voice ${Math.round(p * 100)}%`)
        }
      }, 200)
    }

    // The start-up screen in Boot.tsx plays for this long before the live interface takes over.
    // Kept a touch under the boot cue so the music is still rising as the reactor lands.
    //
    // The microphone is NOT asked for before this wait. It was tried (to hide the permission prompt
    // and a slow device behind the animation), and on the owner's machine the page then did not
    // draw at all until the microphone answered: the progress bar sat at 0 and jumped to 97 %.
    await waitBoot(9200) // boot sequence; a click or a key (Boot.tsx) cuts it short
    // Each step that can take a while says what it is, on the boot screen and in the console:
    // a percentage stuck near the end must never be a mystery.
    const etape = async <T,>(libelle: string, travail: () => Promise<T>): Promise<T> => {
      store.getState().setBootStep(libelle)
      const t0 = Date.now()
      try {
        return await travail()
      } finally {
        // A slow step is logged as a warning: the dev server forwards those to its own terminal.
        const ms = Date.now() - t0
        ;(ms > 1500 ? console.warn : console.info)(`[jarvis] démarrage : ${libelle} — ${ms} ms`)
      }
    }
    await etape('liaison avec le pont', () => warming)
    store.getState().setConnected(connectedLabels())
    store.getState().setVoice(currentVoiceName())

    // Ask the bridge which speech engines exist before the loop starts, so the
    // first turn already uses ElevenLabs when a key is present and the browser
    // fallback when it is not — no flag, no reload.
    await etape('moteurs vocaux', () => probeCapabilities())

    // The analyser is what makes the reactor pulse with your voice. It needs a
    // getUserMedia stream; speech recognition does not, and gets its own. So a
    // failure here costs the animation and nothing else — saying "voice input
    // is unavailable" was both alarming and untrue.
    //
    // Skipped when nothing would use it: in push-to-talk with the browser's recogniser the stream
    // is let go of straight after start-up anyway (voice.ts), and opening the device took 11 s on
    // the owner's machine while the page sat frozen. The permission state answers instantly.
    const sansMicro = PUSH_TO_TALK && !caps().stt && (await permissionMicro()) === 'granted'
    if (!sansMicro) {
      try {
        await etape('autorisation du micro', () => startAnalyser())
      } catch {
        console.warn(
          '[jarvis] no microphone stream — the reactor will not pulse with your ' +
            'voice. Speech recognition is unaffected.',
        )
      }
    }

    // One voice loop, started once, running until the page closes.
    voice.current = await etape('démarrage de la voix', () =>
      startVoice({
        mode,
        onWake,
        onSpeechStart,
        onPartial,
        onUtterance,
        onError: onVoiceError,
      }, { pushToTalk: PUSH_TO_TALK }),
    )

    store.getState().setBootStep(null)
    store.getState().setPhase('dormant')
  }

  // -- unattended start -----------------------------------------------------

  /** No button, no clap, no one watching: come up on our own. */
  useEffect(() => {
    if (!AUTO) return
    void powerOn()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // -- clap to start --------------------------------------------------------

  /**
   * A clap brings him up, as an alternative to the button.
   *
   * Only while the ignition screen is showing, and torn down the moment he
   * boots — the microphone is about to belong to the voice loop, and two
   * analysers arguing over the same stream is how you get an assistant that
   * hears half of what you say.
   *
   * Deliberately silent about failure. If the microphone is refused, or has not
   * been granted yet, the button is still right there; announcing an error
   * about a feature nobody asked for would be worse than quietly doing without.
   */
  useEffect(() => {
    // In unattended mode the microphone belongs to the voice loop from the
    // first second; a clap detector fighting it for the stream is how you get
    // an assistant that hears half of what you say.
    // Push-to-talk means the microphone stays shut until a press: no clap listener.
    if (AUTO || phase !== 'offline' || PUSH_TO_TALK) return
    let live: { stop: () => void } | null = null
    let gone = false
    void listenForClap(() => {
      if (!gone) void powerOn()
    }).then((l) => {
      if (gone) l.stop()
      else live = l
    })
    return () => {
      gone = true
      live?.stop()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase])

  // -- level pump + keys ----------------------------------------------------

  useEffect(() => {
    let raf = 0

    const pump = () => {
      const st = store.getState()
      // While speaking, follow JARVIS's own output rather than the mic, so the
      // orb lip-syncs instead of reacting to room noise.
      const lvl =
        st.phase === 'speaking' && speaker.current
          ? speaker.current.level()
          : micLevel()
      st.setLevel(lvl)
      raf = requestAnimationFrame(pump)
    }
    pump()

    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName
      // Any other key while ⌘ is waiting means a shortcut (⌘C…), wherever the focus is.
      if (e.code !== 'MetaLeft' && cmdTimer.current) {
        clearTimeout(cmdTimer.current)
        cmdTimer.current = null
      }
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
        // Only fields you type in swallow ⌘. A checkbox or a drop-down keeps the focus
        // after a click, and ⌘ must still talk then (it types nothing there).
        const el = e.target as HTMLInputElement
        const saisie =
          tag === 'TEXTAREA' ||
          el.isContentEditable ||
          (tag === 'INPUT' && !/^(checkbox|radio|button|submit|reset|range|file|color|image)$/.test(el.type))
        if (!(PUSH_TO_TALK && e.code === 'MetaLeft' && !saisie)) return
      }

      // Left ⌘ (the key left of the space bar) talks too: hold it, let go to
      // cut. ⌘ is mostly a shortcut modifier, so the microphone only opens if it
      // stays down on its own for CMD_HOLD_MS; any other key in that window
      // means a shortcut and cancels. Not at the start screen or during boot.
      if (PUSH_TO_TALK) {
        if (e.code === 'MetaLeft') {
          if (!e.repeat && !cmdTimer.current && !pttHeld.current) {
            cmdTimer.current = setTimeout(() => {
              cmdTimer.current = null
              const ph = store.getState().phase
              if (ph === 'offline' || ph === 'boot') return
              cmdHeld.current = true
              void pttPress()
            }, CMD_HOLD_MS)
          }
          return
        }
        if (cmdTimer.current) {
          clearTimeout(cmdTimer.current)
          cmdTimer.current = null
        }
      }

      // V auditions the next British voice installed on this machine. Which
      // ones exist varies per Mac, so hearing them beats trusting a ranking.
      // Bare V only — ⌘V and ⌃V are paste, and swallowing those was rude.
      if (
        e.key === 'v' &&
        !e.repeat &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey
      ) {
        e.preventDefault()
        const name = cycleVoice()
        store.getState().setVoice(name)
        silence()
        const demo = createSpeaker()
        speaker.current = demo
        demo.say(`Voice set to ${name.replace(/\(.*?\)/g, '').trim()}. At your service, sir.`)
        void demo.end()
        return
      }

      // G puts the camera on and starts tracking hands. Off by default and
      // never implicit: a webcam that turns itself on because an interface
      // thought it might be useful is not a trade anyone agreed to.
      if (e.key === 'g' && !e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault()
        const on = store.getState().gestures
        if (on) {
          hands.disableHands()
          store.getState().setGestures(false)
        } else {
          store.getState().setError(null)
          void hands
            .enableHands()
            .then(() => store.getState().setGestures(true))
            .catch((err: Error) => {
              store.getState().setGestures(false)
              store
                .getState()
                .setError(
                  err?.name === 'NotAllowedError'
                    ? 'Accès à la caméra refusé — le contrôle par gestes est indisponible.'
                    : `Le contrôle par gestes n’a pas démarré : ${err?.message ?? err}`,
                )
            })
        }
        return
      }

      // F hides the permanent panels (FOCUS). Bare key only, like G and V.
      if (e.key === 'f' && !e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault()
        store.getState().toggleFocus()
        return
      }

      // T speaks a fixed line, bypassing the wake word, the recogniser and the
      // model entirely. When "I can't hear him" is the report, this is the one
      // keypress that separates a broken voice engine from a broken voice loop
      // — and it prints the verdict rather than making you infer it.
      if (e.key === 't' && !e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault()
        silence()
        const t = createSpeaker()
        speaker.current = t
        t.say('Audio test. If you can hear this, speech output is working, sir.')
        void t.end().then(() => {
          const d = (window as unknown as Record<string, Record<string, unknown>>).__tts
          console.info('[jarvis] audio test →', d)
          if (d && d.started === 0 && d.rescued === 0) {
            store.getState().setError(
              `No sound produced. engine=${d.engine} voice=${d.voice} error=${d.lastError || 'none'}`,
            )
          }
        })
        return
      }

      // Escape stands the whole thing down — the one thing the old build had
      // no key for at all.
      if (e.key === 'Escape') {
        e.preventDefault()
        if (store.getState().phase !== 'offline') {
          goDormant()
          void pttRelease()
        }
        return
      }

      // Space starts a turn without the wake word. Worth using while filming so
      // a missed wake word doesn't cost a take.
      // A chord (⌘Space opens Spotlight, ⌃Space switches input source) is not a
      // request to talk, and its default action is left alone.
      if (e.code !== 'Space' || e.repeat || e.metaKey || e.ctrlKey || e.altKey) return
      e.preventDefault()

      if (PUSH_TO_TALK) {
        void pttPress()
        return
      }

      startTurnFromKey()
    }
    window.addEventListener('keydown', onKey)

    // Push-to-talk release paths. Every way the button can stop being held must
    // close the microphone: key up, window blur, tab hidden, and the MICRO
    // button's own events (sent by the Dock).
    const onKeyUp = (e: KeyboardEvent) => {
      if (!PUSH_TO_TALK) return
      if (e.code === 'MetaLeft') {
        if (cmdTimer.current) {
          clearTimeout(cmdTimer.current)
          cmdTimer.current = null
        }
        if (cmdHeld.current) {
          cmdHeld.current = false
          void pttRelease()
        }
        return
      }
      if (e.code !== 'Space') return
      // Closing the microphone must never depend on where the key came up: if
      // focus moved into a field while Space was down, the release still counts.
      // Only the preventDefault is skipped for form fields, so typing is untouched.
      const tag = (e.target as HTMLElement)?.tagName
      if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') e.preventDefault()
      void pttRelease()
    }
    const onAway = () => {
      // ⌘Tab and friends take the window away before ⌘ comes up.
      if (cmdTimer.current) {
        clearTimeout(cmdTimer.current)
        cmdTimer.current = null
      }
      cmdHeld.current = false
      void pttRelease()
    }
    const onVisibility = () => {
      if (document.hidden) void pttRelease()
    }
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', onAway)
    document.addEventListener('visibilitychange', onVisibility)

    // The dashboard asks JARVIS something through this event instead of
    // reaching into App: same path as a line typed in the text bar.
    // The buttons reach App through registered callbacks rather than DOM events,
    // so nothing else running in the page can open the microphone or send a
    // request to the agent by dispatching an event on `window`.
    registerActions({
      ptt: (down) => void (down ? pttPress() : pttRelease()),
      demander: (text) => {
        const said = text.trim()
        const phase = store.getState().phase
        if (!said || phase === 'offline' || phase === 'boot') return
        demandeRef.current(said)
      },
      space: () => startTurnFromKey(),
    })
    startRecording()

    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', onAway)
      document.removeEventListener('visibilitychange', onVisibility)
      registerActions(null)
      clearIdle()
      if (voicePoll.current) clearInterval(voicePoll.current)
      voice.current?.stop()
      speaker.current?.cancel()
      // The camera must not outlive the page that turned it on.
      hands.disableHands()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <>
      <Scene />
      <Hud />
      <Boot />
      <Accueil />
      <Diagnostics />
      <Ignition onStart={() => void powerOn()} />
      {textBarOpen && (
        <div className="text-bar">
          <input
            autoFocus
            type="text"
            value={textValue}
            placeholder="Tapez votre demande…"
            onChange={(e) => setTextValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                submitTextBar(textValue)
              } else if (e.key === 'Escape') {
                e.preventDefault()
                closeTextBar()
              }
            }}
            onBlur={closeTextBar}
          />
        </div>
      )}
    </>
  )
}
