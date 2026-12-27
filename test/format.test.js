import assert from 'node:assert/strict'
import test from 'node:test'
import { formatDate, formatDuration } from '../client/src/lib/format.js'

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
