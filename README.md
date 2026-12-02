# Orahako plugin registry

Curated metadata and automated immutable distribution for the official Orahako
plugin marketplace. Clients read a compact index from the Orahako EdgeOne API
with automatic fallback to GitHub Raw. Every merge to `main` publishes immutable
ZIP archives to **GitHub Immutable Releases** and **Cloudflare R2**
(`https://orahako-cdn.uwen.me/plugins/<id>/<version>.zip`), then synchronizes the
compact index to EdgeOne KV. Binary `.zip` files are never committed to `main`.

Plugin source and build automation live in
[`Youwenqwq/orahako-official-plugins`](https://github.com/Youwenqwq/orahako-official-plugins).
This registry must be publicly readable for anonymous marketplace access. The
source repository should also be public if its `homepage` links are exposed in
the marketplace.

## Distribution contract

The committed `main` branch is the release channel:

```text
plugins/<plugin-id>.json             Curated display and release metadata (no binary ZIPs)
archived/<plugin-id>.json             Hidden plugin metadata excluded from the index
bundles.json                         Curated school bundles
scripts/generate.mjs                 Generate gitignored dist/plugins.json offline
scripts/sync-index.mjs               Publish a compact index to EdgeOne KV
scripts/ingest.mjs                   Ingest a built ZIP into metadata (without committing ZIP)
scripts/ingest-source.mjs            Build from pinned GitHub sourceRef via @orahako/cli
scripts/publish-artifacts.mjs        Publish missing releases to Immutable Releases + R2
scripts/validate-artifacts.mjs       Validate release archives & generate PR audit summary
```

Public URLs are:

```text
index:    https://orahako.welain.com/api/plugins
mirror:   https://raw.githubusercontent.com/Youwenqwq/orahako-plugin-registry/index/plugins.json
ZIP (R2): https://orahako-cdn.uwen.me/plugins/<id>/<version>.zip
Archive:  https://github.com/Youwenqwq/orahako-plugin-registry/releases/download/<id>@<version>/<id>-<version>.zip
```

`zipUrl` points to Cloudflare R2 (served with `Access-Control-Allow-Origin: *`
and `Cache-Control: public, max-age=31536000, immutable`). Every release is also
archived as a GitHub Immutable Release for public auditability and disaster
recovery.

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
  (`owner/repo`) and **must** declare an HTTPS `homepage`; `sourcePath` is optional.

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
| `zipUrl` | Cloudflare R2 URL (`https://orahako-cdn.uwen.me/plugins/<id>/<version>.zip`) |
| `sha256`, `size` | Exact SHA-256 and byte size of the release ZIP |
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

### Community Pull Requests (declarative source build)

Community plugins do **not** commit `.zip` binaries to Git. Instead:

1. Create a feature branch from `main` (never commit directly to `main`).
2. Run `pnpm run ingest:source` pointing to a pinned commit SHA or tag in your
   public GitHub repository:

   ```sh
   pnpm run ingest:source \
     --repository owner/repo \
     --ref <commit-sha-or-tag> \
     --source-path plugins/my-plugin \
     --changelog "Release notes"
   ```

   (Alternatively, maintainers can trigger `Ingest Plugin Release` via
   `workflow_dispatch` with `repository` + `source_ref`.)
3. Open a Pull Request. CI automatically rebuilds from `sourceRef`, verifies the
   manifest and SHA-256, checks immutability, and posts a permission diff audit
   summary (`hosts`, `inject`, `provides`, `nativeCapabilities`).
4. Once merged to `main`, `registry.yml` automatically publishes the verified
   ZIP to GitHub Immutable Releases + Cloudflare R2 and syncs the index to
   EdgeOne KV.

#### Required GitHub Actions Secrets (`orahako-plugin-registry`)

- `REGISTRY_TOKEN` — Bearer token for EdgeOne `PUT /api/plugins`
- `R2_ENDPOINT` — e.g. `https://<account-id>.r2.cloudflarestorage.com` (or with `/<bucket>`)
- `R2_BUCKET` — R2 bucket name (e.g. `orahako`; optional if embedded in `R2_ENDPOINT`)
- `R2_ACCESS_KEY_ID` — Cloudflare R2 S3 API Access Key ID
- `R2_SECRET_ACCESS_KEY` — Cloudflare R2 S3 API Secret Access Key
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
