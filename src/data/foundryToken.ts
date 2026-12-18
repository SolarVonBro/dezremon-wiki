// Pure helper for building the compact `dwf1:...` connection key consumed by the Foundry VTT module.
export const FOUNDRY_TOKEN_PREFIX = 'dwf1:'

export interface FoundryConnectionPayload {
  wid: string
  wname?: string
  rt?: string
  site?: string
}

function encodeUtf8Base64(str: string): string {
  const bytes = new TextEncoder().encode(str)
  let bin = ''
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i])
  return btoa(bin)
}

export function buildFoundryConnectionKey(payload: FoundryConnectionPayload): string {
  const clean: FoundryConnectionPayload = {
    wid: payload.wid.trim(),
    ...(payload.wname?.trim() ? { wname: payload.wname.trim() } : {}),
    ...(payload.rt?.trim() ? { rt: payload.rt.trim() } : {}),
    ...(payload.site?.trim() ? { site: payload.site.trim() } : {}),
  }
  return FOUNDRY_TOKEN_PREFIX + encodeUtf8Base64(JSON.stringify(clean))
}
