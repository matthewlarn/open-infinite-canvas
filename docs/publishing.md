# Publishing to npm

The first publish is done by hand. After that, the Publish workflow can do it. This is the checklist for the first one, version 0.1.0.

Both packages are public and MIT licensed. The workflow file is `.github/workflows/publish.yml` and only runs when started by hand.

## Before You Start

- The main branch has the commit you want to ship, and CI is green.
- The version in `packages/core/package.json` and `packages/react/package.json` is the same, and is not already on npm.
- You have run `pnpm install --frozen-lockfile && pnpm build && pnpm typecheck && pnpm test && pnpm lint:prose` on that commit.
- Check the names are free: `npm view open-infinite-canvas` and `npm view @open-infinite-canvas/react` should both say 404.

## 1. Create the npm Organisation

The scoped package `@open-infinite-canvas/react` needs an npm organisation with that name.

1. Sign in at https://www.npmjs.com and open https://www.npmjs.com/org/create.
2. Create the organisation `open-infinite-canvas` on the free plan, which allows public packages.
3. Turn on two-factor authentication for your account if it is not on already (Account, Two-Factor Authentication, "Authorization and publishing").

The unscoped package `open-infinite-canvas` needs no organisation.

## 2. Log In

```
npm login
npm whoami
```

Use the browser flow and approve it with your two-factor code.

## 3. Pack and Inspect

Always pack with pnpm. It rewrites `workspace:` to real version ranges. `npm pack` does not.

```
rm -rf /tmp/oic-pack && mkdir /tmp/oic-pack
pnpm build
(cd packages/core && pnpm pack --pack-destination /tmp/oic-pack)
(cd packages/react && pnpm pack --pack-destination /tmp/oic-pack)
for t in /tmp/oic-pack/*.tgz; do echo "== $t"; tar -tzf "$t" | grep -v '/dist/'; tar -xzOf "$t" package/package.json | grep -c 'workspace:'; done
tar -xzOf /tmp/oic-pack/open-infinite-canvas-react-0.1.0.tgz package/package.json | grep -A4 peerDependencies
```

Check these things:

- The count of `workspace:` is 0 for both.
- The react peer on `open-infinite-canvas` reads `^0.1.0`.
- The file lists hold `dist/`, `README.md`, `LICENSE` and `package.json`, and nothing else.
- `npm publish --dry-run /tmp/oic-pack/open-infinite-canvas-0.1.0.tgz` ends with `+ open-infinite-canvas@0.1.0`.

## 4. Publish Core, Then React

Core goes first because the React package needs it.

Provenance only works from a supported CI provider, not from a laptop. So the first publish from your machine is without it. Use the `next` tag so nobody gets it by accident.

```
npm publish /tmp/oic-pack/open-infinite-canvas-0.1.0.tgz --access public --tag next
npm publish /tmp/oic-pack/open-infinite-canvas-react-0.1.0.tgz --access public --tag next
```

Enter the one-time code when asked. A scoped package is private unless `--access public` is given, and the `publishConfig` in the package already sets it.

If you pass `--provenance` from a laptop, npm will refuse with an error about the environment not supporting provenance. That is expected. Drop the flag.

Check the result:

```
npm view open-infinite-canvas dist-tags
npm view @open-infinite-canvas/react dist-tags peerDependencies
```

Then install both into a scratch project with `npm i open-infinite-canvas@next @open-infinite-canvas/react@next react react-dom` and import them.

## 5. Set the Trusted Publisher

Both packages must exist on npm before this, which step 4 did.

For each package, open its page on npmjs.com, go to Settings, then "Trusted Publisher", choose GitHub Actions, and enter:

- Organisation or user: `matthewlarn`
- Repository: `open-infinite-canvas`
- Workflow filename: `publish.yml`
- Environment: leave empty, since the workflow uses none

Then, under "Publishing access" in each package's settings, you can require two-factor authentication and disallow tokens. Trusted publishing does not use a token.

## 6. What Provenance Needs

The Publish workflow publishes with `--provenance`, and each of these must hold or npm refuses:

- The package is published from GitHub Actions, or another supported CI, and not from a laptop.
- The job has `permissions: id-token: write`, which the workflow sets.
- The repository is public, and the `repository.url` in `package.json` matches the repository the job runs in. It is `git+https://github.com/matthewlarn/open-infinite-canvas.git`, and each package has its `directory`.
- npm is version 11.5.1 or later. The workflow installs it, since Node 22 ships an older npm.
- For trusted publishing, step 5 is done, and the workflow filename matches exactly.

## 7. Promote With dist-tag

Once the next release is verified, and for later versions published by the workflow, promote or tag:

```
npm dist-tag add open-infinite-canvas@0.1.0 latest
npm dist-tag add @open-infinite-canvas/react@0.1.0 latest
npm dist-tag ls open-infinite-canvas
```

You can instead run the Publish workflow with the tag `latest` for the next version. The workflow skips a version that is already on npm.

## 8. After

- Change "not published to npm yet" in the root `README.md` and update `CHANGELOG.md`.
- Switch consumers that use the git install to the npm version. See `docs/consuming-from-git.md`.
- Tag the release in git and create a GitHub release, if you want one.

## If Something Goes Wrong

- Within 72 hours a version can be removed with `npm unpublish <name>@<version>`, but a name and version can never be reused. Prefer publishing a fixed version and running `npm deprecate`.
- A 403 about the scope means the organisation in step 1 does not exist or you are not an owner of it.
- A provenance error from the workflow usually means a mismatch in `repository.url` or an old npm.
