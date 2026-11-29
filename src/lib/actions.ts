/**
 * How the buttons reach App.
 *
 * App registers these callbacks once; the components call them. It used to be
 * DOM events on `window`, which meant any script running in the page could open
 * the microphone or send a request to the agent just by dispatching one. A
 * registered callback is not reachable from outside the app's own modules.
 */

type Handlers = {
  /** Push-to-talk: the MICRO button went down (true) or came up (false). */
  ptt: (down: boolean) => void
  /** Ask JARVIS something exactly as if it had been typed in the text bar. */
  demander: (text: string) => void
  /** The Space key, in always-listening mode. */
  space: () => void
}

let handlers: Handlers | null = null

export function registerActions(next: Handlers | null) {
  handlers = next
}

/** Releasing twice is harmless. */
export function ptt(down: boolean) {
  handlers?.ptt(down)
}

export function pressSpace() {
  handlers?.space()
}

export function demander(texte: string) {
  handlers?.demander(texte)
}
