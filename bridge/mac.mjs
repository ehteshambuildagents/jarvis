import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk'
import { z } from 'zod'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const run = promisify(execFile)

/**
 * JARVIS's hands on the Mac, through AppleScript.
 *
 * Every value reaches AppleScript as an argument (`on run argv`), never spliced
 * into the script text, so a voice-transcribed name cannot inject code. Names
 * are also checked against a conservative pattern before they get that far.
 *
 * Level N2 (see niveaux.mjs): the tools that act ask for a spoken yes, which
 * the user can turn into "toujours". The read-only ones run freely.
 *
 * macOS permissions this needs, granted to the app that launched Node:
 *   Automation (System Events, Finder)   — open/quit apps, list apps
 *   Accessibilité                        — mac_keystroke only
 * macOS asks the first time each is used.
 */

const NAME = /^[\p{L}\p{N} ._&+'-]{1,60}$/u
const ok = (text) => ({ content: [{ type: 'text', text }] })
const fail = (text) => ({ content: [{ type: 'text', text }], isError: true })

async function osa(script, ...args) {
  const { stdout } = await run('osascript', ['-e', script, ...args], { timeout: 10_000 })
  return stdout.trim()
}

const KEYS = {
  return: 36, tab: 48, space: 49, escape: 53, delete: 51,
  left: 123, right: 124, down: 125, up: 126,
}
const MODS = { command: 'command down', option: 'option down', control: 'control down', shift: 'shift down' }

export function macAvailable() {
  return process.platform === 'darwin'
}

export function macServer() {
  return createSdkMcpServer({
    name: 'jarvis_mac',
    version: '1.0.0',
    instructions:
      'Control of the Mac JARVIS runs on: open and quit apps, volume, ' +
      'notifications, a single keystroke. Say what you are about to do in one ' +
      'short sentence; some actions need the user to confirm by voice.',
    tools: [
      tool(
        'mac_frontmost_app',
        'Which app is in front right now.',
        {},
        async () => {
          try {
            return ok(await osa('tell application "System Events" to get name of first application process whose frontmost is true'))
          } catch (e) {
            return fail(`Could not read the front app: ${e.message}`)
          }
        },
      ),

      tool(
        'mac_list_running_apps',
        'The apps currently open on the Mac (visible ones, no background helpers).',
        {},
        async () => {
          try {
            const out = await osa('tell application "System Events" to get name of every application process whose background only is false')
            return ok(out)
          } catch (e) {
            return fail(`Could not list apps: ${e.message}`)
          }
        },
      ),

      tool(
        'mac_get_volume',
        'The current output volume, 0 to 100.',
        {},
        async () => {
          try {
            return ok(`${await osa('output volume of (get volume settings)')}`)
          } catch (e) {
            return fail(`Could not read the volume: ${e.message}`)
          }
        },
      ),

      tool(
        'mac_set_volume',
        'Set the output volume. Level is 0 (silent) to 100.',
        { level: z.coerce.number().int().min(0).max(100).describe('0 to 100.') },
        async ({ level }) => {
          try {
            await osa('on run argv\nset volume output volume (item 1 of argv as integer)\nend run', String(level))
            return ok(`Volume set to ${level}.`)
          } catch (e) {
            return fail(`Could not set the volume: ${e.message}`)
          }
        },
      ),

      tool(
        'mac_open_app',
        'Open or bring forward an app by its name, e.g. "Safari", "Notes", "Calendrier".',
        { name: z.string().describe('The app name as shown in Finder.') },
        async ({ name }) => {
          if (!NAME.test(name)) return fail('That is not a usable app name.')
          try {
            await run('open', ['-a', name], { timeout: 10_000 })
            return ok(`${name} opened.`)
          } catch {
            return fail(`No app called "${name}" could be opened.`)
          }
        },
      ),

      tool(
        'mac_quit_app',
        'Quit an app politely by its name. Unsaved work makes the app ask first.',
        { name: z.string().describe('The app name as shown in Finder.') },
        async ({ name }) => {
          if (!NAME.test(name)) return fail('That is not a usable app name.')
          try {
            await osa('on run argv\ntell application (item 1 of argv) to quit\nend run', name)
            return ok(`${name} asked to quit.`)
          } catch (e) {
            return fail(`Could not quit "${name}": ${e.message}`)
          }
        },
      ),

      tool(
        'mac_notify',
        'Show a macOS notification with a short title and message.',
        {
          title: z.string().max(80).describe('Short title.'),
          message: z.string().max(200).describe('The message.'),
        },
        async ({ title, message }) => {
          try {
            await osa(
              'on run argv\ndisplay notification (item 2 of argv) with title (item 1 of argv)\nend run',
              title,
              message,
            )
            return ok('Notification shown.')
          } catch (e) {
            return fail(`Could not show the notification: ${e.message}`)
          }
        },
      ),

      tool(
        'mac_keystroke',
        'Press one key, optionally with modifiers, in the app that is in front. ' +
          'Key is a single character or one of: return, tab, space, escape, delete, left, right, up, down.',
        {
          key: z.string().min(1).max(10).describe('One character, or a named key.'),
          modifiers: z
            .array(z.enum(['command', 'option', 'control', 'shift']))
            .max(4)
            .default([])
            .describe('Modifier keys held during the press.'),
        },
        async ({ key, modifiers }) => {
          const using = modifiers.map((m) => MODS[m]).join(', ')
          const clause = using ? ` using {${using}}` : ''
          try {
            if (KEYS[key] !== undefined) {
              await osa(`tell application "System Events" to key code ${KEYS[key]}${clause}`)
            } else if ([...key].length === 1) {
              await osa(
                `on run argv\ntell application "System Events" to keystroke (item 1 of argv)${clause}\nend run`,
                key,
              )
            } else {
              return fail('Unknown key.')
            }
            return ok('Key pressed.')
          } catch (e) {
            return fail(
              `Could not press the key — macOS may need Accessibilité turned on for the app running JARVIS. ${e.message}`,
            )
          }
        },
      ),
    ],
  })
}
