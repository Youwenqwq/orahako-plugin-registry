import fs from "node:fs"
import path from "node:path"
import { PLUGINS_DIR, serializeJson } from "./lib/registry.mjs"
import { expectedZipUrl, reportError } from "./lib/rules.mjs"

/**
 * One-time metadata migration helper: rewrites `plugins/*.json` release URLs
 * to Cloudflare R2 `zipUrl` and removes any deprecated `fallbackZipUrls`.
 */
function main() {
  const entries = fs.readdirSync(PLUGINS_DIR, { withFileTypes: true })
  let updatedFiles = 0
  let updatedReleases = 0

  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith(".json")) continue
    const filePath = path.join(PLUGINS_DIR, entry.name)
    const plugin = JSON.parse(fs.readFileSync(filePath, "utf8"))
    let changed = false

    for (const release of plugin.versions ?? []) {
      const nextZipUrl = expectedZipUrl(plugin.id, release.version)
      if (release.zipUrl !== nextZipUrl || "fallbackZipUrls" in release) {
        release.zipUrl = nextZipUrl
        delete release.fallbackZipUrls
        changed = true
        updatedReleases += 1
      }
    }

    if (changed) {
      fs.writeFileSync(filePath, serializeJson(plugin))
      updatedFiles += 1
      console.log(`Updated ${entry.name}`)
    }
  }

  console.log(`Migrated ${updatedReleases} release(s) across ${updatedFiles} plugin file(s).`)
}

try {
  main()
} catch (error) {
  reportError(error)
}
