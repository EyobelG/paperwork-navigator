// Shareable summary links (spec feature #10): the link carries the decoded
// summary itself, not a server record -- no backend storage, nothing to
// clean up, and nothing exposed beyond whoever has the URL. Deliberately
// excludes rawText: the summary is meant to be shown to family/a lawyer, and
// the full original document text (which may contain more identifying detail
// than the summary) shouldn't ride along in a URL that browsers/proxies/chat
// apps can log, unless the user explicitly chose to share that much.
function toBase64Url(str) {
  const bytes = new TextEncoder().encode(str)
  let binary = ''
  bytes.forEach((b) => {
    binary += String.fromCharCode(b)
  })
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function fromBase64Url(b64url) {
  const b64 = b64url.replace(/-/g, '+').replace(/_/g, '/')
  const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4)
  const binary = atob(padded)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return new TextDecoder().decode(bytes)
}

export function encodeShareLink(decoded) {
  const payload = {
    docType: decoded.docType,
    summary: decoded.summary,
    redFlags: decoded.redFlags,
    deadline: decoded.deadline,
  }
  const encoded = toBase64Url(JSON.stringify(payload))
  return `${window.location.origin}${window.location.pathname}#/shared?d=${encoded}`
}

export function decodeShareLink() {
  const hash = window.location.hash
  const match = hash.match(/[?&]d=([^&]+)/)
  if (!match) return null
  try {
    const payload = JSON.parse(fromBase64Url(decodeURIComponent(match[1])))
    if (!payload || typeof payload.summary !== 'string') return null
    return payload
  } catch {
    return null
  }
}
