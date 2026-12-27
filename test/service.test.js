import assert from 'node:assert/strict'
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createDatabase, emptyDatabase } from '../server/database.js'
import { AppError, createService } from '../server/service.js'

test('legacy databases migrate credentials and retain a backup', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'routioneer-legacy-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const file = join(directory, 'db.json')
  await writeFile(file, JSON.stringify({
    adminSettings: { isSetup: true, applicationName: 'Legacy', password: 'old-password', timeSettings: [{ name: 'Monday', hours: 1, minutes: 30 }] },
    users: [{ id: 'u1', userName: 'Legacy User', userPin: '1234', timeLeft: 20 }],
    items: [], userItemAssociations: [],
  }))
  const database = await createDatabase(file)
  const data = database.read()
  assert.equal(data.meta.version, 2)
  assert.equal(data.settings.dailyTimeMinutes.Monday, 90)
  assert.equal(data.settings.passwordHash.includes('old-password'), false)
  assert.equal(data.users[0].pinHash.includes('1234'), false)
  await access(`${file}.bak`)
  const backup = JSON.parse(await readFile(`${file}.bak`, 'utf8'))
  assert.equal(backup.adminSettings.applicationName, 'Legacy')
})

test('the former default application name migrates without changing custom names', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'routioneer-brand-migration-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const file = join(directory, 'db.json')
  const original = emptyDatabase()
  original.settings.applicationName = 'ExpressACC'
  await writeFile(file, JSON.stringify(original))

  const database = await createDatabase(file)
  assert.equal(database.read().settings.applicationName, 'Routioneer')
  await access(`${file}.bak`)

  await database.transaction((data) => { data.settings.applicationName = 'The Smith Family' })
  const reopened = await createDatabase(file)
  assert.equal(reopened.read().settings.applicationName, 'The Smith Family')
})

test('failed transactions restore the last persisted state', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'routioneer-rollback-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const file = join(directory, 'db.json')
  const database = await createDatabase(file)
  await database.transaction(() => {})
  const before = structuredClone(database.read())

  await assert.rejects(
    () => database.transaction((data) => {
      data.settings.applicationName = 'Uncommitted name'
      throw new Error('Simulated transaction failure')
    }),
    /Simulated transaction failure/,
  )

  assert.deepEqual(database.read(), before)
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), before)
})

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'routioneer-test-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const database = await createDatabase(join(directory, 'db.json'))
  const service = createService(database)
  await service.setup({ applicationName: 'Test Center', password: 'password123', timeZone: 'UTC' })
  await service.updateSettings({
    applicationName: 'Test Center', timeZone: 'UTC', password: '',
    dailyTimeMinutes: { Sunday: 60, Monday: 60, Tuesday: 60, Wednesday: 60, Thursday: 60, Friday: 60, Saturday: 60 },
  })
  await service.saveUsers([{ name: 'Alex', pin: '1234' }])
  await service.saveItems([{ name: 'Console', description: 'A timed device', isTimed: true }])
  const admin = await service.getAdminState()
  return { database, service, user: admin.users[0], item: admin.items[0] }
}

test('public and admin state never disclose credential hashes', async (t) => {
  const { service } = await fixture(t)
  const publicState = await service.getPublicState()
  const adminState = await service.getAdminState()
  assert.equal(JSON.stringify(publicState).includes('pinHash'), false)
  assert.equal(JSON.stringify(adminState).includes('pinHash'), false)
  assert.equal(JSON.stringify(adminState).includes('passwordHash'), false)
  assert.equal(JSON.stringify(adminState).includes('familyPasswordHash'), false)
  assert.equal(JSON.stringify(service.exportData()).includes('passwordHash'), false)
  assert.equal(JSON.stringify(service.exportData()).includes('sessionSecret'), false)
  assert.equal(JSON.stringify(service.exportData()).includes('familyPasswordHash'), false)
  assert.equal(JSON.stringify(service.exportData()).includes('familySessionSecret'), false)
  assert.equal(await service.verifyAdmin('password123'), true)
})

