import Link from 'next/link';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { pageHref, type PageQuery, type Pagination } from '@/lib/pagination';
import styles from './list-pagination.module.css';

export function ListPagination({ pathname, params, paging, pageKey, anchor, label = 'Records' }: {
  pathname: string; params: PageQuery; paging: Pagination; pageKey?: string; anchor?: string; label?: string;
}) {
  if (!paging.total) return null;
  const href = (page: number) => pageHref(pathname, params, page, pageKey, anchor);
  return <nav className={styles.pager} aria-label={label + ' pagination'}>
    <span>{paging.from.toLocaleString('en-LK')}–{paging.to.toLocaleString('en-LK')} of {paging.total.toLocaleString('en-LK')}</span>
    {paging.totalPages > 1 && <div>
      {paging.page > 1 ? <Link href={href(paging.page - 1)} prefetch={false}><ChevronLeft size={16} aria-hidden="true"/> Previous</Link> : <span aria-disabled="true"><ChevronLeft size={16} aria-hidden="true"/> Previous</span>}
      <span>Page {paging.page} of {paging.totalPages}</span>
      {paging.page < paging.totalPages ? <Link href={href(paging.page + 1)} prefetch={false}>Next <ChevronRight size={16} aria-hidden="true"/></Link> : <span aria-disabled="true">Next <ChevronRight size={16} aria-hidden="true"/></span>}
    </div>}
  </nav>;
}
