# Releasing

A release is a version tag, `vx.y.z`. [`.github/workflows/release.yml`](../.github/workflows/release.yml) makes the tag and the GitHub Release for you. Telemachus is not published to npm.

## Cutting a release

1. Check that `## [Unreleased]` in `CHANGELOG.md` on `main` says what changed. An empty section stops the release.
2. Choose the bump. Before 1.0, a change that stops an existing Workflow file from loading, or changes what it does, is `minor` (`0.1.0` → `0.2.0`). Anything else is `patch`. `major` goes to the next `x.0.0`.
3. On GitHub, **Actions → Release → Run workflow**, on `main`, with that bump. Or `gh workflow run release.yml -f bump=patch`.

The run takes the highest version tag (or `package.json`, if it is ahead) and bumps it. It sets the version in `package.json` and `package-lock.json`, moves the Unreleased notes under `## [x.y.z] - YYYY-MM-DD`, runs `npm run check` and `npm run smoke:packed`, then pushes a `Release vx.y.z` commit to `main` with the tag. A second run, on the tag, runs the checks again and creates the GitHub Release from the changelog section. With no tags yet, `patch` gives `0.0.1`, `minor` `0.1.0` and `major` `1.0.0`.

If a check fails, or `main` moves during the run, nothing is pushed: run it again. If creating the GitHub Release fails after the tag is pushed, re-run the failed run on the tag; don't bump again.

The push to `main` uses the workflow's own token. A branch rule that requires pull requests on `main` would refuse it.

You can still release by hand: change the version and changelog yourself, merge, then `git tag vx.y.z && git push origin vx.y.z`.

Not verified: no release has been made yet, so this workflow has not run on GitHub.
