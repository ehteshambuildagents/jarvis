import { useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { PUSH_TO_TALK } from '../config'
import { useStore } from '../store'

/**
 * Rotating example commands, shown only while idle.
 *
 * A voice interface has no menus — nothing tells you what it can do. This is
 * the affordance. It disappears the moment JARVIS is doing anything, so it
 * never competes with the answer.
 *
 * Each line is phrased the way you'd actually say it, not as a feature name.
 */
const EXAMPLES = [
  'que s’est-il passé en IA cette semaine',
  'génère une image de l’armure Mark Sept',
  'fais une capture d’écran de mon téléphone',
  "qu'est-ce que j'ai à mon agenda demain",
  'cherche le meilleur café près de chez moi',
  'lis-moi l’article du jour sur Hacker News',
  'ouvre mes notifications GitHub',
  "résume ce qu'il y a dans ma boîte mail",
  'trouve-moi une animation de chargement',
  "quel temps fait-il",
]

const ROTATE_MS = 4200

export function Suggestions() {
  const phase = useStore((s) => s.phase)
  const turns = useStore((s) => s.turns)
  const [i, setI] = useState(0)

  useEffect(() => {
    const id = setInterval(() => setI((n) => (n + 1) % EXAMPLES.length), ROTATE_MS)
    return () => clearInterval(id)
  }, [])

  // Only while genuinely idle, and only until the first exchange — once the
  // user knows how it works, the prompt is just clutter.
  if (phase !== 'dormant' || turns.length > 0) return null

  return (
    <div className="suggest">
      <span className="suggest-lead">essayez</span>
      <AnimatePresence mode="wait">
        <motion.span
          key={i}
          className="suggest-text"
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -6 }}
          transition={{ duration: 0.35 }}
        >
          {PUSH_TO_TALK ? `maintenez MICRO : « ${EXAMPLES[i]} »` : `« hey jarvis, ${EXAMPLES[i]} »`}
        </motion.span>
      </AnimatePresence>
    </div>
  )
}
