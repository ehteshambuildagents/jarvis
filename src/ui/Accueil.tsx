import { useEffect, useState } from 'react'
import { ACCUEIL, COMPANY_NAME, OWNER_NAME } from '../config'
import { grouperParJour } from '../lib/agenda-jours'
import { useJob } from '../lib/jobs'
import { useSuivi } from '../lib/suivi'
import { chiffres, euros, jourISO, relances, salutation, tachesTriees } from '../lib/suivi-calc'
import { useStore } from '../store'
import './accueil.css'

/** How long the welcome screen stays before it fades by itself. */
const DUREE_MS = 11_000
const SORTIE_MS = 700

const jour = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })
const hm = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' })

/**
 * The start-up presentation: shown once the screen has booted, silent, and gone
 * after a few seconds or at a click / Enter. It only presents what the panels
 * already hold — nothing here asks for anything new.
 */
export function Accueil() {
  const phase = useStore((s) => s.phase)
  const [etat, setEtat] = useState<'cache' | 'visible' | 'sortie'>('cache')
  const [phasePrec, setPhasePrec] = useState(phase)
  const agenda = useJob('agenda')
  const site = useJob('site')
  const devis = useJob('devis')
  const google = useJob('visibilite')
  const { chantiers, taches } = useSuivi()

  // Appears when the boot sequence hands over, not before and never again until the next power-up.
  // Decided during the render that sees the phase change (not in an effect, which runs a frame
  // later): the welcome screen and the boot's burst of light must land in the very same frame.
  if (phase !== phasePrec) {
    setPhasePrec(phase)
    if (ACCUEIL && phasePrec === 'boot' && phase !== 'boot' && phase !== 'offline') setEtat('visible')
    else if (phase === 'offline') setEtat('cache')
  }

  const passer = () => setEtat((e) => (e === 'visible' ? 'sortie' : e))

  useEffect(() => {
    if (etat !== 'visible') return
    const reduit = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    const minuteur = setTimeout(passer, reduit ? 6000 : DUREE_MS)
    const touche = (e: KeyboardEvent) => {
      if (e.key === 'Enter' || e.key === 'Escape') passer()
    }
    window.addEventListener('keydown', touche)
    return () => {
      clearTimeout(minuteur)
      window.removeEventListener('keydown', touche)
    }
  }, [etat])

  useEffect(() => {
    if (etat !== 'sortie') return
    const id = setTimeout(() => setEtat('cache'), SORTIE_MS)
    return () => clearTimeout(id)
  }, [etat])

  // Someone reaching for the microphone is done reading.
  useEffect(() => {
    if (etat === 'visible' && phase === 'listening') passer()
  }, [phase, etat])

  if (etat === 'cache') return null

  const maintenant = new Date()
  const aujourdhui = jourISO(maintenant)
  const c = chiffres(chantiers, aujourdhui)
  const nbRelances = relances(chantiers, aujourdhui).length
  const nbTaches = tachesTriees(taches, aujourdhui).filter((t) => !t.fait).length
  const evenements = agenda.data?.events ?? []
  const aVenir = agenda.data?.upcoming ? grouperParJour(agenda.data.upcoming, aujourdhui, 3) : null
  const titre = `${salutation(maintenant.getHours())} ${OWNER_NAME}`

  return (
    <div
      className={`ac${etat === 'sortie' ? ' sortie' : ''}`}
      role="dialog"
      aria-label={`Accueil : ${titre}`}
      onClick={passer}
    >
      <div className="ac-anneaux" aria-hidden="true">
        <span /> <span /> <span />
      </div>

      <div className="ac-centre">
        <p className="ac-marque">J.A.R.V.I.S. · {COMPANY_NAME}</p>
        <h1 className="ac-titre" aria-hidden="true">
          {[...titre].map((ch, i) => (
            <span key={i} className="ac-lettre" style={{ ['--i' as string]: i }}>
              {ch === ' ' ? ' ' : ch}
            </span>
          ))}
        </h1>
        <p className="ac-date">
          {jour.format(maintenant)} · {hm.format(maintenant)}
        </p>
        <span className="ac-trait" aria-hidden="true" />

        <div className="ac-tuiles">
          <section className="ac-tuile" style={{ ['--n' as string]: 0 }}>
            <h2>Aujourd’hui</h2>
            {!agenda.data && agenda.loading && <p className="ac-note">Lecture de votre agenda…</p>}
            {!agenda.data && !agenda.loading && <p className="ac-note">{agenda.error ? 'Agenda indisponible' : '—'}</p>}
            {agenda.data && evenements.length === 0 && <p className="ac-note">Rien de prévu aujourd’hui.</p>}
            <ul>
              {evenements.slice(0, 4).map((e, i) => (
                <li key={i}>
                  <span className="ac-h">{e.allDay ? 'Journée' : e.start}</span>
                  <span>{e.title}</span>
                </li>
              ))}
            </ul>
            {evenements.length > 4 && <p className="ac-note">+ {evenements.length - 4} autre{evenements.length > 5 ? 's' : ''}</p>}
            {aVenir && (
              <>
                <p className="ac-sous">À venir</p>
                {aVenir.total === 0 && <p className="ac-note">Rien les 7 prochains jours.</p>}
                <ul>
                  {aVenir.groupes.flatMap((g) =>
                    g.items.map((e, i) => (
                      <li key={`${g.date}-${i}`}>
                        <span className="ac-h">{g.libelle}</span>
                        <span>
                          {e.allDay ? '' : `${e.start} · `}
                          {e.title}
                        </span>
                      </li>
                    )),
                  )}
                </ul>
                {aVenir.reste > 0 && <p className="ac-note">+ {aVenir.reste} autre{aVenir.reste > 1 ? 's' : ''}</p>}
              </>
            )}
          </section>

          <section className="ac-tuile" style={{ ['--n' as string]: 1 }}>
            <h2>L’entreprise</h2>
            <p className="ac-grand">{euros(c.caMois)}</p>
            <p className="ac-note">HT facturé ce mois-ci · {euros(c.caAnnee)} HT cette année</p>
            <ul>
              <li><span className="ac-h">{c.devisEnAttente.nombre}</span><span>devis en attente · {euros(c.devisEnAttente.montant)}</span></li>
              <li><span className={`ac-h${nbRelances ? ' alerte' : ''}`}>{nbRelances}</span><span>relance{nbRelances > 1 ? 's' : ''} à faire</span></li>
              <li><span className="ac-h">{nbTaches}</span><span>chose{nbTaches > 1 ? 's' : ''} à faire</span></li>
            </ul>
          </section>

          <section className="ac-tuile" style={{ ['--n' as string]: 2 }}>
            <h2>En ligne</h2>
            <p className="ac-grand">
              {site.data ? (
                <>
                  <span className={`ac-pt ${site.data.up ? 'ok' : 'ko'}`} />
                  {site.data.up ? 'Site en ligne' : 'Site hors ligne'}
                </>
              ) : (
                '…'
              )}
            </p>
            <ul>
              <li>
                <span className="ac-h">{devis.data ? devis.data.count : '…'}</span>
                <span>demande{(devis.data?.count ?? 0) > 1 ? 's' : ''} de devis (14 jours)</span>
              </li>
              <li>
                <span className="ac-h">{google.data && !google.data.unavailable ? google.data.clicks : '…'}</span>
                <span>{google.data?.unavailable ? 'Google : indisponible' : 'clics Google (28 jours)'}</span>
              </li>
            </ul>
          </section>
        </div>

        <p className="ac-aide">Cliquez ou Entrée pour continuer · maintenez MICRO, Espace ou ⌘ pour parler</p>
      </div>

      <span className="ac-barre" aria-hidden="true" style={{ ['--duree' as string]: `${DUREE_MS}ms` }} />
    </div>
  )
}
