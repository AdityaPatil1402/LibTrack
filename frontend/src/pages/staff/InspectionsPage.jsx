import { useState } from 'react';
import { api } from '../../api.js';
import { useApi } from '../../hooks/useApi.js';
import { formatDate, formatRupees, formatDay } from '../../lib/format.js';
import { ActionDialog, DataState, useFlash } from '../../components/staff.jsx';

export default function InspectionsPage() {
  const { data, error, loading, reload } = useApi((s) => api.inspections(s), []);
  const [target, setTarget] = useState(null);
  const [flash, setFlash] = useFlash();
  return (
    <div className="stack-lg">
      <div className="page-head">
        <h1>Return inspections</h1>
        <p>Returned copies stay unavailable until you inspect them and record the outcome.</p>
      </div>
      {flash}
      <DataState loading={loading} error={error} onRetry={reload} empty={data && data.items.length === 0} emptyText="No returned copies are waiting for inspection.">
        {data && (
          <div className="table-wrap"><table className="data-table">
            <thead><tr><th>Book</th><th>Copy ID</th><th>Returned by</th><th>Returned</th><th className="num">Fine</th><th /></tr></thead>
            <tbody>
              {data.items.map((i) => (
                <tr key={i.copyId}>
                  <td><div className="cell-title">{i.book.title}</div><div className="cell-sub">{i.book.author}</div></td>
                  <td className="mono">{i.copyCode}</td>
                  <td>{i.lastLoan ? <>{i.lastLoan.memberName}<div className="cell-sub">@{i.lastLoan.memberUsername}</div></> : <span className="muted">Unknown (manually set)</span>}</td>
                  <td className="cell-sub">{formatDay(i.lastLoan?.returnedAt ?? i.waitingSince)}</td>
                  <td className="num">{i.lastLoan ? formatRupees(i.lastLoan.fineInr) : '—'}</td>
                  <td className="actions"><button type="button" className="btn btn-primary btn-sm btn-auto" onClick={() => setTarget(i)}>Inspect</button></td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </DataState>
      {target && (
        <ActionDialog title={`Inspect ${target.copyCode}`} intro={target.book.title} confirmLabel="Record inspection" onCancel={() => setTarget(null)} initial={{ conditionNotes: target.conditionNotes ?? '' }}
          fields={[
            { name: 'outcome', label: 'Outcome', type: 'select', options: [{ value: 'AVAILABLE', label: 'Available: good condition, back on the shelf' }, { value: 'DAMAGED', label: 'Damaged: keep out of circulation' }, { value: 'LOST', label: 'Lost: cannot be found or recovered' }] },
            { name: 'reason', label: 'Inspection notes / reason', type: 'textarea', required: true },
            { name: 'conditionNotes', label: 'Update condition notes (optional)', type: 'textarea' },
          ]}
          onSubmit={async (v) => { const r = await api.inspectCopy(target.copyId, { outcome: v.outcome, reason: v.reason, conditionNotes: v.conditionNotes || undefined }); setTarget(null); setFlash(r.message); reload(); }} />
      )}
    </div>
  );
}
