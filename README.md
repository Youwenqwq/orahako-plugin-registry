# Orahako plugin registry

Curated metadata and public distribution bytes for the official Orahako plugin
marketplace. Clients read a compact index from the Orahako EdgeOne API with
automatic fallback to GitHub Raw. Every merge to `main` synchronizes the index
to EdgeOne KV; ZIP bytes remain in this repository.

Plugin source and build automation live in
[`Youwenqwq/orahako-official-plugins`](https://github.com/Youwenqwq/orahako-official-plugins).
This registry must be publicly readable for anonymous marketplace access. The
source repository should also be public if its `homepage` links are exposed in
the marketplace.

## Distribution contract

The committed `main` branch is the release channel:

```text
plugins/<plugin-id>.json             Curated display and release metadata
archived/<plugin-id>.json             Hidden plugin metadata excluded from the index
bundles.json                         Curated school bundles
dist/plugins/<id>/<version>.zip      Exact installable bytes
scripts/generate.mjs                 Generate gitignored dist/plugins.json offline
scripts/sync-index.mjs               Publish a compact index to EdgeOne KV
scripts/ingest.mjs                   Ingest a built ZIP and update metadata
scripts/validate-artifacts.mjs       Validate every committed ZIP offline
```

Public URLs are:

```text
index:  https://orahako.welain.com/api/plugins
mirror: https://raw.githubusercontent.com/Youwenqwq/orahako-plugin-registry/index/plugins.json
ZIP:    https://raw.githubusercontent.com/Youwenqwq/orahako-plugin-registry/main/dist/plugins/<id>/<version>.zip
```

`zipUrl` is an absolute URL generated from the plugin ID and version. The API
serves the schema-v1 index from EdgeOne KV with `Cache-Control: no-store`; the
GitHub Raw mirror remains available for fallback. ZIPs deliberately stay in
this repository and retain immutable URLs. GitHub Raw permits browser
cross-origin reads; GitHub Release asset downloads are not used because their
redirect target does not provide the CORS contract required by the Web PWA and
Capacitor WebView.

Moving metadata into `archived/` hides a plugin from the generated marketplace
index without deleting its immutable, already published ZIP assets.

The registry and every official plugin currently use **API v1**. The initial
plugin release line restarts at **1.0.0**; older EdgeOne packages and URLs are
not compatibility targets.

## Plugin metadata

Every `plugins/<id>.json` contains public display data, release entries, and
registry-internal bookkeeping. The generator strips `repository`, `sourcePath`,
and `order` from the public index while keeping `trust` (`official` or
`community`) so clients can distinguish official and community plugins.

Trust & repository rules:
- `trust: "official"` plugins must live in `Youwenqwq/orahako-official-plugins`
  with a `sourcePath` under `plugins/`. The `orahako.*` ID prefix is reserved
  exclusively for `official` plugins.
- `trust: "community"` plugins live in their author's own GitHub repository
  (`owner/repo`); `sourcePath` is optional.

Public plugin fields:

| Field | Notes |
| --- | --- |
| `id` | Lowercase DNS-like plugin ID; matches the file name |
| `name`, `summary`, `author` | Non-empty marketplace display strings |
| `trust` | `"official"` or `"community"` |
| `homepage` | Optional absolute HTTPS URL |
| `icon` | Optional safe package-relative path |
| `categories` | Non-empty string array |
| `versions` | Releases, newest first |

Release fields:

| Field | Notes |
| --- | --- |
| `version` | SemVer, exactly matching the ZIP manifest |
| `apiVersion` | Must be `1` |
| `minAppVersion` | Optional minimum app SemVer |
| `nativeCapabilities` | Optional unique versioned capability IDs |
| `hosts` | Optional unique lowercase external hostnames |
| `inject`, `provides` | Optional unique root service names |
| `requires` | Optional plugin ID to SemVer range map |
| `platforms` | Non-empty subset of `web` and `android` |
| `zipUrl` | Exact GitHub Raw URL for `dist/plugins/<id>/<version>.zip` |
| `sha256`, `size` | Exact SHA-256 and byte size of the committed ZIP |
| `publishedAt` | ISO-8601 UTC timestamp |
| `changelog` | Optional non-empty release note |

`inject`, `provides`, `requires`, `nativeCapabilities`, and `hosts` must match
the ZIP manifest. The offline validator checks these fields as well as archive
paths, entry/style/icon presence, API version, plugin identity, size, and hash.

## Adding or updating a plugin

> **Direct pushes to `main` are prohibited.** All plugin additions and updates
> must go through a Pull Request validated by CI.

### Official & collaborator plugins (`orahako-official-plugins`)

1. Bump the plugin version in `Youwenqwq/orahako-official-plugins` and push a
   matching tag `<plugin-id>@<version>`.
2. `release-plugin.yml` tests, packs, publishes a GitHub Release, and dispatches
   `ingest-plugin.yml` here to open a reviewed Pull Request automatically.
3. Review and merge the PR into `main`. After validation, `registry.yml`
   publishes the compact index to EdgeOne KV. A failed sync fails the workflow
   instead of silently leaving the release channel stale.

### Manual / community Pull Requests

1. Create a feature branch from `main` (never commit directly to `main`).
2. Run `pnpm run ingest` with the built ZIP:

   ```bash
   # Updating an existing plugin
   pnpm run ingest ../orahako-official-plugins/artifacts/<id>-<version>.zip \
     --changelog "Release note"

   # Adding a new plugin (overrides optional when present in manifest.json)
   pnpm run ingest ../orahako-official-plugins/artifacts/<id>-<version>.zip \
     --source-path plugins/<dir> \
     --changelog "API v1 初始版本。"
   ```

   The command inspects the archive, copies the exact bytes to
   `dist/plugins/<id>/<version>.zip`, creates or updates `plugins/<id>.json`
   with the matching `apiVersion`, `zipUrl`, `sha256`, `size`, `publishedAt`,
   and manifest dependency fields, and validates the generated index. Pass
   `--dry-run` to preview changes without writing files.
3. Run `pnpm run validate` and `pnpm run check:immutable`, then open a Pull
   Request targeting `main`.

A published `<id>@<version>` is immutable: never replace its ZIP or edit its
URL, hash, size, `minAppVersion`, or publication timestamp. CI enforces
immutability on every PR. Bump the plugin version and add a new path for
changed code.

## Commands

Requires Node.js 20+ and pnpm:

```bash
pnpm install
pnpm run ingest <path/to/plugin.zip> [--changelog "..."]  # ingest ZIP, update metadata & index
pnpm run generate                                         # validate metadata and write dist/plugins.json
pnpm run validate                                         # verify committed ZIPs without network access
REGISTRY_TOKEN=... pnpm run sync:index                    # publish compact JSON to EdgeOne KV
```

Generation is deterministic: plugin files are read in file-name order, sorted
by `order`, serialized with two-space JSON indentation and a trailing newline.
`updatedAt` is the latest release `publishedAt`, not the generation time. The
committed mirror stays readable for diffs; only the sync payload uses compact
JSON. The sync command rebuilds and validates the same schema-v1 index, limits
its UTF-8 payload to 256 KiB, and never trims immutable releases or changelogs.
`REGISTRY_SYNC_URL` can override the default API endpoint for a test deployment.

## CI

`.github/workflows/registry.yml` installs dependencies, generates the index
(not committed to `main` so concurrent plugin PRs never conflict), validates
all committed ZIPs offline, and checks release immutability on PRs. It also
uploads the generated index as a workflow artifact for inspection. Pushes to
`main` run a serialized `publish-index` job after validation that publishes
`plugins.json` to the `index` branch for GitHub Raw fallback and syncs the
compact index to EdgeOne KV. Configure the `REGISTRY_TOKEN` Actions secret with
the same value as the EdgeOne function environment variable; this token is
separate from the application release credential.
