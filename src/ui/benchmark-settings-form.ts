/** The form of a Benchmark's Trial Confinement settings, as text the Designer types, and back. */
import type { BenchmarkSettingsDoc } from "../engine/index.js";
import { DEFAULT_TIME_LIMIT_MINUTES } from "../engine/grader-kinds.js";

export interface SettingsForm {
  /** One to a line. */
  allowedHosts: string;
  allowedEnv: string;
  /** Empty for the default. */
  timeLimitMinutes: string;
}

export const settingsForm = ({
  allowedHosts = [],
  allowedEnv = [],
  timeLimitMinutes,
}: BenchmarkSettingsDoc): SettingsForm => ({
  allowedHosts: allowedHosts.join("\n"),
  allowedEnv: allowedEnv.join("\n"),
  timeLimitMinutes: timeLimitMinutes === DEFAULT_TIME_LIMIT_MINUTES ? "" : String(timeLimitMinutes ?? ""),
});

/** No host or variable name holds a space or a comma, so either may stand between two. */
const entries = (text: string) => text.split(/[\s,]+/).filter(Boolean);

export const settingsDoc = ({ allowedHosts, allowedEnv, timeLimitMinutes }: SettingsForm): BenchmarkSettingsDoc => ({
  allowedHosts: entries(allowedHosts),
  allowedEnv: entries(allowedEnv),
  ...(timeLimitMinutes === "" ? {} : { timeLimitMinutes: Number(timeLimitMinutes) }),
});