test('Family Space credentials are separate from admin credentials and rotate their own sessions', async (t) => {
  const { database, service } = await fixture(t)
  const adminSessionSecret = database.read().settings.sessionSecret
  const firstFamilySessionSecret = database.read().settings.familySessionSecret
  assert.equal(service.status().familySpaceProtected, false)

  await service.updateSettings({ familyPassword: 'family-password' })
  assert.equal(service.status().familySpaceProtected, true)
  assert.equal(await service.verifyFamilyPassword('family-password'), true)
  assert.equal(await service.verifyFamilyPassword('password123'), false)
  assert.notEqual(database.read().settings.familySessionSecret, firstFamilySessionSecret)
  assert.equal(database.read().settings.sessionSecret, adminSessionSecret)

  const protectedState = await service.getAdminState()
  assert.equal(protectedState.settings.familySpaceProtected, true)
  assert.equal('familyPasswordHash' in protectedState.settings, false)
  const secondFamilySessionSecret = database.read().settings.familySessionSecret
  await service.updateSettings({ clearFamilyPassword: true })
  assert.equal(service.status().familySpaceProtected, false)
  assert.notEqual(database.read().settings.familySessionSecret, secondFamilySessionSecret)
  assert.equal(database.read().settings.sessionSecret, adminSessionSecret)
})

test('kiosk settings default safely and are exposed to the appropriate screens', async (t) => {
  const { service } = await fixture(t)
  const before = await service.getAdminState()
  assert.equal(before.settings.kioskMessage, '')
  assert.equal(before.settings.kioskTimeoutSeconds, 30)
  assert.equal(before.settings.darkMode, false)

  await service.updateSettings({
    ...before.settings,
    password: '',
    kioskMessage: 'Please finish your chores before screen time.',
    kioskTimeoutSeconds: 45,
    darkMode: true,
  })
  const publicState = await service.getPublicState()
  assert.equal(publicState.kioskMessage, 'Please finish your chores before screen time.')
  assert.equal(service.status().kioskTimeoutSeconds, 45)
  assert.equal(service.status().darkMode, true)
  assert.equal((await service.getAdminState()).settings.kioskTimeoutSeconds, 45)
  assert.equal((await service.getAdminState()).settings.darkMode, true)
})

test('invalid backups are rejected before current data is replaced', async (t) => {
  const { service } = await fixture(t)
  await assert.rejects(() => service.importData({ meta: { version: 2 }, settings: { applicationName: 'Broken' }, users: [{}], items: [] }), (error) => error.status === 400)
  assert.equal((await service.getAdminState()).settings.applicationName, 'Test Center')
})

test('timed checkouts use elapsed time and persist the remainder on check-in', async (t) => {
  const { database, service, user, item } = await fixture(t)
  await service.checkout(user.id, item.id)
  await database.transaction((data) => {
    data.checkouts[0].checkedOutAt = new Date(Date.now() - 10_000).toISOString()
  })
  const running = (await service.getPublicState()).users[0]
  assert.ok(running.timeRemainingSeconds <= 3590 && running.timeRemainingSeconds >= 3589)
  await service.checkin(user.id)
  const stopped = (await service.getPublicState()).users[0]
  assert.equal(stopped.checkout, null)
  assert.ok(stopped.timeRemainingSeconds <= 3590)
})

test('admins can set an exact allowance and reset it to today’s default', async (t) => {
  const { database, service, user, item } = await fixture(t)
  await service.checkout(user.id, item.id)

  const overridden = await service.setTime(user.id, 1234)
  assert.equal(overridden.timeRemainingSeconds, 1234)
  assert.equal(database.read().checkouts[0].remainingAtCheckout, 1234)

  const reset = await service.resetTime(user.id)
  assert.equal(reset.timeRemainingSeconds, 3600)
  assert.equal(database.read().checkouts[0].remainingAtCheckout, 3600)
})

test('one item cannot be checked out twice', async (t) => {
  const { service, user, item } = await fixture(t)
  await service.saveUsers([{ id: user.id, name: 'Alex' }, { name: 'Sam' }])
  const users = (await service.getAdminState()).users
  await service.checkout(users[0].id, item.id)
  await assert.rejects(() => service.checkout(users[1].id, item.id), (error) => error instanceof AppError && error.status === 409)
})

test('approved chores add their reward to the user allowance once', async (t) => {
  const { service, user } = await fixture(t)
  await service.saveChores([{ title: 'Dishes', description: '', rewardMinutes: 15, recurrence: 'daily', assignedUserIds: [user.id] }])
  const chore = (await service.getAdminState()).chores[0]
  const before = (await service.getPublicState()).users[0].timeRemainingSeconds
  const completion = await service.completeChore(user.id, chore.id)
  await service.reviewCompletion(completion.id, 'approved')
  const after = (await service.getPublicState()).users[0].timeRemainingSeconds
  assert.equal(after, before + 900)
  await assert.rejects(() => service.reviewCompletion(completion.id, 'approved'), (error) => error.status === 404)
})

