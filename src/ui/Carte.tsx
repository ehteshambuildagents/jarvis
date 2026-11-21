/** The glass card every panel is made of: a title row (with an optional action) and a body. */
export function Carte({
  titre,
  action,
  children,
  className = '',
}: {
  titre: string
  action?: React.ReactNode
  children: React.ReactNode
  className?: string
}) {
  return (
    <section className={`pn-card ${className}`}>
      <h3>
        <span className="tick" />
        <span className="pn-titre">{titre}</span>
        {action}
      </h3>
      {children}
    </section>
  )
}

/** A small round refresh button for a card's title row. */
export function Actualiser({ onClick, occupe, label }: { onClick: () => void; occupe: boolean; label: string }) {
  return (
    <button
      type="button"
      className={`pn-mini${occupe ? ' spin' : ''}`}
      onClick={onClick}
      disabled={occupe}
      aria-label={label}
      title={label}
    >
      ↻
    </button>
  )
}
