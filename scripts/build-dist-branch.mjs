/*
 * Builds the git-installable artifact: both packages, built, with the workspace: protocol already
 * rewritten, in a fresh one-commit git repository in a directory you choose.
 *
 *   node scripts/build-dist-branch.mjs --out /some/empty/dir
 *
 * It never touches this checkout's branches, index or remotes. It builds, packs each package with
 * pnpm (the same step npm publish uses), unpacks the tarballs into the output directory, strips
 * the fields a consumer does not need, then commits the result as an orphan commit and tags it
 * dist-v<version>. Pushing is left to you, see docs/consuming-from-git.md.
 *
 * Layout of the output (and of the pushed tag):
 *
 *   core/    open-infinite-canvas
 *   react/   @open-infinite-canvas/react
 *
 * Options:
 *   --out <dir>       Where to write. Must be outside this repository and empty or missing. Required.
 *   --tag <name>      Tag name for the artifact commit. Defaults to dist-v<version>. Use it when the version did not change.
 *   --skip-build      Reuse the existing dist folders.
 *   --allow-dirty     Do not refuse when the working tree has uncommitted changes.
 */
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve, sep } from "node:path";

const root = resolve(new URL("..", import.meta.url).pathname);
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const value = (name) => {
  const i = args.indexOf(name);
  return i === -1 ? undefined : args[i + 1];
};

function fail(message) {
  console.error(`build-dist-branch: ${message}`);
  process.exit(1);
}

const run = (cmd, cmdArgs, options = {}) => execFileSync(cmd, cmdArgs, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], ...options })?.trim() ?? "";

const outArg = value("--out");
if (!outArg) fail("pass --out <dir>, an empty directory outside this repository.");
const out = resolve(outArg);
const rel = relative(root, out);
if (rel === "" || (!rel.startsWith("..") && !rel.startsWith(sep))) fail("the output directory must be outside this repository.");
if (existsSync(out) && readdirSync(out).length > 0) fail(`${out} is not empty.`);

if (!flag("--allow-dirty") && run("git", ["status", "--porcelain"]) !== "") fail("the working tree has uncommitted changes. Commit them or pass --allow-dirty.");

const sha = run("git", ["rev-parse", "HEAD"]);
const packages = [
  { dir: "packages/core", target: "core" },
  { dir: "packages/react", target: "react" },
];
const manifests = packages.map((p) => JSON.parse(readFileSync(join(root, p.dir, "package.json"), "utf8")));
const version = manifests[0].version;
if (manifests.some((m) => m.version !== version)) fail("the two packages have different versions.");
const tag = value("--tag") ?? `dist-v${version}`;

if (!flag("--skip-build")) {
  console.log("Building...");
  run("pnpm", ["build"], { stdio: ["ignore", "inherit", "inherit"] });
}

const scratch = mkdtempSync(join(tmpdir(), "oic-dist-"));
mkdirSync(out, { recursive: true });

try {
  packages.forEach((p, i) => {
    const packDir = join(scratch, p.target);
    mkdirSync(packDir, { recursive: true });
    const packOutput = run("pnpm", ["pack", "--pack-destination", packDir], { cwd: join(root, p.dir) });
    const tarball = packOutput.split("\n").filter(Boolean).pop();
    if (!tarball || !existsSync(tarball)) fail(`pnpm pack did not report a tarball for ${manifests[i].name}.`);
    run("tar", ["-xzf", tarball, "-C", packDir]);

    const target = join(out, p.target);
    cpSync(join(packDir, "package"), target, { recursive: true });

    const file = join(target, "package.json");
    const manifest = JSON.parse(readFileSync(file, "utf8"));
    /* A consumer installs this as a dependency. It runs nothing and builds nothing. */
    delete manifest.scripts;
    delete manifest.devDependencies;
    delete manifest.publishConfig;
    const text = JSON.stringify(manifest, null, 2) + "\n";
    if (text.includes("workspace:")) fail(`${manifest.name} still has a workspace: range after packing.`);
    writeFileSync(file, text);
  });

  writeFileSync(
    join(out, "README.md"),
    `# open-infinite-canvas, built output\n\nThis is a built copy of https://github.com/matthewlarn/open-infinite-canvas at commit ${sha}.\nIt exists so the packages can be installed from git before they are on npm. Do not edit it.\n\n- core/ is open-infinite-canvas\n- react/ is @open-infinite-canvas/react\n\nInstall lines are in docs/consuming-from-git.md on the main branch.\n`,
  );

  const git = (...gitArgs) =>
    execFileSync("git", ["-C", out, ...gitArgs], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "inherit"],
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: process.env.GIT_AUTHOR_NAME ?? "Matthew Stephens",
        GIT_AUTHOR_EMAIL: process.env.GIT_AUTHOR_EMAIL ?? "noreply@users.noreply.github.com",
        GIT_COMMITTER_NAME: process.env.GIT_COMMITTER_NAME ?? "Matthew Stephens",
        GIT_COMMITTER_EMAIL: process.env.GIT_COMMITTER_EMAIL ?? "noreply@users.noreply.github.com",
      },
    }).trim();
  git("init", "--quiet", "--initial-branch", "dist");
  git("config", "commit.gpgsign", "false");
  git("config", "tag.gpgsign", "false");
  git("add", "-A");
  git("commit", "--quiet", "-m", `Built output of ${version} from ${sha} [skip ci]`);
  git("tag", tag);
  const distSha = git("rev-parse", "HEAD");

  console.log(`\nSource commit : ${sha}`);
  console.log(`Artifact repo : ${out}`);
  console.log(`Artifact tag  : ${tag}`);
  console.log(`Artifact sha  : ${distSha}`);
  console.log(`\nTo publish the tag (push only the tag, no branch is created):`);
  console.log(`  git -C ${out} push git@github.com:matthewlarn/open-infinite-canvas.git refs/tags/${tag}`);
  console.log(`\nConsumer lines, pinned to the artifact commit:`);
  console.log(`  pnpm add "open-infinite-canvas@github:matthewlarn/open-infinite-canvas#${distSha}&path:/core"`);
  console.log(`  pnpm add "@open-infinite-canvas/react@github:matthewlarn/open-infinite-canvas#${distSha}&path:/react"`);
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