test('users can undo pending chore submissions but not approved ones', async (t) => {
  const { service, user } = await fixture(t)
  await service.saveChores([{ title: 'Dishes', description: '', rewardMinutes: 15, recurrence: 'daily', assignedUserIds: [user.id] }])
  const chore = (await service.getAdminState()).chores[0]
  await service.completeChore(user.id, chore.id)
  assert.equal((await service.getUserState(user.id)).chores[0].completionStatus, 'pending')

  assert.deepEqual(await service.undoChoreSubmission(user.id, chore.id), { undone: true })
  assert.equal((await service.getUserState(user.id)).chores[0].completionStatus, null)
  const resubmitted = await service.completeChore(user.id, chore.id)
  await service.reviewCompletion(resubmitted.id, 'approved')
  await assert.rejects(
    () => service.undoChoreSubmission(user.id, chore.id),
    (error) => error instanceof AppError && error.status === 409 && error.message.includes('cannot be undone'),
  )
})

test('resetting an approved chore reverses its current-day reward and permits resubmission', async (t) => {
  const { service, user } = await fixture(t)
  await service.saveChores([{ title: 'Dishes', description: '', rewardMinutes: 15, recurrence: 'daily', assignedUserIds: [user.id] }])
  const chore = (await service.getAdminState()).chores[0]
  const before = (await service.getPublicState()).users[0].timeRemainingSeconds
  const completion = await service.completeChore(user.id, chore.id)
  const approved = await service.reviewCompletion(completion.id, 'approved')

  assert.equal(approved.rewardGrantedSeconds, 900)
  assert.equal((await service.getPublicState()).users[0].timeRemainingSeconds, before + 900)

  const result = await service.resetCompletion(completion.id)
  assert.deepEqual(result, { reset: true, reversedSeconds: 900 })
  assert.equal((await service.getPublicState()).users[0].timeRemainingSeconds, before)
  assert.equal((await service.getUserState(user.id)).chores[0].completionStatus, null)
  assert.equal((await service.completeChore(user.id, chore.id)).status, 'pending')
})

test('all assigned chores require approval before any item can be checked out', async (t) => {
  const { service, user, item } = await fixture(t)
  await service.saveItems([{ id: item.id, name: item.name, description: item.description, isTimed: false }])
  await service.saveChores([
    { title: 'Make the bed', description: '', rewardMinutes: 15, recurrence: 'daily', assignedUserIds: [user.id] },
    { title: 'Put clothes away', description: '', rewardMinutes: 0, recurrence: 'daily', assignedUserIds: [user.id] },
  ])
  const userState = await service.getUserState(user.id)
  const [rewardedChore, secondChore] = userState.chores

  assert.equal((await service.getAdminState()).users[0].assignedChoreCount, 2)
  assert.equal(userState.chores.every((chore) => chore.requiredForCheckout), true)
  assert.equal(userState.checkoutBlocked, true)
  await assert.rejects(
    () => service.checkout(user.id, item.id),
    (error) => error instanceof AppError && error.status === 409 && error.message.includes('Make the bed') && error.message.includes('Put clothes away'),
  )

  const rewardedCompletion = await service.completeChore(user.id, rewardedChore.id)
  await service.reviewCompletion(rewardedCompletion.id, 'approved')
  assert.equal((await service.getUserState(user.id)).checkoutBlocked, true)
  await assert.rejects(
    () => service.checkout(user.id, item.id),
    (error) => error instanceof AppError && error.status === 409 && error.message.includes('Put clothes away') && !error.message.includes('Make the bed'),
  )

  const secondCompletion = await service.completeChore(user.id, secondChore.id)
  assert.equal((await service.getUserState(user.id)).checkoutBlocked, true)
  await service.reviewCompletion(secondCompletion.id, 'approved')
  assert.equal((await service.getAdminState()).users[0].assignedChoreCount, 0)
  assert.equal((await service.getUserState(user.id)).checkoutBlocked, false)
  await service.checkout(user.id, item.id)
  assert.equal((await service.getPublicState()).users[0].checkout.item.id, item.id)
})

