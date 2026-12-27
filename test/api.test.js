import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { io as createSocketClient } from 'socket.io-client'
import { createApplication } from '../index.js'

test('the HTTP kiosk loads local assets and trusted HTTPS deployments retain request upgrades', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'routioneer-headers-'))
  const application = await createApplication({ databaseFile: join(directory, 'db.json'), trustProxy: 1 })
  t.after(async () => {
    await application.close()
    await rm(directory, { recursive: true, force: true })
  })
  await new Promise((resolve) => application.server.listen(0, '127.0.0.1', resolve))
  const url = 'http://127.0.0.1:' + application.server.address().port + '/api/health'
  const http = (await fetch(url)).headers.get('content-security-policy')
  const https = (await fetch(url, { headers: { 'X-Forwarded-Proto': 'https' } })).headers.get('content-security-policy')
  assert.match(http, /script-src 'self'/)
  assert.doesNotMatch(http, /upgrade-insecure-requests/)
  assert.match(https, /upgrade-insecure-requests/)
  assert.deepEqual(https.split(';').filter((part) => part !== 'upgrade-insecure-requests'), http.split(';'))
})

test('HTTP setup and admin authentication protect private state', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'routioneer-api-'))
  const publicPath = join(directory, 'dist')
  await mkdir(join(publicPath, 'assets'), { recursive: true })
  await writeFile(join(publicPath, 'index.html'), '<!doctype html><script src="/assets/app-123.js"></script>')
  await writeFile(join(publicPath, 'assets', 'app-123.js'), 'console.log("test asset")')
  const recoveryLogs = []
  const application = await createApplication({
    databaseFile: join(directory, 'db.json'),
    publicPath,
    recoveryLogger: (message) => recoveryLogs.push(message),
  })
  await new Promise((resolve) => application.server.listen(0, '127.0.0.1', resolve))
  const address = application.server.address()
  const origin = `http://127.0.0.1:${address.port}`
  const base = `${origin}/api`
  t.after(async () => {
    await application.close()
    assert.equal(application.server.listening, false)
    await rm(directory, { recursive: true, force: true })
  })

  const index = await fetch(origin)
  assert.match(index.headers.get('cache-control'), /no-cache/)
  const asset = await fetch(`${origin}/assets/app-123.js`)
  assert.match(asset.headers.get('cache-control'), /max-age=31536000/)
  assert.match(asset.headers.get('cache-control'), /immutable/)

  const health = await fetch(`${base}/health`)
  assert.equal(health.status, 200)
  assert.equal((await health.json()).ok, true)

  const unauthorized = await fetch(`${base}/admin/state`)
  assert.equal(unauthorized.status, 401)
  const missing = await fetch(`${base}/not-a-route`)
  assert.equal(missing.status, 404)
  assert.equal((await missing.json()).error, 'API endpoint not found.')

  const setup = await fetch(`${base}/setup`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ applicationName: 'API Test', password: 'password123', timeZone: 'UTC' }),
  })
  assert.equal(setup.status, 200)

  const login = await fetch(`${base}/admin/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'password123' }),
  })
  assert.equal(login.status, 200)
  const cookie = login.headers.get('set-cookie').split(';')[0]
  assert.match(cookie, /^routioneer_admin=/)
  const authorized = await fetch(`${base}/admin/state`, { headers: { cookie } })
  assert.equal(authorized.status, 200)
  const legacyCookie = cookie.replace(/^routioneer_admin=/, 'expressacc_admin=')
  assert.equal((await fetch(`${base}/admin/me`, { headers: { cookie: legacyCookie } })).status, 200)
  const authorizedState = await authorized.json()
  assert.equal(authorizedState.settings.applicationName, 'API Test')

  const updatedSettings = await fetch(`${base}/admin/settings`, {
    method: 'PATCH', headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({
      ...authorizedState.settings,
      password: '',
      kioskMessage: 'Welcome to the kiosk',
      kioskTimeoutSeconds: 45,
      darkMode: true,
    }),
  })
  assert.equal(updatedSettings.status, 200)
  assert.equal((await updatedSettings.json()).kioskTimeoutSeconds, 45)
  assert.equal((await (await fetch(`${base}/status`)).json()).darkMode, true)
  const publicState = await fetch(`${base}/state`)
  assert.equal((await publicState.json()).kioskMessage, 'Welcome to the kiosk')

  const savedUsers = await fetch(`${base}/admin/users`, {
    method: 'PUT', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify([{ name: 'Alex' }]),
  })
  assert.equal(savedUsers.status, 200)
  const user = (await savedUsers.json())[0]
  const publicUsers = await (await fetch(`${base}/state`)).json()
  assert.equal(publicUsers.users.find((entry) => entry.id === user.id).hasPin, false)

  const setTime = await fetch(`${base}/admin/users/${user.id}/time`, {
    method: 'PUT', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ timeRemainingSeconds: 1800 }),
  })
  assert.equal(setTime.status, 200)
  assert.equal((await setTime.json()).timeRemainingSeconds, 1800)
  const resetTime = await fetch(`${base}/admin/users/${user.id}/time/reset`, { method: 'POST', headers: { cookie } })
  assert.equal(resetTime.status, 200)
  assert.equal((await resetTime.json()).timeRemainingSeconds, 0)

  const savedChores = await fetch(`${base}/admin/chores`, {
    method: 'PUT', headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify([{ title: 'Dishes', rewardMinutes: 10, recurrence: 'daily', assignedUserIds: [user.id] }]),
  })
  assert.equal(savedChores.status, 200)
  const chore = (await savedChores.json())[0]
  const savedItems = await fetch(`${base}/admin/items`, {
    method: 'PUT', headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify([{ name: 'Board game', isTimed: false, assignedUserIds: [user.id] }]),
  })
  assert.equal(savedItems.status, 200)
  const item = (await savedItems.json())[0]
  const unlock = await fetch(`${base}/users/${user.id}/unlock`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pin: '' }),
  })
  const userToken = (await unlock.json()).token
  const blockedCheckout = await fetch(`${base}/users/${user.id}/checkout`, {
    method: 'POST', headers: { authorization: `Bearer ${userToken}`, 'content-type': 'application/json' },
    body: JSON.stringify({ itemId: item.id }),
  })
  assert.equal(blockedCheckout.status, 409)
  assert.match((await blockedCheckout.json()).error, /Dishes/)
  const submitted = await fetch(`${base}/users/${user.id}/chores/${chore.id}/complete`, {
    method: 'POST', headers: { authorization: `Bearer ${userToken}` },
  })
  let completion = await submitted.json()
  const undone = await fetch(`${base}/users/${user.id}/chores/${chore.id}/complete`, {
    method: 'DELETE', headers: { authorization: `Bearer ${userToken}` },
  })
  assert.equal(undone.status, 200)
  assert.equal((await undone.json()).undone, true)
  const resubmitted = await fetch(`${base}/users/${user.id}/chores/${chore.id}/complete`, {
    method: 'POST', headers: { authorization: `Bearer ${userToken}` },
  })
  assert.equal(resubmitted.status, 200)
  completion = await resubmitted.json()
  const approved = await fetch(`${base}/admin/completions/${completion.id}/review`, {
    method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ status: 'approved' }),
  })
  assert.equal(approved.status, 200)
  const checkout = await fetch(`${base}/users/${user.id}/checkout`, {
    method: 'POST', headers: { authorization: `Bearer ${userToken}`, 'content-type': 'application/json' },
    body: JSON.stringify({ itemId: item.id }),
  })
  assert.equal(checkout.status, 200)
  const resetCompletion = await fetch(`${base}/admin/completions/${completion.id}/reset`, { method: 'POST', headers: { cookie } })
  assert.equal(resetCompletion.status, 200)
  assert.equal((await resetCompletion.json()).reset, true)

  const recoveryRequest = await fetch(`${base}/admin/recovery/request`, { method: 'POST' })
  assert.equal(recoveryRequest.status, 202)
  const recoveryResponse = await recoveryRequest.json()
  assert.deepEqual(recoveryResponse, { requested: true, expiresInSeconds: 600 })
  assert.equal(JSON.stringify(recoveryResponse).includes('Recovery code'), false)
  assert.equal(recoveryLogs.length, 1)
  const recoveryCode = recoveryLogs[0].match(/Recovery code: ([A-F0-9-]+)/)?.[1]
  assert.match(recoveryCode, /^[A-F0-9]{4}(?:-[A-F0-9]{4}){3}$/)

  const wrongRecovery = await fetch(`${base}/admin/recovery/reset`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code: '0000-0000-0000-0000', password: 'new-password-123' }),
  })
  assert.equal(wrongRecovery.status, 401)

  const recovered = await fetch(`${base}/admin/recovery/reset`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code: recoveryCode.toLowerCase(), password: 'new-password-123' }),
  })
  assert.equal(recovered.status, 200)
  assert.deepEqual(await recovered.json(), { reset: true })

  const oldSession = await fetch(`${base}/admin/state`, { headers: { cookie } })
  assert.equal(oldSession.status, 401)
  const oldPassword = await fetch(`${base}/admin/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'password123' }),
  })
  assert.equal(oldPassword.status, 401)
  const newPassword = await fetch(`${base}/admin/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'new-password-123' }),
  })
  assert.equal(newPassword.status, 200)

  const reusedRecovery = await fetch(`${base}/admin/recovery/reset`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code: recoveryCode, password: 'another-password-123' }),
  })
  assert.equal(reusedRecovery.status, 401)
})

test('Family Space uses a separate remembered session and invalidates it when the password changes', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'routioneer-family-api-'))
  const publicPath = join(directory, 'dist')
  await mkdir(publicPath, { recursive: true })
  await writeFile(join(publicPath, 'index.html'), '<!doctype html><title>Routioneer test</title>')
  const application = await createApplication({ databaseFile: join(directory, 'db.json'), publicPath })
  await new Promise((resolve) => application.server.listen(0, '127.0.0.1', resolve))
  const address = application.server.address()
  const origin = `http://127.0.0.1:${address.port}`
  const base = `${origin}/api`
  t.after(async () => {
    await application.close()
    await rm(directory, { recursive: true, force: true })
  })

  let response = await fetch(`${base}/setup`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ applicationName: 'Protected Family', password: 'admin-password', timeZone: 'UTC' }),
  })
  assert.equal(response.status, 200)
  response = await fetch(`${base}/admin/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'admin-password' }),
  })
  const adminCookie = response.headers.get('set-cookie').split(';')[0]

  response = await fetch(`${base}/admin/settings`, {
    method: 'PATCH', headers: { cookie: adminCookie, 'content-type': 'application/json' },
    body: JSON.stringify({ familyPassword: 'family-password' }),
  })
  assert.equal(response.status, 200)
  assert.equal((await response.json()).familySpaceProtected, true)
  assert.equal((await (await fetch(`${base}/status`)).json()).familySpaceProtected, true)

  assert.equal((await fetch(`${base}/state`)).status, 401)
  assert.equal((await fetch(`${base}/state`, { headers: { cookie: adminCookie } })).status, 401)
  response = await fetch(`${base}/family/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'admin-password' }),
  })
  assert.equal(response.status, 401)
  response = await fetch(`${base}/family/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'family-password' }),
  })
  assert.equal(response.status, 200)
  const setCookie = response.headers.get('set-cookie')
  assert.match(setCookie, /routioneer_family=/)
  assert.match(setCookie, /HttpOnly/i)
  assert.match(setCookie, /SameSite=Strict/i)
  assert.match(setCookie, /Max-Age=2592000/i)
  const familyCookie = setCookie.split(';')[0]
  assert.equal((await fetch(`${base}/family/me`, { headers: { cookie: familyCookie } })).status, 200)
  const legacyFamilyCookie = familyCookie.replace(/^routioneer_family=/, 'expressacc_family=')
  assert.equal((await fetch(`${base}/family/me`, { headers: { cookie: legacyFamilyCookie } })).status, 200)
  assert.equal((await fetch(`${base}/state`, { headers: { cookie: familyCookie } })).status, 200)

  const familySocket = createSocketClient(origin, { transports: ['websocket'], extraHeaders: { cookie: familyCookie } })
  t.after(() => familySocket.close())
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Timed out waiting for protected checkout data.')), 3000)
    familySocket.once('checkout:update', () => { clearTimeout(timeout); resolve() })
    familySocket.once('connect_error', reject)
  })
  const familyLocked = new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Timed out waiting for the expired Family Space session to lock.')), 3000)
    familySocket.once('family:locked', () => { clearTimeout(timeout); resolve() })
  })

  response = await fetch(`${base}/admin/settings`, {
    method: 'PATCH', headers: { cookie: adminCookie, 'content-type': 'application/json' },
    body: JSON.stringify({ familyPassword: 'new-family-password' }),
  })
  assert.equal(response.status, 200)
  await familyLocked
  assert.equal((await fetch(`${base}/state`, { headers: { cookie: familyCookie } })).status, 401)

  response = await fetch(`${base}/family/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'new-family-password' }),
  })
  const newFamilyCookie = response.headers.get('set-cookie').split(';')[0]
  assert.equal((await fetch(`${base}/state`, { headers: { cookie: newFamilyCookie } })).status, 200)

  response = await fetch(`${base}/admin/settings`, {
    method: 'PATCH', headers: { cookie: adminCookie, 'content-type': 'application/json' },
    body: JSON.stringify({ clearFamilyPassword: true }),
  })
  assert.equal(response.status, 200)
  assert.equal((await response.json()).familySpaceProtected, false)
  assert.equal((await fetch(`${base}/state`)).status, 200)
})

