# Releasing

A release is a version tag. Pushing it runs [`.github/workflows/release.yml`](../.github/workflows/release.yml). The workflow checks that the tag, `package.json` and `CHANGELOG.md` agree, runs `npm run check`, publishes to npm with provenance and creates the GitHub Release from the changelog section. It never bumps a version, writes the changelog, or merges or pushes a branch. You do those.

## Cutting a release

1. Choose the version. Before 1.0, a change that stops an existing Workflow file from loading, or changes what it does, is a minor bump (`0.1.0` → `0.2.0`). Anything else is a patch.
2. In `CHANGELOG.md`, rename `## [Unreleased]` to `## [x.y.z] - YYYY-MM-DD` and start a new empty `## [Unreleased]` above it.
3. `npm version x.y.z --no-git-tag-version`, then commit both files and merge as usual.
4. Check the package: `npm run smoke:packed`.
5. Tag the merged commit and push the tag: `git tag vx.y.z && git push origin vx.y.z`.

## npm trusted publishing (once)

The workflow authenticates to npm with trusted publishing (OIDC), so no npm token is stored. It is set up per package on npmjs.com, so the package must exist first:

1. Publish the first version by hand from a clean checkout of the tag: `npm login`, then `npm publish --access public`. This first version has no provenance.
2. On npmjs.com, open the package's **Settings → Trusted publishing**, and add GitHub Actions with the repository and the workflow file `release.yml`.
3. From then on, pushing a tag publishes it.

Not verified: no release has been published yet, so this workflow has not run.
