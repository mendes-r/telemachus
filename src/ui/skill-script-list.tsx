/** The Skill Scripts a skill brings, by name. */
export function SkillScriptList({
  skill,
  scripts,
  className,
}: {
  skill: string;
  scripts: string[];
  className?: string;
}) {
  return (
    <ul className={className} aria-label={`Skill Scripts of ${skill}`}>
      {scripts.map((script) => (
        <li key={script}>
          Skill Script <code>{script}</code>
        </li>
      ))}
    </ul>
  );
}