test('chores only block assigned users and shared chores block everyone', async (t) => {
  const { service, user, item } = await fixture(t)
  await service.saveUsers([{ id: user.id, name: 'Alex' }, { name: 'Sam' }])
  const users = (await service.getAdminState()).users
  await service.saveChores([
    { title: 'Alex task', description: '', rewardMinutes: 0, recurrence: 'daily', assignedUserIds: [users[0].id] },
    { title: 'Shared task', description: '', rewardMinutes: 10, recurrence: 'daily', assignedUserIds: [] },
  ])

  const samState = await service.getUserState(users[1].id)
  assert.deepEqual(samState.chores.map((chore) => chore.title), ['Shared task'])
  assert.equal(samState.checkoutBlocked, true)
  await assert.rejects(
    () => service.checkout(users[1].id, item.id),
    (error) => error instanceof AppError && error.status === 409 && error.message.includes('Shared task') && !error.message.includes('Alex task'),
  )

  const sharedChore = samState.chores[0]
  const completion = await service.completeChore(users[1].id, sharedChore.id)
  assert.equal((await service.getUserState(users[1].id)).checkoutBlocked, true)
  await service.reviewCompletion(completion.id, 'approved')
  assert.equal((await service.getUserState(users[1].id)).checkoutBlocked, false)
  await service.checkout(users[1].id, item.id)
})

test('items assigned to specific users are only visible and usable by those users', async (t) => {
  const { service, user, item } = await fixture(t)
  await service.saveUsers([{ id: user.id, name: 'Alex' }, { name: 'Sam' }])
  const users = (await service.getAdminState()).users
  await service.saveItems([{
    id: item.id,
    name: item.name,
    description: item.description,
    isTimed: item.isTimed,
    assignedUserIds: [users[0].id],
  }])

  assert.deepEqual((await service.getUserState(users[0].id)).availableItems.map((entry) => entry.id), [item.id])
  assert.deepEqual((await service.getUserState(users[1].id)).availableItems, [])
  await assert.rejects(
    () => service.checkout(users[1].id, item.id),
    (error) => error instanceof AppError && error.status === 403 && error.message.includes('not assigned'),
  )
  await service.checkout(users[0].id, item.id)
})

test('chore-only users have no checkout timer or available items and cannot check out', async (t) => {
  const { service, user, item } = await fixture(t)
  await service.saveUsers([{ id: user.id, name: user.name, checkoutEnabled: false }])
  await service.saveChores([{ title: 'Feed the dog', description: '', rewardMinutes: 0, recurrence: 'daily', assignedUserIds: [user.id] }])

  const userState = await service.getUserState(user.id)
  assert.equal(userState.user.checkoutEnabled, false)
  assert.deepEqual(userState.availableItems, [])
  assert.equal(userState.chores[0].title, 'Feed the dog')
  await assert.rejects(
    () => service.checkout(user.id, item.id),
    (error) => error instanceof AppError && error.status === 403 && error.message.includes('not enabled'),
  )

  const kiosk = await service.getPublicState()
  assert.equal(kiosk.users[0].checkoutEnabled, false)
  assert.equal(kiosk.users[0].assignedChoreCount, 1)
  assert.equal((await service.getAdminState()).users[0].assignedChoreCount, 1)
  assert.equal(kiosk.chores[0].assignees[0].name, user.name)
  assert.deepEqual(kiosk.chores[0].assignedUserIds, [user.id])

  const completion = await service.completeChore(user.id, kiosk.chores[0].id)
  assert.equal((await service.getPublicState()).users[0].assignedChoreCount, 1)
  await service.reviewCompletion(completion.id, 'approved')
  const approvedKiosk = await service.getPublicState()
  assert.equal(approvedKiosk.users[0].assignedChoreCount, 0)
  assert.equal((await service.getAdminState()).users[0].assignedChoreCount, 0)
  assert.deepEqual(approvedKiosk.chores, [])
})

