import { useEffect, useState } from 'react'
import { useStore } from '../store'
import { effacerHistorique, groupSeances, useHistorique } from '../lib/historique'
import { attendreAgenda, useAgenda } from '../lib/agenda'
import { dayKey } from '../lib/agenda-reponse'
import { demander } from '../lib/actions'
import { Galaxie } from './Galaxie'

/**
 * The permanent panels: clock, linked systems and today's agenda on the left,
 * the galaxy and the latest séances on the right. Always on screen — nothing
 * here depends on pressing a button. FOCUS (key F) hides them all at once.
 *
 * Nothing is invented. The clock reads the machine, the systems are what the
 * bridge reported, the séances and the galaxy come from the local history, and
 * the agenda is JARVIS's own last answer to "what is on my agenda today".
 */

const DEMANDE_AGENDA = "Qu'est-ce que j'ai à mon agenda aujourd'hui ?"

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

function Carte({ titre, children, className = '' }: { titre: string; children: React.ReactNode; className?: string }) {
  return (
    <section className={`pn-card ${className}`}>
      <h3>
        <span className="tick" />
        {titre}
      </h3>
      {children}
    </section>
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

function CarteAgenda() {
  const phase = useStore((s) => s.phase)
  const agenda = useAgenda()
  const peutDemander = phase !== 'offline' && phase !== 'boot'
  const aujourdhui = agenda ? agenda.day === dayKey(Date.now()) : false

  const actualiser = () => {
    attendreAgenda()
    demander(DEMANDE_AGENDA)
  }

  return (
    <Carte titre="Agenda du jour">
      {agenda ? (
        <>
          <p className="pn-meta">
            {aujourdhui
              ? `Mis à jour à ${hm.format(agenda.at)}`
              : `Ancien — ${jourCourt.format(agenda.at)} à ${hm.format(agenda.at)}`}
          </p>
          <p className={`pn-text${aujourdhui ? '' : ' old'}`}>{agenda.text}</p>
        </>
      ) : (
        <p className="pn-note">Pas encore chargé. Jarvis lit votre agenda quand vous le lui demandez.</p>
      )}
      <button type="button" className="pn-btn" onClick={actualiser} disabled={!peutDemander}>
        {agenda ? 'ACTUALISER' : 'DEMANDER À JARVIS'}
      </button>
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
        {ui.chrome.systems && <CarteSystemes />}
      </div>
      <div className="pn-col pn-right">
        <Carte titre="Galaxie" className="pn-galaxie">
          <Galaxie />
        </Carte>
        <CarteSeances />
      </div>
    </>
  )
}
