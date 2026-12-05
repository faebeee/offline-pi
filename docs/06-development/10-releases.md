# Releases

Outpost has one version for the whole app: core, the web app, every
module and the scripts. It is the `version` field of the root
`package.json`. What changed in each version is written down in the
[Changelog](../07-changelog.md), which the Info module shows in the app.

## Version numbers

Versions follow [Semantic Versioning](https://semver.org): `MAJOR.MINOR.PATCH`.

| Part | Raised when |
|---|---|
| `PATCH` (0.1.0 -> 0.1.1) | Only fixes |
| `MINOR` (0.1.1 -> 0.2.0) | New features, new modules, new settings |
| `MAJOR` (0.2.0 -> 1.0.0) | A change that needs the user to act: a removed setting, data that has to be moved by hand |

While the version starts with `0.`, a breaking change may raise `MINOR`
instead. The workspaces' own `package.json` versions (`apps/*`,
`packages/*`) are not the app's version; leave them alone.

## Between releases

Every change a user or developer notices adds a line under
`## Unreleased` in `docs/07-changelog.md`, in the same commit as the
change, under one of these headings:

- `### Added`: new features, modules, settings, commands.
- `### Changed`: behaviour that works differently now.
- `### Fixed`: bugs.
- `### Removed`: what is gone.

Write for the person running outpost: what changed and what they have to
do, if anything. One line per change, plain English, no commit hashes.
Pure refactorings, typo fixes and changes to the docs alone don't need a
line.

## Making a release

A release is made only when the maintainer decides to, not with every
change.

1. Pick the next version from the changes under `## Unreleased` (see the
   table above).
2. In `docs/07-changelog.md`, rename `## Unreleased` to
   `## <version> (<YYYY-MM-DD>)`, add a one-line summary if it helps, and
   add a new, empty `## Unreleased` (with "Nothing yet.") above it. Check
   that every notable change since the last version is listed (`git log
   v<last>..HEAD`).
3. Set the version in the root `package.json` and run `npm install` so
   `package-lock.json` matches.
4. Commit both files as `Release <version>`.
5. Tag the commit, **signed**: `git tag -s v<version> -m "Outpost <version>"`,
   then push the branch and the tag (`git push --follow-tags`). Check the
   signature first: `git -c gpg.ssh.allowedSignersFile=.github/release-signers verify-tag v<version>`.

**Signing setup** (once per maintainer). Tags are signed with an SSH key:

```sh
git config --global gpg.format ssh
git config --global user.signingkey ~/.ssh/id_ed25519.pub
```

Add the public key to `.github/release-signers` as
`<name or email> namespaces="git" <public key>` (the key is what counts;
a name keeps your address out of the repository) and commit it **before** the first
signed release: a Pi checks a release against the keys of the version it
runs now, so a new key works from the release after the one that adds it.
To retire a key, add the new one in one release and remove the old one in
the next. `update.sh` refuses a release whose tag isn't signed by a listed
key once the file lists any.

Pushing the tag publishes the images as `<version>` and `latest`
(`.github/workflows/images.yml`); every commit on `main` already has its
`sha-<commit>` images, which is what a Pi downloads. Each image is signed
with cosign (keyless; see [Updating](../04-operations/02-updating.md)), and
the Release gets `get.sh` with its `get.sh.sha256`. Once the images are
published, the same workflow (job `release`) creates the **GitHub
Release**: it checks that the tag matches `version` in `package.json`
(otherwise the job fails) and uses the version's changelog section as the
release text (`scripts/release-notes.sh <version>` prints it; try it
before tagging). A version with a `-` (`0.3.0-rc.1`) becomes a
pre-release.

What a release reaches:

- **The update banner.** Core asks GitHub for the newest release once a
  day and shows admins a banner with its notes. A line in the section
  that starts with `Action needed:` (for example
  `- Action needed: move ... before updating`) turns it into a caution
  banner; use it for releases that need the person running Outpost to do
  something.
- **`./update.sh`** installs releases only: the newest `v<version>` tag
  without a pre-release suffix. `get.sh` starts new installs on it too.
  Commits on `main` after the newest release reach nobody until the next
  release.

To fix a release's text afterwards, correct the changelog and run
`gh release edit v<version> --notes-file <(scripts/release-notes.sh <version>)`
(or re-run the workflow's `release` job, which updates an existing
release).
