export const visitLabel = (v: { id: string; visit: number }) => (v.visit > 1 ? `${v.id} (visit ${v.visit})` : v.id);
