/** Small bridges from the buttons to App, kept out of the component files. */

/** Push-to-talk: the MICRO button went down (true) or came up (false). App
 *  listens and opens or closes the microphone. Releasing twice is harmless. */
export function ptt(down: boolean) {
  window.dispatchEvent(new CustomEvent('jarvis:ptt', { detail: down ? 'down' : 'up' }))
}

/** Same Space key press the keyboard handler listens for (always-listening mode). */
export function pressSpace() {
  window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', key: ' ', bubbles: true }))
}

/** Ask JARVIS something exactly as if it had been typed in the text bar. */
export function demander(texte: string) {
  window.dispatchEvent(new CustomEvent('jarvis:demande', { detail: texte }))
}
