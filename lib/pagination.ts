export type PageQuery = Record<string, string | string[] | undefined>;

export function pagination(rawPage: string | string[] | undefined, total: number, pageSize = 25) {
  const value = Array.isArray(rawPage) ? rawPage[0] : rawPage;
  const requested = value && /^\d+$/.test(value) ? Number(value) : 1;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(totalPages, Math.max(1, requested));
  const offset = (page - 1) * pageSize;
  return { page, totalPages, total, pageSize, offset, from: total ? offset + 1 : 0, to: Math.min(offset + pageSize, total) };
}

export type Pagination = ReturnType<typeof pagination>;

export function pageHref(pathname: string, query: PageQuery, page: number, key = 'page', anchor?: string) {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(query)) {
    if (name === key || value === undefined) continue;
    if (Array.isArray(value)) value.forEach(part => params.append(name, part));
    else params.set(name, value);
  }
  if (page > 1) params.set(key, String(page));
  return pathname + (params.size ? '?' + params.toString() : '') + (anchor ? '#' + anchor : '');
}
