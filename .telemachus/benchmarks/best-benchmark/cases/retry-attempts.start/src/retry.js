/** Calls fn until it succeeds, up to `attempts` times. */
export async function retry(fn, { attempts = 3 } = {}) {
  for (let attempt = 1; attempt < attempts; attempt++) {
    try {
      return await fn(attempt);
    } catch {
      // try again
    }
  }
}