test('the kiosk only shows users who still need approval for a shared chore', async (t) => {
  const { service, user } = await fixture(t)
  await service.saveUsers([{ id: user.id, name: 'Alex' }, { name: 'Sam' }])
  const users = (await service.getAdminState()).users
  await service.saveChores([{ title: 'Clear the table', description: '', rewardMinutes: 5, recurrence: 'daily', assignedUserIds: [] }])
  const chore = (await service.getAdminState()).chores[0]

  const alexCompletion = await service.completeChore(users[0].id, chore.id)
  await service.reviewCompletion(alexCompletion.id, 'approved')
  const partiallyComplete = await service.getPublicState()
  assert.equal(partiallyComplete.users[0].assignedChoreCount, 0)
  assert.equal(partiallyComplete.users[1].assignedChoreCount, 1)
  assert.equal(partiallyComplete.chores[0].assignedToEveryone, false)
  assert.deepEqual(partiallyComplete.chores[0].assignees.map((assignee) => assignee.name), ['Sam'])

  const samCompletion = await service.completeChore(users[1].id, chore.id)
  await service.reviewCompletion(samCompletion.id, 'approved')
  assert.deepEqual((await service.getPublicState()).chores, [])
})

test('checkout access cannot be removed while a user has an item out', async (t) => {
  const { service, user, item } = await fixture(t)
  await service.checkout(user.id, item.id)
  await assert.rejects(
    () => service.saveUsers([{ id: user.id, name: user.name, checkoutEnabled: false }]),
    (error) => error instanceof AppError && error.status === 409 && error.message.includes('check in'),
  )
})

test('day rollover auto-returns timed checkouts while keeping untimed checkouts', async (t) => {
  const { database, service, user, item } = await fixture(t)
  const untimed = await service.createItem({ name: 'Book', isTimed: false })
  const sam = await service.createUser({ name: 'Sam' })
  await service.checkout(user.id, item.id)
  await service.checkout(sam.id, untimed.id)

  await database.transaction((data) => {
    for (const entry of data.users) entry.timeDate = '2000-01-01'
  })

  const state = await service.getPublicState()
  const alexAfter = state.users.find((entry) => entry.id === user.id)
  const samAfter = state.users.find((entry) => entry.id === sam.id)
  assert.equal(alexAfter.checkout, null)
  assert.equal(alexAfter.timeRemainingSeconds, 3600)
  assert.equal(samAfter.checkout.item.id, untimed.id)
  assert.equal(samAfter.timeRemainingSeconds, 3600)
})

test('checked-out items cannot be disabled and reconcile cleanly when timing changes', async (t) => {
  const { database, service, user, item } = await fixture(t)
  await service.checkout(user.id, item.id)

  await assert.rejects(
    () => service.updateItem(item.id, { disabled: true }),
    (error) => error instanceof AppError && error.status === 409 && error.message.includes('checked in'),
  )

  await database.transaction((data) => {
    data.checkouts[0].checkedOutAt = new Date(Date.now() - 120_000).toISOString()
  })
  await service.updateItem(item.id, { isTimed: false })
  const afterUntimed = (await service.getPublicState()).users.find((entry) => entry.id === user.id)
  assert.ok(afterUntimed.timeRemainingSeconds <= 3480 && afterUntimed.timeRemainingSeconds >= 3478)

  await database.transaction((data) => {
    data.checkouts[0].checkedOutAt = new Date(Date.now() - 3600_000).toISOString()
  })
  await service.updateItem(item.id, { isTimed: true })
  const afterRetimed = (await service.getPublicState()).users.find((entry) => entry.id === user.id)
  assert.ok(afterRetimed.timeRemainingSeconds <= 3480 && afterRetimed.timeRemainingSeconds >= 3476)
})

test('backup validation rejects invalid time zones and restores credentials atomically', async (t) => {
  const { database, service } = await fixture(t)
  const exported = service.exportData()
  await assert.rejects(
    () => service.importData({ ...exported, settings: { ...exported.settings, timeZone: 'Not/A_Zone' } }),
    (error) => error instanceof AppError && error.status === 400 && error.message.includes('time zone'),
  )
  await assert.rejects(
    () => service.importData({ ...exported, settings: { ...exported.settings, kioskTimeoutSeconds: 1 } }),
    (error) => error instanceof AppError && error.status === 400 && error.message.includes('kiosk timeout'),
  )

  const originalHash = database.read().settings.passwordHash
  const originalSecret = database.read().settings.sessionSecret
  const restored = await service.importData({ ...exported, settings: { ...exported.settings, applicationName: 'Restored Home' } })
  assert.equal(restored.settings.applicationName, 'Restored Home')
  assert.equal(database.read().settings.passwordHash, originalHash)
  assert.equal(database.read().settings.sessionSecret, originalSecret)
})

