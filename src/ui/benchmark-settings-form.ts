/** The form of a Benchmark's Trial Confinement settings, as text the Designer types, and back. */
import { DEFAULT_TIME_LIMIT_MINUTES } from "../engine/grader-kinds.js";

export interface BenchmarkSettings {
  allowedHosts: string[];
  allowedEnv: string[];
  /** Absent for the default. */
  timeLimitMinutes?: number;
}

export interface SettingsForm {
  /** One to a line. */
  allowedHosts: string;
  allowedEnv: string;
  /** Empty for the default. */
  timeLimitMinutes: string;
}

export const settingsForm = ({ allowedHosts, allowedEnv, timeLimitMinutes }: BenchmarkSettings): SettingsForm => ({
  allowedHosts: allowedHosts.join("\n"),
  allowedEnv: allowedEnv.join("\n"),
  timeLimitMinutes: timeLimitMinutes === DEFAULT_TIME_LIMIT_MINUTES ? "" : String(timeLimitMinutes ?? ""),
});

/** No host or variable name holds a space or a comma, so either may stand between two. */
const entries = (text: string) => text.split(/[\s,]+/).filter(Boolean);

export const settingsDoc = ({ allowedHosts, allowedEnv, timeLimitMinutes }: SettingsForm): BenchmarkSettings => ({
  allowedHosts: entries(allowedHosts),
  allowedEnv: entries(allowedEnv),
  ...(timeLimitMinutes === "" ? {} : { timeLimitMinutes: Number(timeLimitMinutes) }),
});
