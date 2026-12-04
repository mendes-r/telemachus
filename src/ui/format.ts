export const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;
export const usd = (n: number) => `$${n.toFixed(4)}`;
export const secs = (ms: number) => `${(ms / 1000).toFixed(2)}s`;
export const num = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
