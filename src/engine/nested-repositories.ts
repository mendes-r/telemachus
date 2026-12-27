/**
 * What Parallel Paths changed in the git repositories nested in their files (ADR 0025). git keeps none of their files, so
 * no merge brings them: each is brought as a whole into the Run's worktree. When only one path changed it, or all did the
 * same, it goes where it was; otherwise the first path's does, and another's is kept beside it.
 */
import type { PathConflict } from "./path-conflicts.js";
import type { PathWorktree } from "./path-worktrees.js";
import { isNested, type FileVersion, type NestedPlace, type RunWorktree, type WorktreeGit } from "./worktree-git.js";

/** By nested repository, what a path made of it. Its `state` is empty when it is no such thing there any more. */
type Changes = Map<string, { state: string; version?: FileVersion }>;

/** What a path has changed in nested repositories since it was given them. `commit` holds the rest of its work. */
export async function changedNested(git: WorktreeGit, path: PathWorktree, commit: string): Promise<Changes> {
  const given = new Map(Object.entries(path.nested ?? {}));
  const all = [...new Set([...given.keys(), ...(await git.nestedIn(path))])];
  const states = await git.nestedStates(path, all);
  const changes: Changes = new Map();
  for (const at of all) {
    const version = await git.versionIn(path, commit, at);
    // What was a repository may be ordinary files now, or one: the merge brings those.
    const state = version && !isNested(version) ? "" : (states[at] ?? "");
    if (state !== (given.get(at) ?? "")) changes.set(at, { state, ...(isNested(version) ? { version } : {}) });
  }
  return changes;
}

export interface NestedWork {
  path: PathWorktree;
  changes: Changes;
}

export interface Settled {
  /** What has to go from the Run's worktree first. */
  cleared: string[];
  /** What goes into it, by the path it comes from. */
  places: Map<PathWorktree, NestedPlace[]>;
  /** The tree with the commit that each of these is at. */
  tree: string;
  conflicts: PathConflict[];
}

const within = (path: string, folder: string) => path === folder || path.startsWith(`${folder}/`);

/**
 * Says where the nested repositories that paths changed go, and what the Joining Step is told of them. `before` is the
 * Run's commit when the paths have arrived, and `tree` what the paths' other files were merged into, without these.
 */
export async function settleNested(
  git: WorktreeGit,
  run: RunWorktree,
  works: readonly NestedWork[],
  before: string,
  tree: string,
): Promise<Settled> {
  const given = new Set(works.flatMap(({ path }) => Object.keys(path.nested ?? {})));
  const places: Settled["places"] = new Map();
  const conflicts: PathConflict[] = [];
  const versions: { path: string; file: FileVersion }[] = [];
  const taken: string[] = [];
  const firstBy = new Map<string, { first: string; state: string }>();

  /** The part of a place at which something else is in its way: files, or another nested repository. */
  const blockedAt = async (at: string): Promise<string | undefined> => {
    const parts = at.split("/");
    for (let n = 1; n <= parts.length; n++) {
      const part = parts.slice(0, n).join("/");
      const found = await git.versionIn(run, tree, part);
      if (taken.includes(part) || (found && (part === at || found.mode !== "040000"))) return part;
      if (!found) break;
    }
    if (taken.some((other) => within(other, at) || within(at, other))) return at;
    // Something git doesn't know of: what it knows and the merge took out goes with the merge.
    if (given.has(at) || (await git.versionIn(run, before, at))) return undefined;
    return (await git.nestedStates(run, [at]))[at] ? at : undefined;
  };

  for (const { path, changes } of works)
    for (const [at, { state, version }] of changes) {
      const { first } = path;
      const earlier = firstBy.get(at);
      if (earlier?.state === state) continue;
      if (!earlier) firstBy.set(at, { first, state });
      if (state === "") {
        if (earlier)
          conflicts.push({
            path: at,
            markers: [],
            note: `a git repository that "${earlier.first}" changed and "${first}" removed. It is kept.`,
          });
        continue;
      }
      const blocked = await blockedAt(at);
      let as = at;
      if (earlier || blocked !== undefined) {
        const part = blocked ?? at;
        for (let n = 1; ; n++) {
          as = `${part}~${first}${n > 1 ? `-${n}` : ""}${at.slice(part.length)}`;
          if ((await blockedAt(as)) === undefined) break;
        }
        const kept = !earlier
          ? "Something else is there, which is kept."
          : earlier.state
            ? `The version of "${earlier.first}" is kept there.`
            : `"${earlier.first}" removed it.`;
        conflicts.push({
          path: at,
          markers: [],
          note: `a git repository, whose files git can't merge. ${kept} The version of "${first}" is in the folder \`${as}\`: bring over what is needed of it.`,
          aside: { from: first, at: as },
        });
      }
      taken.push(as);
      places.set(path, [...(places.get(path) ?? []), { path: at, as }]);
      if (version) versions.push({ path: as, file: version });
    }
  return {
    cleared: [...firstBy.keys()].filter((at) => given.has(at)),
    places,
    tree: versions.length > 0 ? await git.changedTree(tree, versions) : tree,
    conflicts,
  };
}
