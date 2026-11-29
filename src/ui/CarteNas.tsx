import { useCallback, useEffect, useState } from 'react'
import { BRIDGE_HTTP_URL } from '../config'
import { useStore } from '../store'
import { Actualiser, Carte } from './Carte'

/** The NAS card (bridge/nas.mjs): reachable or not, volumes, disks, and two shortcuts. Read-only. */
type Etat = {
  configure: boolean
  admin: string | null
  enLigne: boolean
  message: string | null
  niveau: 'normal' | 'attention' | 'alerte' | 'inconnu'
  volumes: { nom: string; etat: string; total: number | null; utilise: number | null; pct: number | null }[]
  disques: { nom: string; etat: string; smart: string | null; temperature: number | null }[]
}

const RELECTURE_MS = 5 * 60_000

const taille = (o: number) => (o >= 1e12 ? `${(o / 1e12).toFixed(1).replace('.', ',')} To` : `${Math.round(o / 1e9)} Go`)

export function CarteNas() {
  const phase = useStore((s) => s.phase)
  const actif = phase !== 'offline' && phase !== 'boot'
  const [etat, setEtat] = useState<Etat | null>(null)
  const [erreur, setErreur] = useState<string | null>(null)
  const [occupe, setOccupe] = useState(false)

  const lire = useCallback(async (forcer = false) => {
    setOccupe(true)
    try {
      const res = await fetch(`${BRIDGE_HTTP_URL}/nas/etat${forcer ? '?forcer=1' : ''}`, { signal: AbortSignal.timeout(30_000) })
      if (!res.ok) throw new Error(`pont : erreur ${res.status}`)
      setEtat((await res.json()) as Etat)
      setErreur(null)
    } catch {
      setErreur('pont injoignable')
    } finally {
      setOccupe(false)
    }
  }, [])

  // Nothing is asked before power-up, like the other panels.
  useEffect(() => {
    if (!actif) return
    void lire()
    const id = setInterval(() => void lire(), RELECTURE_MS)
    return () => clearInterval(id)
  }, [actif, lire])

  const finder = () => {
    void fetch(`${BRIDGE_HTTP_URL}/nas/finder`, { method: 'POST' }).catch(() => setErreur('pont injoignable'))
  }

  return (
    <Carte titre="NAS" action={<Actualiser onClick={() => void lire(true)} occupe={occupe} label="Relire l’état du NAS" />}>
      {!etat && !erreur && <p className="pn-note">Lecture du NAS…</p>}
      {erreur && <p className="pn-note pn-err">{erreur}</p>}
      {etat && (
        <>
          <p className={`nas-etat ${!etat.enLigne ? 'alerte' : etat.niveau}`}>
            <span className="nas-point" aria-hidden="true" />
            {!etat.enLigne ? 'HORS LIGNE' : etat.niveau === 'alerte' ? 'EN LIGNE · ALERTE' : etat.niveau === 'attention' ? 'EN LIGNE · PRESQUE PLEIN' : etat.niveau === 'normal' ? 'EN LIGNE · TOUT VA BIEN' : 'EN LIGNE'}
          </p>
          {etat.volumes.map((v) => (
            <div key={v.nom} className="nas-volume">
              <div className="nas-ligne">
                <span>{v.nom.replace(/^\//, '')}</span>
                <span>{v.total !== null && v.utilise !== null ? `${taille(v.total - v.utilise)} libres sur ${taille(v.total)}` : v.etat}</span>
              </div>
              {v.pct !== null && (
                <div className="nas-jauge" role="img" aria-label={`${v.pct} % occupé`}>
                  <span style={{ width: `${Math.min(100, v.pct)}%` }} className={v.pct >= 90 ? 'plein' : ''} />
                </div>
              )}
            </div>
          ))}
          {etat.disques.map((d) => {
            const bon = d.etat === 'normal' && (!d.smart || d.smart === 'normal')
            return (
              <div key={d.nom} className={`nas-ligne${bon ? '' : ' nas-mauvais'}`}>
                <span>{d.nom}</span>
                <span>
                  {bon ? 'normal' : [d.etat, d.smart].filter(Boolean).join(' · ')}
                  {d.temperature !== null ? ` · ${d.temperature} °C` : ''}
                </span>
              </div>
            )
          })}
          {etat.message && <p className="pn-note">{etat.message}</p>}
          {etat.configure && (
            <div className="nas-actions">
              <button type="button" className="pn-btn" onClick={finder} disabled={!etat.enLigne}>
                DOSSIERS
              </button>
              {etat.admin && (
                <a className="pn-btn" href={etat.admin} target="_blank" rel="noreferrer noopener">
                  ADMINISTRATION
                </a>
              )}
            </div>
          )}
        </>
      )}
    </Carte>
  )
}
