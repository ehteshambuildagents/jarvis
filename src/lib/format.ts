const hm = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' })

/** 14:05 from a timestamp. */
export const heure = (ms: number) => hm.format(ms)
