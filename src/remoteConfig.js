import { fetchAndActivate, getBoolean } from 'firebase/remote-config'
import { remoteConfig } from './firebase.js'

remoteConfig.settings = { minimumFetchIntervalMillis: 60_000 }
remoteConfig.defaultConfig = { cloud_draft_enabled: true }

export async function isCloudDraftEnabled() {
  try {
    await fetchAndActivate(remoteConfig)
  } catch {
    // offline or first load — fall back to default
  }
  return getBoolean(remoteConfig, 'cloud_draft_enabled')
}
