import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import {
  ajouterChantier, ajouterTache, basculerTache, changerStatut, importerChantiers, relancer, supprimerChantier, supprimerTache, useSuivi,
} from '../lib/suivi'
import {
  DELAI_RELANCE_JOURS, STATUTS, euros, jourISO, lireFacturesCsv, relances, tachesTriees, type Statut,
} from '../lib/suivi-calc'
import { Carte } from './Carte'

/** Two clicks to delete: the first arms the button for three seconds, the second confirms. */
function Supprimer({ onConfirm, label }: { onConfirm: () => void; label: string }) {
  const [arme, setArme] = useState(false)
  useEffect(() => {
    if (!arme) return
    const id = setTimeout(() => setArme(false), 3000)
    return () => clearTimeout(id)
  }, [arme])
  return (
    <button
      type="button"
      className={`pn-mini texte${arme ? ' arme' : ''}`}
      onClick={() => (arme ? onConfirm() : setArme(true))}
      aria-label={arme ? `Confirmer : ${label}` : label}
      title={arme ? 'Cliquez encore pour confirmer' : label}
    >
      {arme ? 'SUPPRIMER ?' : '×'}
    </button>
  )
}

const jourCourt = (iso: string) => {
  const [, m, d] = iso.split('-')
  return `${d}/${m}`
}

export function CarteTaches() {
  const { taches } = useSuivi()
  const [texte, setTexte] = useState('')
  const [echeance, setEcheance] = useState('')
  const aujourdhui = jourISO(new Date())
  const triees = tachesTriees(taches, aujourdhui)
  const ouvertes = taches.filter((t) => !t.fait).length

  return (
    <Carte titre={`À faire${ouvertes ? ` · ${ouvertes}` : ''}`}>
      <form
        className="td-form"
        onSubmit={(e) => {
          e.preventDefault()
          if (ajouterTache(texte, echeance || undefined)) {
            setTexte('')
            setEcheance('')
          }
        }}
      >
        <input
          className="pn-input"
          value={texte}
          maxLength={120}
          placeholder="Ajouter une chose à faire…"
          aria-label="Nouvelle chose à faire"
          onChange={(e) => setTexte(e.target.value)}
        />
        <input
          className="pn-input date"
          type="date"
          value={echeance}
          aria-label="Échéance (facultative)"
          onChange={(e) => setEcheance(e.target.value)}
        />
        <button type="submit" className="pn-btn" disabled={!texte.trim()}>
          +
        </button>
      </form>
      {triees.length === 0 && <p className="pn-note">Rien à faire pour le moment.</p>}
      <ul className="td-list">
        {triees.slice(0, 40).map((t) => (
          <li key={t.id} className={`${t.fait ? 'fait' : ''}${t.enRetard ? ' retard' : ''}`}>
            <label>
              <input type="checkbox" checked={t.fait} onChange={() => basculerTache(t.id)} />
              <span className="td-texte">{t.texte}</span>
              {t.echeance && <span className="td-due">{t.enRetard ? 'en retard · ' : ''}{jourCourt(t.echeance)}</span>}
            </label>
            <Supprimer onConfirm={() => supprimerTache(t.id)} label={`Supprimer « ${t.texte} »`} />
          </li>
        ))}
      </ul>
    </Carte>
  )
}

export function CarteRelances() {
  const { chantiers } = useSuivi()
  const aRelancer = relances(chantiers, jourISO(new Date()))
  return (
    <Carte titre={`Relances${aRelancer.length ? ` · ${aRelancer.length}` : ''}`}>
      {aRelancer.length === 0 ? (
        <p className="pn-note">
          Aucun devis à relancer. Un devis « envoyé » apparaît ici après {DELAI_RELANCE_JOURS} jours sans nouvelles.
        </p>
      ) : (
        <ul className="rl-list">
          {aRelancer.map(({ chantier: c, joursSansNouvelles }) => (
            <li key={c.id}>
              <div className="rl-texte">
                <b>{c.client}</b>
                {c.objet && <span> · {c.objet}</span>}
                <span className="rl-meta">
                  {euros(c.montant)} · {joursSansNouvelles} jours sans nouvelles
                </span>
              </div>
              <button type="button" className="pn-btn" onClick={() => relancer(c.id)} title="Marquer comme relancé aujourd’hui">
                RELANCÉ
              </button>
            </li>
          ))}
        </ul>
      )}
    </Carte>
  )
}

/** Open work first, finished and lost last. */
const ORDRE: Record<Statut, number> = { en_cours: 0, accepte: 1, envoye: 2, devis: 3, termine: 4, facture: 5, perdu: 6 }