test('bulk saveUsers and saveChores enforce deletion and disable invariants', async (t) => {
  const { service, user, item } = await fixture(t)
  await service.checkout(user.id, item.id)
  await assert.rejects(
    () => service.saveUsers([{ id: user.id, name: user.name, disabled: true }]),
    (error) => error instanceof AppError && error.status === 409 && error.message.includes('check in'),
  )
  await service.checkin(user.id, { byAdmin: true })

  const chore = await service.createChore({ title: 'Trash', rewardMinutes: 5, recurrence: 'daily', assignedUserIds: [user.id] })
  await service.completeChore(user.id, chore.id)
  await assert.rejects(
    () => service.saveChores([]),
    (error) => error instanceof AppError && error.status === 409 && error.message.includes('pending submission'),
  )
  await assert.rejects(
    () => service.saveUsers([]),
    (error) => error instanceof AppError && error.status === 409 && error.message.includes('pending chore submission'),
  )
})

test('old resolved daily completions are pruned while pending and one-time completions are kept', async (t) => {
  const { database, service, user } = await fixture(t)
  const daily = await service.createChore({ title: 'Daily chore', rewardMinutes: 0, recurrence: 'daily', assignedUserIds: [user.id] })
  const once = await service.createChore({ title: 'One-time chore', rewardMinutes: 0, recurrence: 'once', assignedUserIds: [user.id] })
  const oldDate = new Date(Date.now() - 120 * 24 * 60 * 60 * 1000).toISOString()

  await database.transaction((data) => {
    data.choreCompletions.push(
      { id: 'old-daily', userId: user.id, choreId: daily.id, periodKey: '2025-01-01', status: 'approved', submittedAt: oldDate, reviewedAt: oldDate },
      { id: 'old-once', userId: user.id, choreId: once.id, periodKey: 'once', status: 'approved', submittedAt: oldDate, reviewedAt: oldDate },
    )
  })

  await service.completeChore(user.id, daily.id)
  const ids = database.read().choreCompletions.map((entry) => entry.id)
  assert.equal(ids.includes('old-daily'), false)
  assert.equal(ids.includes('old-once'), true)
})

test('unknown, incomplete, and inconsistent backups leave both files untouched', async (t) => {
  const { service, database } = await fixture(t)
  await service.importData(service.exportData())
  const current = await readFile(database.file)
  const backup = await readFile(database.file + '.bak')
  const data = service.exportData()
  const checkout = { id: 'c', userId: data.users[0].id, itemId: data.items[0].id, checkedOutAt: new Date().toISOString(), remainingAtCheckout: 20 }
  for (const invalid of [
    { settings: {} },
    { adminSettings: {} },
    { ...data, meta: { version: 3 } },
    { ...data, meta: undefined },
    { ...data, activity: undefined },
    { ...data, items: [...data.items, ...data.items] },
    { ...data, checkouts: [{ ...checkout, itemId: 'unknown' }] },
    { ...data, checkouts: [checkout, { ...checkout, id: 'd' }] },
    { ...data, choreCompletions: [{ id: 'chore' }] },
  ]) {
    await assert.rejects(service.importData(invalid), { status: 400 })
  }
  assert.deepEqual(service.exportData(), data)
  assert.deepEqual(await readFile(database.file), current)
  assert.deepEqual(await readFile(database.file + '.bak'), backup)
})

test('a legacy restore keeps local setup and backs up the last queued change', async (t) => {
  const { service, database } = await fixture(t)
  const legacy = {
    adminSettings: { applicationName: 'My Group', timeSettings: [] },
    users: [{ id: 1, userName: 'Taylor' }],
    items: [{ id: 2, itemName: 'Book' }],
    userItemAssociations: [{ id: 3, userId: 1, itemId: 2 }],
  }
  const change = database.transaction((data) => {
    data.settings.applicationName = 'Immediately before restore'
    data.settings.familySessionSecret = 'local-session'
  })
  const restore = service.importData(legacy)
  const [, result] = await Promise.all([change, restore])
  assert.equal(result.settings.applicationName, 'My Group')
  assert.equal(result.users[0].checkout.item.name, 'Book')
  assert.equal(result.settings.isSetup, true)
  assert.equal(database.read().settings.familySessionSecret, 'local-session')
  assert.equal(await service.verifyAdmin('password123'), true)
  const backup = JSON.parse(await readFile(database.file + '.bak', 'utf8'))
  assert.equal(backup.settings.applicationName, 'Immediately before restore')
})

