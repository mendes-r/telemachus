# Releasing

A release is a version tag, `vx.y.z`. [`.github/workflows/release.yml`](../.github/workflows/release.yml) makes the tag for you and publishes it.

## Cutting a release

1. Check that `## [Unreleased]` in `CHANGELOG.md` on `main` says what changed. An empty section stops the release.
2. Choose the bump. Before 1.0, a change that stops an existing Workflow file from loading, or changes what it does, is `minor` (`0.1.0` → `0.2.0`). Anything else is `patch`. `major` goes to the next `x.0.0`.
3. On GitHub, **Actions → Release → Run workflow**, on `main`, with that bump. Or `gh workflow run release.yml -f bump=patch`.

The run takes the highest version tag (or `package.json`, if it is ahead) and bumps it. It sets the version in `package.json` and `package-lock.json`, moves the Unreleased notes under `## [x.y.z] - YYYY-MM-DD`, runs `npm run check` and `npm run smoke:packed`, then pushes a `Release vx.y.z` commit to `main` with the tag. A second run, on the tag, publishes to npm with provenance and creates the GitHub Release from the changelog section. With no tags yet, `patch` gives `0.0.1`, `minor` `0.1.0` and `major` `1.0.0`.

If a check fails, or `main` moves during the run, nothing is pushed: run it again. If publishing fails after the tag is pushed, re-run the failed run on the tag; don't bump again.

The push to `main` uses the workflow's own token. A branch rule that requires pull requests on `main` would refuse it.

You can still release by hand: change the version and changelog yourself, merge, then `git tag vx.y.z && git push origin vx.y.z`.

## npm trusted publishing (once)

The workflow authenticates to npm with trusted publishing (OIDC), so no npm token is stored. It is set up per package on npmjs.com, so the package must exist first:

1. Cut the first release as above. The run on the tag fails at **Publish to npm**.
2. Publish that version by hand from a clean checkout of the tag: `npm login`, then `npm publish --access public`. This first version has no provenance.
3. On npmjs.com, open the package's **Settings → Trusted publishing**, and add GitHub Actions with the repository and the workflow file `release.yml`.
4. Re-run the failed run. It skips npm, which has the version, and creates the GitHub Release.

Not verified: no release has been published yet, so this workflow has not run on GitHub.
