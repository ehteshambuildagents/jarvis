import { useRef, useState } from 'react'
import { BRIDGE_HTTP_URL } from '../config'
import { Carte } from './Carte'

/**
 * « Vérifier un client » (bridge/entreprise.mjs). Nothing is looked up until the form is sent: typing alone sends
 * nothing. Everything received is printed as text; links are only followed when they point at bodacc.fr.
 */
type Resume = { siren: string; nom: string; commune: string; codePostal: string; activite: string; fermee: boolean }
type Annonce = { date: string | null; famille: string; libelle: string; detail: string; url: string | null }
type Fiche = Resume & {
  adresse: string
  creation: string | null
  fermeture: string | null
  dirigeants: { nom: string; role: string }[]
  niveau: 'rouge' | 'orange' | 'ok' | 'inconnu'
  raisons: string[]
  alertes: Annonce[]
  recentes: Annonce[]
  totalAnnonces: number
}

const VERDICT: Record<Fiche['niveau'], string> = {
  rouge: 'ALERTE',
  orange: 'À SURVEILLER',
  ok: 'AUCUNE ALERTE TROUVÉE',
  inconnu: 'NON VÉRIFIÉ',
}

const jour = (d: string | null) => (d ? d.split('-').reverse().join('/') : '—')

async function lire<T>(chemin: string): Promise<T> {
  let res: Response
  try {
    res = await fetch(`${BRIDGE_HTTP_URL}${chemin}`, { signal: AbortSignal.timeout(25_000) })
  } catch {
    throw new Error('pont injoignable')
  }
  const corps = (await res.json().catch(() => ({}))) as { ok?: boolean; erreur?: string }
  if (!res.ok || !corps.ok) throw new Error(corps.erreur ?? `pont : erreur ${res.status}`)
  return corps as T
}

function Annonces({ titre, liste }: { titre: string; liste: Annonce[] }) {
  if (!liste.length) return null
  return (
    <>
      <p className="vc-titre">{titre}</p>
      <ul className="vc-annonces">
        {liste.map((a, i) => (
          <li key={i}>
            <span className="vc-date">{jour(a.date)}</span> {a.libelle}
            {a.detail && <span className="vc-detail"> — {a.detail}</span>}
            {a.url && (
              <a href={a.url} target="_blank" rel="noreferrer noopener" aria-label="Ouvrir l’annonce au BODACC">
                {' '}
                ↗
              </a>
            )}
          </li>
        ))}
      </ul>
    </>
  )
}

export function CarteClient() {
  const [saisie, setSaisie] = useState('')
  const [resultats, setResultats] = useState<{ liste: Resume[]; total: number } | null>(null)
  const [fiche, setFiche] = useState<Fiche | null>(null)
  const [attente, setAttente] = useState(false)
  const [erreur, setErreur] = useState<string | null>(null)
  // Only the latest request may write to the card: a slow earlier answer must not show another company.
  const tour = useRef(0)

  async function executer<T>(travail: () => Promise<T>, appliquer: (v: T) => void) {
    const moi = ++tour.current
    setAttente(true)
    setErreur(null)
    try {
      const v = await travail()
      if (moi === tour.current) appliquer(v)
    } catch (e) {
      if (moi === tour.current) setErreur(e instanceof Error ? e.message : 'erreur')
    } finally {
      if (moi === tour.current) setAttente(false)
    }
  }

  const ouvrir = (siren: string) => {
    setFiche(null)
    void executer(() => lire<Fiche>(`/entreprise/fiche?siren=${siren}`), setFiche)
  }

  const chercher = () => {
    const q = saisie.trim()
    if (q.length < 2) return
    setFiche(null)
    setResultats(null)
    void executer(
      () => lire<{ resultats: Resume[]; total: number }>(`/entreprise/recherche?q=${encodeURIComponent(q)}`),
      (r) => {
        setResultats({ liste: r.resultats, total: r.total })
        if (r.resultats.length === 1) ouvrir(r.resultats[0].siren)
      },
    )
  }

  const effacer = () => {
    tour.current++
    setSaisie('')
    setResultats(null)
    setFiche(null)
    setErreur(null)
    setAttente(false)
  }

  return (
    <Carte
      titre="Vérifier un client"
      action={
        resultats || fiche || erreur ? (
          <button type="button" className="pn-mini" onClick={effacer} aria-label="Effacer la vérification" title="Effacer">
            ×
          </button>
        ) : null
      }
    >
      <form
        className="vc-form"
        onSubmit={(e) => {
          e.preventDefault()
          chercher()
        }}
      >
        <input className="pn-input" value={saisie} maxLength={100} placeholder="Nom ou SIREN" aria-label="Nom ou SIREN de l’entreprise" onChange={(e) => setSaisie(e.target.value)} />
        <button type="submit" className="pn-btn" disabled={saisie.trim().length < 2 || attente}>
          VÉRIFIER
        </button>
      </form>

      {attente && <p className="pn-note">Lecture des registres…</p>}
      {erreur && <p className="pn-note pn-err">{erreur}</p>}

      {resultats && !fiche && !attente && (
        <>
          {resultats.liste.length === 0 && <p className="pn-note">Aucune entreprise trouvée.</p>}
          <ul className="vc-resultats">
            {resultats.liste.map((r) => (
              <li key={r.siren}>
                <button type="button" onClick={() => ouvrir(r.siren)}>
                  <strong>{r.nom}</strong>
                  <span>
                    {r.codePostal} {r.commune} · {r.siren}
                    {r.fermee ? ' · FERMÉE' : ''}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {resultats.total > resultats.liste.length && <p className="pn-note">{resultats.total} résultats : précisez (commune, code postal) ou saisissez le SIREN.</p>}
        </>
      )}

      {fiche && (
        <div className="vc-fiche">
          <div className={`vc-verdict ${fiche.niveau}`} role="status">
            <strong>{VERDICT[fiche.niveau]}</strong>
            {fiche.raisons.map((r) => (
              <span key={r}>{r}</span>
            ))}
            {fiche.niveau === 'ok' && <span>aucune annonce d’alerte rattachée à ce SIREN : ce n’est pas une garantie de solvabilité</span>}
          </div>
          <p className="vc-nom">{fiche.nom}</p>
          <p className="pn-note">
            SIREN {fiche.siren} · activité {fiche.activite || '—'}
            <br />
            {fiche.adresse || '—'}
            <br />
            créée le {jour(fiche.creation)}
            {fiche.fermee ? ` · fermée${fiche.fermeture ? ` le ${jour(fiche.fermeture)}` : ''}` : ' · en activité'}
          </p>
          {fiche.dirigeants.length > 0 && (
            <>
              <p className="vc-titre">Dirigeants</p>
              <ul className="vc-annonces">
                {fiche.dirigeants.map((d, i) => (
                  <li key={i}>
                    {d.nom}
                    {d.role && <span className="vc-detail"> — {d.role}</span>}
                  </li>
                ))}
              </ul>
            </>
          )}
          <Annonces titre="Annonces d’alerte" liste={fiche.alertes} />
          <Annonces titre={`Dernières annonces (${fiche.totalAnnonces})`} liste={fiche.recentes} />
          <p className="pn-note vc-source">Registres publics : INSEE / RNE et BODACC. Certaines annonces sans numéro de registre peuvent échapper à la recherche.</p>
        </div>
      )}
    </Carte>
  )
}
