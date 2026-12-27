import assert from 'node:assert/strict'
import test from 'node:test'
import { readBackupPreview } from '../client/src/lib/backup.js'
import { emptyDatabase } from '../server/database.js'

test('the restore preview counts records and keeps the exact contents to be confirmed', async () => {
  const data = emptyDatabase()
  data.settings.applicationName = 'Maple House'
  data.users.push({ id: 'a' }, { id: 'b' })
  data.items.push({ id: 'x' })
  data.chores.push({ id: 'c' })
  data.checkouts.push({ id: 'y', itemId: 'x', userId: 'a' })
  const preview = await readBackupPreview(new File([JSON.stringify(data)], 'backup.json'))
  assert.deepEqual(preview, { data, name: 'Maple House', people: 2, items: 1, chores: 1, checkouts: 1 })
})

test('the preview recognizes the original ExpressACC format', async () => {
  const data = { adminSettings: { applicationName: 'Home' }, users: [], items: [], userItemAssociations: [] }
  const preview = await readBackupPreview(new File([JSON.stringify(data)], 'legacy.json'))
  assert.deepEqual(preview, { data, name: 'Home', people: 0, items: 0, chores: 0, checkouts: 0 })
})

test('an oversized, unreadable, incomplete, or unknown file cannot reach the confirmation step', async () => {
  await assert.rejects(readBackupPreview({ size: 16 * 1024 * 1024 + 1 }), /16 MiB/)
  await assert.rejects(readBackupPreview(new File(['bad json'], 'invalid.json')), /readable JSON/)
  for (const data of [null, { settings: {} }, { ...emptyDatabase(), chores: null }, { ...emptyDatabase(), meta: { version: 3 } }]) {
    await assert.rejects(readBackupPreview(new File([JSON.stringify(data)], 'unknown.json')), /version 2/)
  }
})
