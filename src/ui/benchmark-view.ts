/**
 * What Benchmark mode shows: the open Workflow with its bands closed, a Benchmark's Cases (or one of them, open),
 * a Measurement's report or a Comparison's. Kept outside the mode, so that it survives switching modes and so that any mode can show something
 * there with `showInBenchmarkMode`: the app then switches to Benchmark mode.
 */
import { useSyncExternalStore } from "react";

export type BenchmarkView =
  /** The open Workflow, every band closed. */
  | { kind: "workflow" }
  /** A Benchmark's Cases; with `editing`, one Benchmark Case is open in place of the list. */
  | { kind: "benchmark"; id: string; editing?: { case: string } }
  | { kind: "run"; id: string }
  | { kind: "comparison"; id: string };

export const WORKFLOW: BenchmarkView = { kind: "workflow" };

let view: BenchmarkView = WORKFLOW;
const listeners = new Set<() => void>();
const requests = new Set<() => void>();

export function setBenchmarkView(next: BenchmarkView) {
  view = next;
  for (const listener of [...listeners]) listener();
}

/** Shows `next` in Benchmark mode, switching to it from whichever mode is open. */
export function showInBenchmarkMode(next: BenchmarkView) {
  setBenchmarkView(next);
  for (const request of [...requests]) request();
}

/** Calls `listener` whenever something asks for Benchmark mode. Returns an unsubscribe function. */
export function onBenchmarkModeRequested(listener: () => void) {
  requests.add(listener);
  return () => void requests.delete(listener);
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const get = () => view;

export const useBenchmarkView = () => useSyncExternalStore(subscribe, get, get);
