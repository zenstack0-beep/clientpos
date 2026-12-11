'use client';

import { useState, type ReactNode } from 'react';

export function CachedRecordPagination<T>({ rows, label, children, pageSize = 25 }: {
  rows: readonly T[]; label: string; children: (visible: readonly T[]) => ReactNode; pageSize?: number;
}) {
  const [requestedPage, setRequestedPage] = useState(1);
  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  const page = Math.min(requestedPage, pages);
  const from = (page - 1) * pageSize;
  return <>
    {children(rows.slice(from, from + pageSize))}
    {pages > 1 && <nav className="service-local-pages cached-list-pages" aria-label={label + ' pagination'}>
      <button type="button" className="outline-button" onClick={() => setRequestedPage(page - 1)} disabled={page === 1}>Previous</button>
      <span aria-live="polite">{from + 1}–{Math.min(rows.length, from + pageSize)} of {rows.length}</span>
      <button type="button" className="outline-button" onClick={() => setRequestedPage(page + 1)} disabled={page >= pages}>Next</button>
    </nav>}
  </>;
}
