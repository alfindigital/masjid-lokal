import type { FactRow } from './backup-view';

// Labelled description list of book facts (restore and snapshot previews).
// Values are rendered as text only (file content is never HTML).

export function FactList({ rows, label }: { rows: readonly FactRow[]; label: string }) {
  return (
    <dl className="report-summary" aria-label={label}>
      {rows.map((row) => (
        <div key={row.label}>
          <dt>{row.label}</dt>
          <dd>{row.value}</dd>
        </div>
      ))}
    </dl>
  );
}
