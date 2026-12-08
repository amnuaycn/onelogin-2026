// Minimal SVG sequence diagram so the guide needs no diagram library.
// A step is [from, to, label]; from === to draws a self-action box; a "reply" step is drawn dashed.
export type Step = [from: number, to: number, label: string, kind?: "reply"];

const COL = 210, TOP = 64, ROW = 46, PAD = 24, BOX_W = 168, BOX_H = 38;

export function Sequence({title, actors, steps}: {title: string; actors: string[]; steps: Step[]}) {
  const width = PAD * 2 + COL * (actors.length - 1) + BOX_W;
  const height = TOP + steps.length * ROW + 40;
  const x = (i: number) => PAD + BOX_W / 2 + i * COL;
  return <figure className="sequence">
    <figcaption>{title}</figcaption>
    <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={title}>
      <defs>
        <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#1f4a62"/></marker>
      </defs>
      {actors.map((name, i) => <g key={name}>
        <line x1={x(i)} y1={TOP - 6} x2={x(i)} y2={height - 12} stroke="#c9d7e0" strokeDasharray="4 5"/>
        <rect x={x(i) - BOX_W / 2} y={8} width={BOX_W} height={BOX_H} rx={9} fill="#0b293c"/>
        <text x={x(i)} y={8 + BOX_H / 2 + 5} textAnchor="middle" fill="#fff" fontSize="14" fontWeight="700">{name}</text>
      </g>)}
      {steps.map(([from, to, label, kind], n) => {
        const y = TOP + n * ROW + 24;
        const number = `${n + 1}. `;
        if (from === to) {
          return <g key={n}>
            <rect x={x(from) - BOX_W / 2 + 6} y={y - 17} width={BOX_W - 12} height={30} rx={6} fill="#fff4e9" stroke="#f1ca9f"/>
            <text x={x(from)} y={y + 3} textAnchor="middle" fill="#8e5928" fontSize="11.5">{number}{label}</text>
          </g>;
        }
        const left = Math.min(x(from), x(to)), right = Math.max(x(from), x(to));
        return <g key={n}>
          <line x1={x(from)} y1={y} x2={x(to) + (to > from ? -2 : 2)} y2={y} stroke="#1f4a62" strokeWidth="1.6" strokeDasharray={kind === "reply" ? "6 4" : undefined} markerEnd="url(#arrow)"/>
          <text x={(left + right) / 2} y={y - 7} textAnchor="middle" fill="#17394e" fontSize="12">{number}{label}</text>
        </g>;
      })}
    </svg>
  </figure>;
}
