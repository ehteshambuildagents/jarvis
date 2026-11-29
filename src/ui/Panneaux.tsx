import { CarteAmpoule } from './CarteAmpoule'
import { CarteClient } from './CarteClient'
import { CarteNas } from './CarteNas'
import { useEffect, useState } from 'react'
import { useStore } from '../store'
import { Carte } from './Carte'
import { CarteAgenda } from './PanneauAgenda'
import { CarteChiffres } from './SuiviChiffres'
import { CarteChantiers, CarteRelances, CarteTaches } from './SuiviListes'
import './suivi.css'
import { effacerHistorique, groupSeances, useHistorique } from '../lib/historique'

/**
 * The permanent panels. Left: clock, today's agenda (Google Calendar, read by the
 * bridge), linked systems. Right: the business follow-up (turnover, site, quote
 * requests, Google visibility), to-dos, follow-ups, jobs and quotes, then the
 * latest séances. Always on screen; FOCUS (key F) hides them all.
 *
 * Nothing is invented. The clock reads the machine, the systems are what the
 * bridge reported, the agenda and the three online figures come from the bridge's
 * read-only jobs, and the quotes, jobs and to-dos are what you typed (kept in this
 * browser only).
 */

const jour = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })
const hm = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' })
const jourCourt = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' })

function Horloge() {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000)
    return () => clearInterval(id)
  }, [])
  const h = String(now.getHours()).padStart(2, '0')
  const m = String(now.getMinutes()).padStart(2, '0')
  const s = String(now.getSeconds()).padStart(2, '0')
  return (
    <div className="pn-clock" aria-label={`${h} heures ${m}`}>
      <div>
        <span className="pn-time">
          {h}:{m}
        </span>
        <span className="pn-sec">{s}</span>
      </div>
      <div className="pn-date">{jour.format(now)}</div>
    </div>
  )
}

/** Most chips shown before the rest collapse into "+N". */
const MAX_PASTILLES = 8

function CarteSystemes() {
  const connected = useStore((s) => s.connected)
  // "claude.ai Firecrawl" -> "Firecrawl": the prefix says where it comes from, not what it is.
  const noms = [...connected.map((c) => c.replace(/^claude\.ai\s+/i, '')), 'Web']
  const visibles = noms.slice(0, MAX_PASTILLES)
  const reste = noms.length - visibles.length
  return (
    <Carte titre={`Systèmes reliés · ${noms.length}`}>
      {connected.length === 0 && <p className="pn-note">Aucun système relié pour le moment.</p>}
      <ul className="pn-chips">
        {visibles.map((n) => (
          <li key={n}>{n}</li>
        ))}
        {reste > 0 && (
          <li className="more" title={noms.slice(MAX_PASTILLES).join(', ')}>
            +{reste}
          </li>
        )}
      </ul>
    </Carte>
  )
}

function CarteSeances() {
  const entries = useHistorique()
  const seances = groupSeances(entries).slice(-4).reverse()
  const [confirmer, setConfirmer] = useState(false)

  return (
    <Carte titre="Dernières séances">
      {seances.length === 0 ? (
        <p className="pn-note">Aucun échange enregistré pour le moment.</p>
      ) : (
        <ul className="pn-list pn-seances">
          {seances.map((s) => {
            const premiere = s.entries.find((e) => e.role === 'user') ?? s.entries[0]
            return (
              <li key={s.start}>
                <span className="pn-when">
                  {jourCourt.format(s.start)} · {hm.format(s.start)}
                </span>
                <span className="pn-what">{premiere.text}</span>
              </li>
            )
          })}
        </ul>
      )}
      {entries.length > 0 &&
        (confirmer ? (
          <div className="pn-confirm">
            Effacer l’historique de ce navigateur ?
            <span>
              <button
                type="button"
                className="pn-btn"
                onClick={() => {
                  effacerHistorique()
                  setConfirmer(false)
                }}
              >
                OUI
              </button>
              <button type="button" className="pn-btn" onClick={() => setConfirmer(false)}>
                NON
              </button>
            </span>
          </div>
        ) : (
          <button type="button" className="pn-btn pn-ghost" onClick={() => setConfirmer(true)}>
            EFFACER L’HISTORIQUE
          </button>
        ))}
    </Carte>
  )
}

export function Panneaux() {
  const ui = useStore((s) => s.ui)
  return (
    <>
      <div className="pn-col pn-left">
        <Horloge />
        <CarteAgenda />
        <CarteAmpoule />
        <CarteNas />
        {ui.chrome.systems && <CarteSystemes />}
      </div>
      <div className="pn-col pn-right">
        <CarteChiffres />
        <CarteClient />
        <CarteTaches />
        <CarteRelances />
        <CarteChantiers />
        <CarteSeances />
      </div>
    </>
  )
}
