/** Returns the items on one page. Pages count from 1. */
export function paginate(items, page, size) {
  const start = page * size;
  return items.slice(start, start + size);
}
