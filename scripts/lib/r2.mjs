import crypto from "node:crypto"

/**
 * Minimal zero-dependency S3 / Cloudflare R2 client using AWS Signature V4.
 * Supports only the two operations needed by the registry:
 * - `headObject(key)` to enforce immutability before upload
 * - `putObject(key, bytes, headers)` to publish immutable plugin archives
 */

function sha256Hex(data) {
  return crypto.createHash("sha256").update(data).digest("hex")
}

function hmac(key, data) {
  return crypto.createHmac("sha256", key).update(data).digest()
}

function encodeRfc3986(value) {
  return encodeURIComponent(value).replace(/[!'()*]/g, (char) =>
    `%${char.charCodeAt(0).toString(16).toUpperCase()}`
  )
}

function encodeKeyPath(key) {
  return key
    .split("/")
    .filter((segment) => segment.length > 0)
    .map(encodeRfc3986)
    .join("/")
}

function formatAmzDates(date = new Date()) {
  const iso = date.toISOString().replace(/[:-]|\.\d{3}/g, "")
  return { amzDate: iso, dateStamp: iso.slice(0, 8) }
}

/**
 * Parse R2 configuration from environment variables.
 *
 * Accepts either:
 * - `R2_ENDPOINT="https://<account>.r2.cloudflarestorage.com"` + `R2_BUCKET="orahako"`
 * - OR `R2_ENDPOINT="https://<account>.r2.cloudflarestorage.com/orahako"` (bucket embedded in URL)
 */
export function resolveR2Config(env = process.env) {
  const rawEndpoint = (env.R2_ENDPOINT || "").trim().replace(/\/+$/, "")
  const accessKeyId = (env.R2_ACCESS_KEY_ID || "").trim()
  const secretAccessKey = (env.R2_SECRET_ACCESS_KEY || "").trim()
  let bucket = (env.R2_BUCKET || "").trim()

  if (!rawEndpoint || !accessKeyId || !secretAccessKey) {
    return null
  }

  const parsed = new URL(rawEndpoint)
  const pathSegments = parsed.pathname.split("/").filter(Boolean)
  if (!bucket && pathSegments.length === 1) {
    bucket = pathSegments[0]
    parsed.pathname = ""
  } else if (bucket && pathSegments.length === 1 && pathSegments[0] === bucket) {
    parsed.pathname = ""
  }

  if (!bucket) {
    throw new Error("R2_BUCKET is required when not embedded in R2_ENDPOINT")
  }

  return {
    endpointOrigin: parsed.origin,
    bucket,
    accessKeyId,
    secretAccessKey,
    region: (env.R2_REGION || "auto").trim(),
  }
}

export function createR2Client(config) {
  const service = "s3"

  async function signedRequest(method, key, body = null, extraHeaders = {}) {
    const { amzDate, dateStamp } = formatAmzDates()
    const payloadHash = body ? sha256Hex(body) : sha256Hex("")
    const canonicalUri = `/${encodeRfc3986(config.bucket)}/${encodeKeyPath(key)}`
    const url = `${config.endpointOrigin}${canonicalUri}`
    const host = new URL(config.endpointOrigin).host

    const headerMap = new Map()
    headerMap.set("host", host)
    headerMap.set("x-amz-content-sha256", payloadHash)
    headerMap.set("x-amz-date", amzDate)
    for (const [name, value] of Object.entries(extraHeaders)) {
      if (value !== undefined && value !== null) {
        headerMap.set(name.toLowerCase(), String(value).trim())
      }
    }

    const sortedNames = [...headerMap.keys()].sort()
    const canonicalHeaders = sortedNames.map((name) => `${name}:${headerMap.get(name)}\n`).join("")
    const signedHeaders = sortedNames.join(";")
    const canonicalRequest = [
      method,
      canonicalUri,
      "",
      canonicalHeaders,
      signedHeaders,
      payloadHash,
    ].join("\n")

    const credentialScope = `${dateStamp}/${config.region}/${service}/aws4_request`
    const stringToSign = [
      "AWS4-HMAC-SHA256",
      amzDate,
      credentialScope,
      sha256Hex(canonicalRequest),
    ].join("\n")

    const kDate = hmac(`AWS4${config.secretAccessKey}`, dateStamp)
    const kRegion = hmac(kDate, config.region)
    const kService = hmac(kRegion, service)
    const kSigning = hmac(kService, "aws4_request")
    const signature = crypto.createHmac("sha256", kSigning).update(stringToSign).digest("hex")

    const authorization = `AWS4-HMAC-SHA256 Credential=${config.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`

    const fetchHeaders = {}
    for (const [name, value] of headerMap) {
      if (name === "host") continue
      fetchHeaders[name] = value
    }
    fetchHeaders.authorization = authorization

    return fetch(url, {
      method,
      headers: fetchHeaders,
      body: body ?? undefined,
      signal: AbortSignal.timeout(60_000),
    })
  }

  return {
    async headObject(key) {
      const response = await signedRequest("HEAD", key)
      if (response.status === 404) return { exists: false }
      if (!response.ok) {
        throw new Error(`R2 HEAD ${key} returned HTTP ${response.status}`)
      }
      return {
        exists: true,
        contentLength: Number(response.headers.get("content-length") || 0),
        etag: response.headers.get("etag") || undefined,
      }
    },

    async putObject(key, bytes, { contentType = "application/zip", cacheControl } = {}) {
      const response = await signedRequest("PUT", key, bytes, {
        "content-type": contentType,
        ...(cacheControl ? { "cache-control": cacheControl } : {}),
      })
      if (!response.ok) {
        const detail = (await response.text()).slice(0, 400)
        throw new Error(`R2 PUT ${key} returned HTTP ${response.status}: ${detail}`)
      }
    },
  }
}
