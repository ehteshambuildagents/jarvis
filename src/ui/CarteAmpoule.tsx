import { basculerLampe, debutGlisse, finGlisse, reglerIntensite, reglerTemperature, useLampe } from '../lib/lampe'
import { Carte } from './Carte'

/**
 * The bulb switch, in the left column.
 *
 * The big word is the last ORDER given (instant); the line under it is what Aigostar itself reports, flagged when
 * the two disagree. That is deliberate, not a bug: on this bulb the cloud can keep the old value for 40 s or more
 * after a command that visibly worked, so its reading is never presented as proof (lib/lampe.ts).
 */
export function CarteAmpoule() {
  const l = useLampe()
  const allume = l.allumee === true
  const inconnu = l.allumee === null
  const bloque = l.occupe || !l.ecritures || inconnu

  let message: string | null = null
  if (l.erreur) message = l.erreur
  else if (!l.pret) message = 'Connexion à Aigostar…'
  else if (!l.ecritures) message = 'Écritures désactivées : relancez JARVIS avec les écritures activées.'

  const cloud = l.cloud
    ? `${l.cloud.allumee ? 'allumée' : 'éteinte'}${l.cloud.allumee && l.cloud.luminosite_pct !== null ? ` · ${l.cloud.luminosite_pct} %` : ''}`
    : null

  return (
    <Carte titre={l.nom ? `Ampoule · ${l.nom}` : 'Ampoule'}>
      <button
        type="button"
        role="switch"
        aria-checked={allume}
        aria-label={l.nom ? `Ampoule ${l.nom}` : 'Ampoule'}
        className={`lampe-bouton${allume ? ' on' : ''}${l.occupe ? ' occupe' : ''}`}
        disabled={bloque}
        onClick={() => void basculerLampe()}
      >
        <span className="lampe-pastille" aria-hidden="true" />
        <span className="lampe-mot">{inconnu ? '—' : allume ? 'ALLUMÉE' : 'ÉTEINTE'}</span>
      </button>
      {l.intensite && <Puissance />}
      {l.temperature && <Temperature />}
      {message && <p className={l.erreur ? 'pn-note pn-err' : 'pn-note'}>{message}</p>}
      {!message && cloud && (
        <p className="pn-note">
          {l.source === 'ordre' ? 'dernier ordre · ' : ''}relu : {cloud}
          {l.divergence ? ' — le cloud est en retard, regardez l’ampoule' : ''}
        </p>
      )}
    </Carte>
  )
}

/**
 * One graduated bar, shared by the two settings. Live while dragged; the value shown is the last ORDER given (the
 * cloud's own reading is on the line under the button). `actif` is false while the bulb is off or JARVIS is read-only.
 */
function Barre({
  id,
  titre,
  affichage,
  min,
  max,
  pas,
  valeur,
  actif,
  reperes,
  classe,
  unite,
  onChange,
}: {
  id: string
  titre: string
  affichage: string
  min: number
  max: number
  pas: number
  valeur: number
  actif: boolean
  reperes: number[]
  classe: string
  unite: string
  onChange: (v: number) => void
}) {
  const pct = (k: number) => `${((k - min) / (max - min)) * 100}%`
  return (
    <div className={`lampe-temp${actif ? '' : ' inactive'}`}>
      <div className="lampe-temp-tete">
        <span>{titre}</span>
        <output htmlFor={id}>{affichage}</output>
      </div>
      <input
        id={id}
        type="range"
        className={`lampe-curseur ${classe}`}
        min={min}
        max={max}
        step={pas}
        value={valeur}
        disabled={!actif}
        aria-label={titre}
        aria-valuetext={`${valeur} ${unite}`}
        onPointerDown={debutGlisse}
        onPointerUp={finGlisse}
        onPointerCancel={finGlisse}
        onBlur={finGlisse}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      <div className="lampe-graduation" aria-hidden="true">
        {reperes
          .filter((k) => k >= min && k <= max)
          .map((k) => (
            <span key={k} style={{ left: pct(k) }}>
              <i />
              {k}
            </span>
          ))}
      </div>
    </div>
  )
}

/** Intensity, 1 to 100 %. */
function Puissance() {
  const l = useLampe()
  const t = l.intensite
  if (!t) return null
  const actif = l.allumee === true && l.ecritures
  return (
    <>
      <Barre
        id="lampe-puissance"
        titre="PUISSANCE"
        affichage={t.pct === null ? '—' : `${t.pct} %`}
        min={t.min}
        max={t.max}
        pas={1}
        valeur={t.pct ?? t.min}
        actif={actif}
        reperes={[1, 25, 50, 75, 100]}
        classe="puissance"
        unite="pour cent"
        onChange={reglerIntensite}
      />
      {!actif && l.ecritures && l.allumee === false && <p className="pn-note">Allumez l’ampoule pour régler la puissance et le blanc.</p>}
    </>
  )
}

/** White temperature, in kelvins: warm (2700 K) to cool (6500 K). */
function Temperature() {
  const l = useLampe()
  const t = l.temperature
  if (!t) return null
  return (
    <Barre
      id="lampe-curseur"
      titre="BLANC"
      affichage={t.kelvin === null ? '—' : `${t.kelvin} K`}
      min={t.min}
      max={t.max}
      pas={50}
      valeur={t.kelvin ?? t.min}
      actif={l.allumee === true && l.ecritures}
      reperes={[2700, 3500, 4500, 5500, 6500]}
      classe="blanc"
      unite="kelvins"
      onChange={reglerTemperature}
    />
  )
}
