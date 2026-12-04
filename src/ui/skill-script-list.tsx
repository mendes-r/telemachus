/** The Skill Scripts a skill brings, by name. */
export function SkillScriptList({ skill, scripts }: { skill: string; scripts: string[] }) {
  return (
    <ul aria-label={`Skill Scripts of ${skill}`}>
      {scripts.map((script) => (
        <li key={script}>
          Skill Script <code>{script}</code>
        </li>
      ))}
    </ul>
  );
}
