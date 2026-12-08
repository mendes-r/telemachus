import { modelChanged } from "./bound-shape.js";
import type { HostAdapter } from "./host.js";

interface Kept {
  provider: string;
  model: string;
  handle: string;
  host: HostAdapter;
}

/**
 * The sessions a Run's hosts keep for its Context Bounds, one per bound at most. The engine decides here whether a
 * Step may resume what the one before it left (the same Provider and model) and when a kept session is thrown away;
 * a host only reports its handle and deletes on request (ADR 0008). The transcript stays the source of truth, so a
 * session that is lost costs a replay, not the Run (ADR 0010).
 */
export class KeptSessions {
  private kept = new Map<string, Kept>();

  /**
   * Hands over the session the bound's last Step left, if this Step can continue it. It is no longer kept: `keep`
   * says what stays kept once the Step has run. A session the Step can't use (another Provider or model) is deleted.
   */
  async take(bound: string, provider: string, model: string): Promise<string | undefined> {
    const kept = this.kept.get(bound);
    if (!kept) return undefined;
    this.kept.delete(bound);
    if (!modelChanged({ provider: kept.provider, name: kept.model }, { provider, name: model })) return kept.handle;
    await kept.host.discard?.(kept.handle).catch(() => {});
    return undefined;
  }

  /** Keeps `handle` for the bound's next Step, and deletes the session `taken` that it continued, if another one. */
  async keep(
    bound: string,
    host: HostAdapter,
    spec: { provider: string; model: string },
    handle: string,
    taken?: string,
  ): Promise<void> {
    if (taken && taken !== handle) await host.discard?.(taken).catch(() => {});
    this.kept.set(bound, { ...spec, handle, host });
  }

  /** Deletes a session that was handed over by `take` and is not kept again. */
  async drop(host: HostAdapter, handle: string | undefined): Promise<void> {
    if (handle) await host.discard?.(handle).catch(() => {});
  }

  /** Deletes what the bound still keeps. */
  async end(bound: string): Promise<void> {
    const kept = this.kept.get(bound);
    this.kept.delete(bound);
    if (kept) await kept.host.discard?.(kept.handle).catch(() => {});
  }

  /** Deletes everything: the Run has ended, failed, been cancelled or paused. */
  async endAll(): Promise<void> {
    await Promise.all([...this.kept.keys()].map((bound) => this.end(bound)));
  }
}
