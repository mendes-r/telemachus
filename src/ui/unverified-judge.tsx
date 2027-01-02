/** The mark on whatever a judge that had not met the calibration thresholds has graded (ADR 0026). */
export const UNVERIFIED_JUDGE = "unverified judge";

export const UnverifiedJudge = () => (
  <span className="run-status" data-status="unverified">
    {UNVERIFIED_JUDGE}
  </span>
);
