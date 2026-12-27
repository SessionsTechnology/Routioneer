// Read once so the confirmed contents are exactly what the admin previewed.
// The server still validates all collections and references before writing.
export async function readBackupPreview(file) {
  if (file.size > 16 * 1024 * 1024) throw new Error('This backup exceeds the 16 MiB restore limit.')
  let data
  try {
    data = JSON.parse(await file.text())
  } catch {
    throw new Error('Choose a readable JSON file.')
  }
  const legacy = data?.meta === undefined && data?.settings === undefined
    && data?.adminSettings && Array.isArray(data.userItemAssociations)
  const current = data?.meta?.version === 2 && data.settings
    && ['chores', 'checkouts', 'choreCompletions', 'activity'].every((key) => Array.isArray(data[key]))
  if ((!legacy && !current) || !Array.isArray(data.users) || !Array.isArray(data.items)) {
    throw new Error('Choose a version 2 Routioneer backup or an original ExpressACC database.')
  }
  const name = (legacy ? data.adminSettings : data.settings).applicationName
  return {
    data,
    name: typeof name === 'string' && name.trim() ? name : 'Unnamed household',
    people: data.users.length,
    items: data.items.length,
    chores: legacy ? 0 : data.chores.length,
    checkouts: (legacy ? data.userItemAssociations : data.checkouts).length,
  }
}
