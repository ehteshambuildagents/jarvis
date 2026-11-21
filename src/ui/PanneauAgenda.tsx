import { useEffect, useState } from 'react'
import { useJob } from '../lib/jobs'
import { heure } from '../lib/format'
import { Actualiser, Carte } from './Carte'

const minutes = (hhmm: string | null) => {
  if (!hhmm) return null
  const [h, m] = hhmm.split(':').map(Number)
  return h * 60 + m
}

/** Today's agenda, read from Google Calendar by the bridge (read-only) and shown as a list. */
export function CarteAgenda() {
  const { data, at, loading, error, reload } = useJob('agenda')
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 30_000)
    return () => clearInterval(id)
  }, [])
  const nowMin = now.getHours() * 60 + now.getMinutes()

  const events = data?.events ?? []
  // The next event that has not ended: it is the one to look at.
  const prochain = events.findIndex((e) => {
    if (e.allDay) return false
    const fin = minutes(e.end) ?? (minutes(e.start) ?? 0) + 60
    return fin > nowMin
  })

  return (
    <Carte
      titre="Agenda du jour"
      action={<Actualiser onClick={reload} occupe={loading} label="Actualiser l’agenda" />}
    >
      {!data && loading && <p className="pn-note">Lecture de votre agenda…</p>}
      {!data && !loading && error && (
        <p className="pn-note pn-err">Agenda indisponible : {error}</p>
      )}
      {data && events.length === 0 && <p className="pn-note">Rien de prévu aujourd’hui.</p>}
      {events.length > 0 && (
        <ul className="ag-list">
          {events.map((e, i) => {
            const fin = minutes(e.end) ?? (minutes(e.start) ?? 0) + 60
            const passe = !e.allDay && fin <= nowMin
            return (
              <li key={i} className={`${i === prochain ? 'next' : ''}${passe ? ' past' : ''}`}>
                <span className="ag-time">{e.allDay ? 'Journée' : e.end ? `${e.start}–${e.end}` : e.start}</span>
                <span className="ag-title">{e.title}</span>
                {e.location && <span className="ag-loc">{e.location}</span>}
              </li>
            )
          })}
        </ul>
      )}
      {data && at && (
        <p className="pn-meta">
          Mis à jour à {heure(at)}
          {error ? ` · ${error}` : ''}
        </p>
      )}
    </Carte>
  )
}
