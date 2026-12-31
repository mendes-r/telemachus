/**
 * Whether some file system takes this name of a file or folder for `.git`, where git looks for a repository, its
 * configuration and the commands that names: in any letter case, with the characters HFS+ ignores among its letters, or
 * as Windows has it, by its short name or with dots, spaces or a stream after it.
 */
export function isGitName(name: string): boolean {
  const plain = name
    .replace(/\p{Default_Ignorable_Code_Point}/gu, "")
    .replace(/:.*$/s, "")
    .replace(/[. ]+$/, "")
    .toLowerCase();
  return plain === ".git" || /^git~\d+$/.test(plain);
}