test('admin password change validates length, rotates sessions, and admin can force check-in', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'routioneer-admin-sec-'))
  const publicPath = join(directory, 'dist')
  await mkdir(publicPath, { recursive: true })
  await writeFile(join(publicPath, 'index.html'), '<!doctype html><title>Routioneer test</title>')
  const application = await createApplication({ databaseFile: join(directory, 'db.json'), publicPath })
  await new Promise((resolve) => application.server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${application.server.address().port}/api`
  t.after(async () => {
    await application.close()
    await rm(directory, { recursive: true, force: true })
  })

  assert.equal(application.app.get('trust proxy'), false)

  await fetch(`${base}/setup`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ applicationName: 'Sec Test', password: 'password123', timeZone: 'UTC' }),
  })
  const firstLogin = await fetch(`${base}/admin/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'password123' }),
  })
  const secondLogin = await fetch(`${base}/admin/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'password123' }),
  })
  const firstCookie = firstLogin.headers.get('set-cookie').split(';')[0]
  const secondCookie = secondLogin.headers.get('set-cookie').split(';')[0]

  const shortPass = await fetch(`${base}/admin/settings`, {
    method: 'PATCH', headers: { cookie: firstCookie, 'content-type': 'application/json' },
    body: JSON.stringify({ password: 'short' }),
  })
  assert.equal(shortPass.status, 400)

  const changedPass = await fetch(`${base}/admin/settings`, {
    method: 'PATCH', headers: { cookie: firstCookie, 'content-type': 'application/json' },
    body: JSON.stringify({ password: 'brand-new-password' }),
  })
  assert.equal(changedPass.status, 200)
  const refreshedCookie = changedPass.headers.get('set-cookie').split(';')[0]
  assert.equal((await fetch(`${base}/admin/me`, { headers: { cookie: refreshedCookie } })).status, 200)
  assert.equal((await fetch(`${base}/admin/me`, { headers: { cookie: firstCookie } })).status, 401)
  assert.equal((await fetch(`${base}/admin/me`, { headers: { cookie: secondCookie } })).status, 401)

  const user = await (await fetch(`${base}/admin/users`, {
    method: 'POST', headers: { cookie: refreshedCookie, 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Alex' }),
  })).json()
  const item = await (await fetch(`${base}/admin/items`, {
    method: 'POST', headers: { cookie: refreshedCookie, 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Switch', isTimed: false }),
  })).json()
  await application.service.checkout(user.id, item.id)

  const forcedReturn = await fetch(`${base}/admin/users/${user.id}/checkin`, {
    method: 'POST', headers: { cookie: refreshedCookie },
  })
  assert.equal(forcedReturn.status, 200)
  assert.equal((await forcedReturn.json()).checkout, null)
})

test('family logout revokes that session across HTTP and WebSockets without affecting other devices', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'routioneer-logout-revoke-'))
  const publicPath = join(directory, 'dist')
  await mkdir(publicPath, { recursive: true })
  await writeFile(join(publicPath, 'index.html'), '<!doctype html><title>Routioneer test</title>')
  const application = await createApplication({ databaseFile: join(directory, 'db.json'), publicPath })
  await new Promise((resolve) => application.server.listen(0, '127.0.0.1', resolve))
  const origin = `http://127.0.0.1:${application.server.address().port}`
  const base = `${origin}/api`
  t.after(async () => {
    await application.close()
    await rm(directory, { recursive: true, force: true })
  })

  await fetch(`${base}/setup`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ applicationName: 'Revoke Test', password: 'admin-password', timeZone: 'UTC' }),
  })
  const adminCookie = (await fetch(`${base}/admin/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'admin-password' }),
  })).headers.get('set-cookie').split(';')[0]
  await fetch(`${base}/admin/settings`, {
    method: 'PATCH', headers: { cookie: adminCookie, 'content-type': 'application/json' },
    body: JSON.stringify({ familyPassword: 'family-password' }),
  })

  const deviceACookie = (await fetch(`${base}/family/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'family-password' }),
  })).headers.get('set-cookie').split(';')[0]
  const deviceBCookie = (await fetch(`${base}/family/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'family-password' }),
  })).headers.get('set-cookie').split(';')[0]

  const socketA = createSocketClient(origin, { transports: ['websocket'], extraHeaders: { cookie: deviceACookie } })
  t.after(() => socketA.close())
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Timed out waiting for initial checkout:update.')), 3000)
    socketA.once('checkout:update', () => { clearTimeout(timeout); resolve() })
    socketA.once('connect_error', reject)
  })
  const locked = new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Timed out waiting for family:locked after logout.')), 3000)
    socketA.once('family:locked', () => { clearTimeout(timeout); resolve() })
  })

  await fetch(`${base}/family/logout`, { method: 'POST', headers: { cookie: deviceACookie } })
  await locked
  assert.equal((await fetch(`${base}/state`, { headers: { cookie: deviceACookie } })).status, 401)
  assert.equal((await fetch(`${base}/state`, { headers: { cookie: deviceBCookie } })).status, 200)
})

function nextEvent(socket, event) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Missing ' + event)), 5000)
    socket.once(event, (data) => { clearTimeout(timeout); resolve(data) })
  })
}

async function timerFixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'routioneer-timers-'))
  const application = await createApplication({ databaseFile: join(directory, 'db.json') })
  const { service, server } = application
  const clients = []
  t.after(async () => {
    for (const client of clients) client.close()
    await application.close()
    await rm(directory, { recursive: true, force: true })
  })
  const user = await service.createUser({ name: 'Alex' })
  const item = await service.createItem({ name: 'Tablet', isTimed: true })
  await service.setTime(user.id, 900)
  await service.checkout(user.id, item.id)
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const connect = (auth = {}) => {
    const socket = createSocketClient(`http://127.0.0.1:${server.address().port}`, { transports: ['websocket'], auth })
    clients.push(socket)
    return socket
  }
  return { connect, item, database: application.database }
}