test('startup never migrates a newer schema as if it were ExpressACC', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'routioneer-future-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const file = join(directory, 'db.json')
  const serialized = JSON.stringify({ meta: { version: 3 }, settings: { applicationName: 'Future' } })
  await writeFile(file, serialized)
  await assert.rejects(createDatabase(file), /Unrecognized/)
  assert.equal(await readFile(file, 'utf8'), serialized)
})

test('the admin queue and latest decision include a submission behind 200 newer records', async (t) => {
  const { database, service, user } = await fixture(t)
  const chores = await service.saveChores(Array.from({ length: 201 }, (_, i) => ({
    title: 'Chore ' + i, recurrence: 'daily', rewardMinutes: 0,
  })))
  const first = await service.completeChore(user.id, chores[0].id)
  const submittedAt = new Date(Date.now() - 2000).toISOString()
  const reviewedAt = new Date(Date.now() - 1000).toISOString()
  await database.transaction((data) => {
    data.choreCompletions[0].submittedAt = new Date(Date.now() - 3000).toISOString()
    data.choreCompletions.unshift(...chores.slice(1).map((chore) => ({
      ...first, id: chore.id, choreId: chore.id, status: 'approved', submittedAt, reviewedAt,
    })))
  })
  const admin = await service.getAdminState()
  assert.deepEqual(admin.completions.filter((entry) => entry.status === 'pending').map((entry) => entry.id), [first.id])
  assert.equal(admin.users[0].pendingChoreCount, 1)
  assert.equal((await service.getUserState(user.id)).checkoutBlocked, true)
  await service.reviewCompletion(first.id, 'approved')
  const reviewed = await service.getAdminState()
  assert.equal(reviewed.completions.length, 200)
  assert.equal(reviewed.completions[0].id, first.id)
  assert.equal((await service.getUserState(user.id)).checkoutBlocked, false)
})

test('history cleanup keeps all current approvals beyond the history cap', async (t) => {
  const { database, service } = await fixture(t)
  const users = await service.saveUsers(Array.from({ length: 25 }, (_, i) => ({ name: 'Member ' + i })))
  const chores = await service.saveChores(Array.from({ length: 41 }, (_, i) => ({
    title: 'Task ' + i, recurrence: i === 40 ? 'weekly' : 'daily', rewardMinutes: 5,
  })))
  const daily = await service.completeChore(users[0].id, chores[0].id)
  const weekly = await service.completeChore(users[0].id, chores.at(-1).id)
  await database.transaction((data) => {
    data.choreCompletions = users.flatMap((user) => chores.map((chore) => ({
      id: user.id + '-' + chore.id, userId: user.id, choreId: chore.id,
      periodKey: chore.recurrence === 'weekly' ? weekly.periodKey : daily.periodKey,
      status: 'approved', submittedAt: daily.submittedAt, reviewedAt: weekly.submittedAt,
    })))
    data.choreCompletions[0] = daily
  })
  await service.reviewCompletion(daily.id, 'approved')
  assert.equal(database.read().choreCompletions.length, 1025)
  assert.equal((await service.getPublicState()).chores.length, 0)
  assert.equal((await service.getUserState(users.at(-1).id)).checkoutBlocked, false)
  await assert.rejects(service.completeChore(users.at(-1).id, chores.at(-1).id), { status: 409 })
})

test('a shared chore separates work to do from work awaiting approval per person', async (t) => {
  const { service, user } = await fixture(t)
  await service.createUser({ name: 'Blake' })
  const chore = await service.createChore({ title: 'Water plants', recurrence: 'daily', rewardMinutes: 10 })
  const submitted = await service.completeChore(user.id, chore.id)
  const state = await service.getPublicState()
  assert.equal(state.chores[0].assignedToEveryone, false)
  assert.deepEqual(state.chores[0].assignees.map((a) => Boolean(a.pending)), [true, false])
  const counts = (u) => [u.assignedChoreCount, u.pendingChoreCount]
  assert.deepEqual(state.users.map(counts), [[1, 1], [1, 0]])
  assert.deepEqual((await service.getAdminState()).users.map(counts), [[1, 1], [1, 0]])
  await service.reviewCompletion(submitted.id, 'rejected')
  assert.deepEqual((await service.getPublicState()).users.map(counts), [[1, 0], [1, 0]])
})
