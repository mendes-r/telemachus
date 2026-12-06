/**
 * The host SDKs are optional dependencies: each brings a large native runtime that API Providers never need. A missing
 * one is a sign-in problem to report, not a crash.
 */
export class SdkMissingError extends Error {}

/** Loads an optional SDK on first use, saying `howToInstall` when it isn't there. */
export async function loadOptionalSdk<T>(importer: () => Promise<T>, howToInstall: string): Promise<T> {
  try {
    return await importer();
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ERR_MODULE_NOT_FOUND") throw e;
    throw new SdkMissingError(howToInstall);
  }
}