export function CarteChantiers() {
  const { chantiers } = useSuivi()
  const [ouvert, setOuvert] = useState(false)
  const [client, setClient] = useState('')
  const [objet, setObjet] = useState('')
  const [montant, setMontant] = useState('')
  const [statut, setStatut] = useState<Statut>('devis')
  const fichier = useRef<HTMLInputElement>(null)
  const [bilan, setBilan] = useState('')
  const importer = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]
    e.target.value = '' // lets the same file be chosen again
    if (!f) return
    if (f.size > 1_000_000) return setBilan('Fichier trop gros (1 Mo maximum).')
    try {
      const { chantiers: lus, ignorees, sansHt } = lireFacturesCsv(await f.text())
      const r = importerChantiers(lus)
      const parts = [`${r.ajoutes} ajouté${r.ajoutes > 1 ? 's' : ''}`]
      if (r.dejaLa) parts.push(`${r.dejaLa} déjà présent${r.dejaLa > 1 ? 's' : ''}`)
      if (r.refuses) parts.push(`${r.refuses} refusé${r.refuses > 1 ? 's' : ''} (limite atteinte)`)
      if (sansHt) parts.push(`${sansHt} sans HT (montant TTC repris tel quel)`)
      if (ignorees.length) parts.push(`${ignorees.length} ligne${ignorees.length > 1 ? 's' : ''} ignorée${ignorees.length > 1 ? 's' : ''} : ${ignorees.slice(0, 3).map((x) => `l.${x.ligne} ${x.raison}`).join(' ; ')}`)
      setBilan(`Import : ${parts.join(' · ')}.`)
    } catch {
      setBilan('Import impossible : fichier illisible.')
    }
  }
  const tries = [...chantiers].sort((a, b) => ORDRE[a.statut] - ORDRE[b.statut] || (a.date < b.date ? 1 : -1))

  return (
    <Carte
      titre={`Chantiers & devis${chantiers.length ? ` · ${chantiers.length}` : ''}`}
      action={
        <>
          <button type="button" className="pn-mini texte" onClick={() => fichier.current?.click()} aria-label="Importer un CSV de factures">
            IMPORTER
          </button>
          <button
            type="button"
            className="pn-mini texte"
            onClick={() => setOuvert((o) => !o)}
            aria-expanded={ouvert}
            aria-label="Ajouter un chantier ou un devis"
          >
            {ouvert ? 'FERMER' : '+ AJOUTER'}
          </button>
        </>
      }
    >
      <input ref={fichier} type="file" accept=".csv,text/csv" hidden aria-label="Fichier CSV de factures" onChange={importer} />
      {bilan && <p className="pn-note" role="status">{bilan}</p>}
      {ouvert && (
        <form
          className="ch-form"
          onSubmit={(e) => {
            e.preventDefault()
            if (ajouterChantier({ client, objet, montant, statut })) {
              setClient('')
              setObjet('')
              setMontant('')
              setStatut('devis')
              setOuvert(false)
            }
          }}
        >
          <input className="pn-input" value={client} maxLength={60} placeholder="Client" aria-label="Client" onChange={(e) => setClient(e.target.value)} />
          <input className="pn-input" value={objet} maxLength={80} placeholder="Chantier (volets, terrasse…)" aria-label="Chantier" onChange={(e) => setObjet(e.target.value)} />
          <div className="ch-ligne">
            <input className="pn-input" value={montant} inputMode="decimal" placeholder="Montant € HT" aria-label="Montant en euros" onChange={(e) => setMontant(e.target.value)} />
            <select className="pn-input" value={statut} aria-label="Statut" onChange={(e) => setStatut(e.target.value as Statut)}>
              {STATUTS.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </div>
          <button type="submit" className="pn-btn" disabled={!client.trim()}>
            ENREGISTRER
          </button>
        </form>
      )}
      {tries.length === 0 && !ouvert && <p className="pn-note">Aucun chantier ni devis enregistré. Ajoutez le premier.</p>}
      <ul className="ch-list">
        {tries.map((c) => (
          <li key={c.id} className={`st-${c.statut}`}>
            <div className="ch-top">
              <span className="ch-client">{c.client}</span>
              <span className="ch-montant">{euros(c.montant)}</span>
            </div>
            {c.objet && <div className="ch-objet">{c.objet}</div>}
            <div className="ch-bas">
              <select
                className="pn-input statut"
                value={c.statut}
                aria-label={`Statut de ${c.client}`}
                onChange={(e) => changerStatut(c.id, e.target.value as Statut)}
              >
                {STATUTS.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
              <span className="ch-date">{jourCourt(c.date)}</span>
              <Supprimer onConfirm={() => supprimerChantier(c.id)} label={`Supprimer ${c.client}`} />
            </div>
          </li>
        ))}
      </ul>
    </Carte>
  )
}
