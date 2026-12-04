# Consuming From Git

Until the packages are on npm, a project can install them straight from GitHub. This page says how, and why that way.

The packages do not build themselves on install. `dist` is not committed on `main`, and a git install of a source folder has no build output. So the repository publishes a built copy as a tag that holds nothing but the two packages, already packed.

## The Install Lines

Pick an artifact commit from the release notes or from `git ls-remote https://github.com/matthewlarn/open-infinite-canvas "refs/tags/dist-v*"`. Use the full 40 character sha, not the tag name.

```
pnpm add "open-infinite-canvas@github:matthewlarn/open-infinite-canvas#<DIST_SHA>&path:/core"
pnpm add "@open-infinite-canvas/react@github:matthewlarn/open-infinite-canvas#<DIST_SHA>&path:/react"
```

Or in `package.json`, which is what a pinned-dependencies check will read:

```json
{
  "dependencies": {
    "open-infinite-canvas": "github:matthewlarn/open-infinite-canvas#<DIST_SHA>&path:/core",
    "@open-infinite-canvas/react": "github:matthewlarn/open-infinite-canvas#<DIST_SHA>&path:/react"
  }
}
```

The tag name (`dist-v0.1.0`) works in place of the sha, and pnpm then writes the sha it found into the lockfile. A sha in `package.json` is better because a tag can be moved and a sha cannot.

The react package lists `open-infinite-canvas` as a peer dependency with the range `^0.1.0`. The git copy of core has version 0.1.0, so the peer resolves to it. Install core in the same project, as above.

When the packages reach npm, swap the two lines for `pnpm add open-infinite-canvas@0.1.0 @open-infinite-canvas/react@0.1.0`. Imports do not change.

## What the Artifact Is

A tag called `dist-v<version>` on an orphan commit, with no history shared with `main`. Its contents:

```
core/    the packed contents of packages/core (dist, package.json, README, LICENSE)
react/   the packed contents of packages/react
README.md
```

Each folder is what `pnpm pack` produces, so `workspace:` ranges are already real semver ranges, then unpacked. The `scripts`, `devDependencies` and `publishConfig` fields are removed. Nothing in it runs on install, so the consumer needs no build tools and does not have to allow any build scripts.

## Why This Option

Three options were installed for real with pnpm 10.28.0, from a scratch project.

- A git subdirectory dependency on `main` with a `prepare` script (`#<sha>&path:/packages/core`). With no change it installs a package with no `dist`. With `prepare` added, pnpm 10 refuses it with `ERR_PNPM_GIT_DEP_PREPARE_NOT_ALLOWED` until the consumer adds the package to `onlyBuiltDependencies`. After that it builds, but it installs the dev dependencies of the engine and runs tsup and tsc inside the consumer's install. It also breaks the react package: the peer range `workspace:^` is not rewritten, and pnpm reports `unmet peer open-infinite-canvas@^`. Rejected.
- Tarballs from `pnpm pack`, attached to a GitHub release and installed by https URL. This works. The peer resolves and the lockfile records a `sha512` integrity. It needs a release per version, and the integrity is recorded on first install rather than checked against a value you supply. It is the fallback if a tag is not wanted.
- The built orphan tag, installed with `path:`. Chosen. It installed with no build tools and no allowlist, the react peer resolved to the git copy of core, and the lockfile records the commit. It needs only a pushed tag, not a release.

`minimumReleaseAge` does not apply to a git dependency, so a 72 hour setting does not delay it. This was tested with a value of 4320 minutes.

## Updating

To move to a new build, produce a new artifact (see below), push its tag, and change the sha in `package.json`. The old tag stays, so an old sha keeps working.

## Producing the Artifact

Run from a clean checkout of the commit you want, with the dependencies installed.

```
pnpm install --frozen-lockfile
node scripts/build-dist-branch.mjs --out "$(mktemp -d)/oic-dist"
```

The script builds both packages, packs them with pnpm, unpacks them into the output directory, and makes one orphan commit tagged `dist-v<version>`. It refuses to write inside the repository and refuses a dirty working tree (`--allow-dirty` overrides that). It does not touch your branches, index or remotes. It prints the sha and the exact push command. To publish the tag, which creates no branch:

```
git -C <out-dir> push git@github.com:matthewlarn/open-infinite-canvas.git refs/tags/dist-v0.1.0
```

Re-run the script for each new version. The commit differs each time it runs, because it records the time, so build once and push that result.
