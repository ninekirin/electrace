// Shared by paste, submit, diagnostics and the main process. Keep the original
// host spelling for strict IP validation (URL normalizes e.g. 127.1 to 127.0.0.1).
export function extractTarget(value) {
  if (typeof value !== 'string' || value.length > 32768) return ''
  const input = value.trim()
  if (/[\x00-\x1f\x7f\\]/.test(input)) return ''
  const raw = input.match(/^\[[^\]\r\n]*\]\(([^)\s]+)\)$/)?.[1] ?? input
  if (!/^(?:[a-z][a-z\d+.-]*:)?\/\//i.test(raw)) return raw
  const match = raw.match(/^(?:(?:https?|wss?|ftps?|sftp|ssh|rtsp|mqtts?):)?\/\/([^/?#\s]+)(?:[/?#]|$)/i)
  if (!match) return ''
  const hostport = match[1].slice(match[1].lastIndexOf('@') + 1)
  const parts = hostport.match(/^(?:\[([:\da-f.]+)\]|([^:@\[\]%]+))(?::(\d{1,5}))?$/i)
  if (!parts || Number(parts[3]) > 65535) return ''
  try {
    const url = new URL('https://' + match[1])
    if (!url.hostname) return ''
  } catch {
    return ''
  }
  return parts[1] || parts[2]
}
