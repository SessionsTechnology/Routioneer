import assert from 'node:assert/strict'
import test from 'node:test'
import { choresToDo, formatDate, formatDuration, timeZoneOptions } from '../client/src/lib/format.js'

test('formatDuration formats seconds as zero-padded HH:MM:SS and clamps negatives', () => {
  assert.equal(formatDuration(0), '00:00:00')
  assert.equal(formatDuration(-30), '00:00:00')
  assert.equal(formatDuration(Number.NaN), '00:00:00')
  assert.equal(formatDuration(65), '00:01:05')
  assert.equal(formatDuration(3661), '01:01:01')
  assert.equal(formatDuration(36000), '10:00:00')
})

test('formatDate formats ISO timestamps into a readable date string', () => {
  const formatted = formatDate('2026-06-15T12:30:00.000Z')
  assert.equal(typeof formatted, 'string')
  assert.ok(formatted.includes('2026'))
})

test('admin activity follows the household day across midnight', () => {
  const value = '2026-01-01T03:00:00.000Z'
  assert.match(formatDate(value, 'America/Los_Angeles'), /2025/)
  assert.match(formatDate(value, 'UTC'), /2026/)
})

test('submitted chores still block checkout but are no longer to do', () => {
  assert.equal(choresToDo({ assignedChoreCount: 3, pendingChoreCount: 2 }), 1)
  assert.equal(choresToDo({ assignedChoreCount: 1, pendingChoreCount: 1 }), 0)
  assert.equal(choresToDo({ assignedChoreCount: 2 }), 2)
})

test('UTC and the saved zone are selectable even if Intl omits them', () => {
  const options = timeZoneOptions('US/Pacific')
  assert.ok(options.includes('US/Pacific'))
  assert.ok(options.includes('UTC'))
  assert.equal(timeZoneOptions('UTC').filter((zone) => zone === 'UTC').length, 1)
})
