/** A small count pill, for example pending approvals on the Runs control and the Run side of the mode toggle. */
export function Badge({ count, label }: { count: number; label?: string }) {
  if (count <= 0) return null;
  return (
    <span className="badge" role="img" aria-label={label ?? String(count)}>
      {count}
    </span>
  );
}