test('midnight rollover refreshes open profiles and the full board', async (t) => {
  const { database, connect, item } = await timerFixture(t)
  const client = connect({ timerTicks: true })
  const initial = await nextEvent(client, 'checkout:update')
  assert.equal(initial.users[0].checkout.item.id, item.id)
  const changed = nextEvent(client, 'state:changed')
  const updated = nextEvent(client, 'checkout:update')
  await database.transaction((data) => { data.users[0].timeDate = '2000-01-01' })
  const [, state] = await Promise.all([changed, updated])
  assert.equal(state.users[0].checkout, null)
  assert.equal(state.users[0].timeRemainingSeconds, 0)
})

test('timer-only updates preserve the full snapshot for older screens', async (t) => {
  const { connect } = await timerFixture(t)
  const client = connect({ timerTicks: true })
  const legacy = connect()
  const [initial] = await Promise.all([nextEvent(client, 'checkout:update'), nextEvent(legacy, 'checkout:update')])
  let snapshots = 0
  client.on('checkout:update', () => snapshots++)
  const [ticks, full] = await Promise.all([nextEvent(client, 'checkout:tick'), nextEvent(legacy, 'checkout:update')])
  assert.equal(snapshots, 0)
  assert.equal(ticks.length, 1)
  assert.deepEqual(Object.keys(ticks[0]).sort(), ['checkoutId', 'timeRemainingSeconds'])
  assert.equal(ticks[0].checkoutId, initial.users[0].checkout.id)
  assert.ok(Math.abs(ticks[0].timeRemainingSeconds - full.users[0].timeRemainingSeconds) <= 1)
})
