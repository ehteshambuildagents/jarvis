import { COMPANY_NAME } from '../config'
import { useJob, type Visibilite } from '../lib/jobs'
import { exporterSuivi, useSuivi } from '../lib/suivi'
import { chiffres, euros, jourISO } from '../lib/suivi-calc'
import { heure } from '../lib/format'
import { Actualiser, Carte } from './Carte'

const nombre = new Intl.NumberFormat('fr-FR')
const seconde = (ms: number) => `${(ms / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 2 })} s`

function Kpi({ label, valeur, note }: { label: string; valeur: string; note?: string }) {
  return (
    <div className="kpi">
      <span className="kpi-v">{valeur}</span>
      <span className="kpi-l">{label}</span>
      {note && <span className="kpi-n">{note}</span>}
    </div>
  )
}

/** Download a JSON copy of the quotes and to-dos: browser storage is not a backup. */
function telecharger() {
  const blob = new Blob([exporterSuivi()], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `suivi-${COMPANY_NAME.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${jourISO(new Date())}.json`
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}

function LigneSite() {
  const { data, loading, error, reload } = useJob('site')
  const hote = (() => {
    try {
      return data?.url ? new URL(data.url).host : ''
    } catch {
      return ''
    }
  })()
  const lent = !!data?.up && (data.totalMs ?? 0) > 3000
  return (
    <div className="sv-ligne">
      <span className="sv-nom">Site</span>
      <span className="sv-val">
        {!data && loading && 'Vérification…'}
        {!data && !loading && (error ?? '—')}
        {data && (
          <>
            <span className={`sv-pt ${data.up ? (lent ? 'warn' : 'ok') : 'ko'}`} />
            {data.up ? (lent ? 'En ligne, lent' : 'En ligne') : `Hors ligne${data.status ? ` (${data.status})` : data.error ? ` : ${data.error}` : ''}`}
            {data.up && data.firstByteMs !== undefined && ` · ${seconde(data.firstByteMs)}`}
            {hote && <span className="sv-sub"> {hote}</span>}
          </>
        )}
      </span>
      <Actualiser onClick={reload} occupe={loading} label="Revérifier le site" />
    </div>
  )
}

function LigneDevis() {
  const { data, at, loading, error, reload } = useJob('devis')
  return (
    <div className="sv-bloc">
      <div className="sv-ligne">
        <span className="sv-nom">Devis (Gmail)</span>
        <span className="sv-val">
          {!data && loading && 'Lecture des mails…'}
          {!data && !loading && (error ? `Indisponible : ${error}` : '—')}
          {data && `${data.count} demande${data.count > 1 ? 's' : ''} · 14 jours`}
        </span>
        <Actualiser onClick={reload} occupe={loading} label="Actualiser les demandes de devis" />
      </div>
      {data && data.items.slice(0, 3).map((m, i) => (
        <p key={i} className="sv-mail">
          <b>{m.from}</b> {m.subject}
        </p>
      ))}
      {data && at && error && <p className="pn-meta">Dernier état à {heure(at)} · {error}</p>}
    </div>
  )
}

const variation = (actuel: number, avant: number | undefined) =>
  avant && avant > 0 ? `${actuel >= avant ? '+' : ''}${Math.round(((actuel - avant) / avant) * 100)} %` : null

function Resume({ v }: { v: Visibilite }) {
  if (v.unavailable) return <>Indisponible : {v.reason}</>
  const dc = variation(v.clicks, v.previous?.clicks)
  return (
    <>
      {nombre.format(v.clicks)} clics · {nombre.format(v.impressions)} vues
      {dc && <span className={`sv-var ${dc.startsWith('+') ? 'up' : 'down'}`}> {dc}</span>}
      {v.position > 0 && <span className="sv-sub"> pos. {v.position.toFixed(1).replace('.', ',')}</span>}
    </>
  )
}

function LigneGoogle() {
  const { data, loading, error, reload } = useJob('visibilite')
  return (
    <div className="sv-bloc">
      <div className="sv-ligne">
        <span className="sv-nom">Google · 28 j</span>
        <span className="sv-val">
          {!data && loading && 'Lecture de Search Console…'}
          {!data && !loading && (error ? `Indisponible : ${error}` : '—')}
          {data && <Resume v={data} />}
        </span>
        <Actualiser onClick={reload} occupe={loading} label="Actualiser la visibilité Google" />
      </div>
      {data && !data.unavailable && data.period && <p className="pn-meta">{data.period}</p>}
    </div>
  )
}

export function CarteChiffres() {
  const { chantiers } = useSuivi()
  const c = chiffres(chantiers, jourISO(new Date()))
  return (
    <Carte
      titre={`${COMPANY_NAME} · chiffres`}
      action={
        <button type="button" className="pn-mini texte" onClick={telecharger} title="Télécharger une copie de vos devis, chantiers et tâches">
          EXPORT
        </button>
      }
    >
      <div className="kpi-grille">
        <Kpi label="CA du mois · HT" valeur={euros(c.caMois)} />
        <Kpi label="CA de l’année · HT" valeur={euros(c.caAnnee)} />
        <Kpi label="Carnet à facturer · HT" valeur={euros(c.carnet)} />
        <Kpi
          label="Devis en attente · HT"
          valeur={euros(c.devisEnAttente.montant)}
          note={`${c.devisEnAttente.nombre} devis`}
        />
      </div>
      <LigneSite />
      <LigneDevis />
      <LigneGoogle />
    </Carte>
  )
}
