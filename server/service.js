import { randomBytes, randomUUID } from 'node:crypto'
import { hashSecret, verifySecret } from './auth.js'
import { emptyDatabase, isLegacyDatabase, weekdays } from './database.js'

const MAX_USERS = 100
const MAX_ITEMS = 250
const MAX_CHORES = 250
const COMPLETION_RETENTION_DAYS = 90
const MAX_RESOLVED_COMPLETIONS = 1000
const VALID_RECURRENCES = new Set(['once', 'daily', 'weekly'])

export class AppError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

function isValidTimeZone(value) {
  if (typeof value !== 'string' || !value) return false
  try {
    new Intl.DateTimeFormat('en', { timeZone: value })
    return true
  } catch {
    return false
  }
}

function localDate(date, timeZone) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'long',
  }).formatToParts(date)
  const get = (type) => parts.find((part) => part.type === type)?.value
  return { key: `${get('year')}-${get('month')}-${get('day')}`, weekday: get('weekday') }
}

function weekKey(dayKey) {
  const date = new Date(`${dayKey}T12:00:00Z`)
  const day = date.getUTCDay() || 7
  date.setUTCDate(date.getUTCDate() - day + 1)
  return date.toISOString().slice(0, 10)
}

function log(data, type, message, details = {}) {
  data.activity.unshift({ id: randomUUID(), type, message, details, createdAt: new Date().toISOString() })
  data.activity = data.activity.slice(0, 500)
}

function pruneChoreCompletions(data, now = new Date()) {
  const cutoffMs = now.getTime() - COMPLETION_RETENTION_DAYS * 24 * 60 * 60 * 1000
  const today = localDate(now, data.settings.timeZone).key
  const periods = currentPeriods(data, today)
  let resolvedKept = 0
  data.choreCompletions = data.choreCompletions.filter((entry) => {
    if (entry.status === 'pending') return true
    // Active approvals enforce checkout rules even when history is full.
    if (entry.status === 'approved' && (periods.get(entry.choreId) === entry.periodKey || entry.rewardGrantedTimeDate === today)) return true
    const timestamp = Date.parse(entry.reviewedAt || entry.submittedAt || '')
    if (Number.isFinite(timestamp) && timestamp < cutoffMs) return false
    if (resolvedKept >= MAX_RESOLVED_COMPLETIONS) return false
    resolvedKept += 1
    return true
  })
}

function publicUser(user, data, now = new Date()) {
  const checkout = data.checkouts.find((entry) => entry.userId === user.id)
  const item = checkout && data.items.find((entry) => entry.id === checkout.itemId)
  let seconds = user.timeRemainingSeconds
  if (checkout && item?.isTimed) {
    seconds = Math.max(0, checkout.remainingAtCheckout - Math.floor((now - new Date(checkout.checkedOutAt)) / 1000))
  }
  return {
    id: user.id,
    name: user.name,
    hasPin: Boolean(user.pinHash),
    disabled: user.disabled,
    checkoutEnabled: user.checkoutEnabled !== false,
    timeRemainingSeconds: seconds,
    checkout: checkout && item ? {
      id: checkout.id,
      checkedOutAt: checkout.checkedOutAt,
      item: { id: item.id, name: item.name, description: item.description, isTimed: item.isTimed },
    } : null,
  }
}

function adminUser(user, data, status = currentChoreStatus(data)) {
  const blockers = requiredChoreBlockers(data, user.id, status)
  return {
    ...publicUser(user, data),
    createdAt: user.createdAt,
    assignedChoreCount: blockers.length,
    pendingChoreCount: blockers.filter((chore) => status(chore, user.id) === 'pending').length,
  }
}

function needsDailyReset(data, now = new Date()) {
  const today = localDate(now, data.settings.timeZone)
  return data.users.some((user) => user.timeDate !== today.key)
}

function resetDayIfNeeded(data, now = new Date()) {
  const today = localDate(now, data.settings.timeZone)
  let changed = false
  for (const user of data.users) {
    if (user.timeDate === today.key) continue
    user.timeDate = today.key
    user.timeRemainingSeconds = Math.max(0, Number(data.settings.dailyTimeMinutes[today.weekday] || 0) * 60)
    const checkout = data.checkouts.find((entry) => entry.userId === user.id)
    const item = checkout && data.items.find((entry) => entry.id === checkout.itemId)
    if (checkout && item?.isTimed) {
      data.checkouts = data.checkouts.filter((entry) => entry.id !== checkout.id)
      log(data, 'checkin', `Auto-returned ${item.name} for ${user.name} at day rollover`, { userId: user.id, itemId: item.id })
    } else if (checkout) {
      checkout.remainingAtCheckout = user.timeRemainingSeconds
    }
    changed = true
  }
  return changed
}

function defaultTimeSeconds(data, now = new Date()) {
  const today = localDate(now, data.settings.timeZone)
  return Math.max(0, Number(data.settings.dailyTimeMinutes[today.weekday] || 0) * 60)
}

function reconcileUser(data, user, now = new Date()) {
  const checkout = data.checkouts.find((entry) => entry.userId === user.id)
  const item = checkout && data.items.find((entry) => entry.id === checkout.itemId)
  if (checkout && item?.isTimed) {
    user.timeRemainingSeconds = Math.max(0, checkout.remainingAtCheckout - Math.floor((now - new Date(checkout.checkedOutAt)) / 1000))
    checkout.remainingAtCheckout = user.timeRemainingSeconds
    checkout.checkedOutAt = now.toISOString()
  }
}

function reconcileItemTimingChange(data, item, nextIsTimed, now = new Date()) {
  const checkout = data.checkouts.find((entry) => entry.itemId === item.id)
  if (!checkout || Boolean(item.isTimed) === Boolean(nextIsTimed)) return
  const user = data.users.find((entry) => entry.id === checkout.userId)
  if (!user) return
  if (item.isTimed && !nextIsTimed) {
    reconcileUser(data, user, now)
  } else if (!item.isTimed && nextIsTimed) {
    checkout.checkedOutAt = now.toISOString()
    checkout.remainingAtCheckout = user.timeRemainingSeconds
  }
}

function chorePeriod(chore, dayKey) {
  if (chore.recurrence === 'daily') return dayKey
  if (chore.recurrence === 'weekly') return weekKey(dayKey)
  return 'once'
}

function isCheckoutRequirement(chore, userId) {
  return !chore.disabled && (!chore.assignedUserIds.length || chore.assignedUserIds.includes(userId))
}

function currentPeriods(data, dayKey) {
  return new Map(data.chores.map((chore) => [chore.id, chorePeriod(chore, dayKey)]))
}

// Build one lookup per snapshot instead of scanning the full history for each assignment.
function currentChoreStatus(data) {
  const periods = currentPeriods(data, localDate(new Date(), data.settings.timeZone).key)
  const byChore = new Map()
  for (const entry of data.choreCompletions) {
    if (entry.status === 'rejected' || periods.get(entry.choreId) !== entry.periodKey) continue
    if (!byChore.has(entry.choreId)) byChore.set(entry.choreId, new Map())
    const byUser = byChore.get(entry.choreId)
    if (!byUser.has(entry.userId)) byUser.set(entry.userId, entry.status)
  }
  return (chore, userId) => byChore.get(chore.id)?.get(userId) ?? null
}

function requiredChoreBlockers(data, userId, status) {
  return data.chores.filter((chore) => isCheckoutRequirement(chore, userId) && status(chore, userId) !== 'approved')
}

function adminCompletions(data) {
  const people = new Map(data.users.map((user) => [user.id, user.name]))
  const chores = new Map(data.chores.map((chore) => [chore.id, chore.title]))
  const pending = data.choreCompletions.filter((entry) => entry.status === 'pending').reverse()
  const recent = data.choreCompletions
    .filter((entry) => entry.status !== 'pending')
    .sort((a, b) => Date.parse(b.reviewedAt) - Date.parse(a.reviewedAt))
    .slice(0, 200)
  return [...pending, ...recent].map((entry) => ({
    ...entry,
    userName: people.get(entry.userId) || 'Deleted user',
    choreTitle: chores.get(entry.choreId) || 'Deleted chore',
  }))
}

function sanitizedSettings(settings) {
  return {
    isSetup: settings.isSetup,
    applicationName: settings.applicationName,
    timeZone: settings.timeZone,
    darkMode: settings.darkMode,
    familySpaceProtected: Boolean(settings.familyPasswordHash),
    kioskMessage: settings.kioskMessage,
    kioskTimeoutSeconds: settings.kioskTimeoutSeconds,
    dailyTimeMinutes: settings.dailyTimeMinutes,
  }
}

function backupIds(input, key, limit = Infinity) {
  const records = input[key]
  if (!Array.isArray(records) || records.length > limit) throw new AppError(400, `Invalid backup collection: ${key}.`)
  const ids = new Set()
  for (const entry of records) {
    if (typeof entry?.id !== 'string' || !entry.id.trim() || ids.has(entry.id)) {
      throw new AppError(400, `The backup contains missing or duplicate IDs in ${key}.`)
    }
    ids.add(entry.id)
  }
  return ids
}

function validateBackup(input) {
  if (input?.meta?.version !== 2 && !isLegacyDatabase(input)) {
    throw new AppError(400, 'Choose a version 2 Routioneer backup or an original ExpressACC database.')
  }
  if (input.meta?.version === 2) {
    if (typeof input.settings?.applicationName !== 'string' || !input.settings.applicationName.trim() || input.settings.applicationName.length > 80) {
      throw new AppError(400, 'The backup has invalid settings.')
    }
    if (input.settings.timeZone !== undefined && !isValidTimeZone(input.settings.timeZone)) {
      throw new AppError(400, 'The backup contains an invalid time zone.')
    }
    if (input.settings.kioskTimeoutSeconds !== undefined) {
      const timeout = Number(input.settings.kioskTimeoutSeconds)
      if (!Number.isInteger(timeout) || timeout < 5 || timeout > 3600) {
        throw new AppError(400, 'The backup contains an invalid kiosk timeout.')
      }
    }
    if (input.settings.dailyTimeMinutes !== undefined) {
      if (!input.settings.dailyTimeMinutes || typeof input.settings.dailyTimeMinutes !== 'object') {
        throw new AppError(400, 'The backup contains invalid daily time limits.')
      }
      for (const day of weekdays) {
        const minutes = input.settings.dailyTimeMinutes[day]
        if (minutes !== undefined && (!Number.isFinite(Number(minutes)) || Number(minutes) < 0 || Number(minutes) > 1440)) {
          throw new AppError(400, 'The backup contains invalid daily time limits.')
        }
      }
    }
    const users = backupIds(input, 'users', MAX_USERS)
    const items = backupIds(input, 'items', MAX_ITEMS)
    const chores = backupIds(input, 'chores', MAX_CHORES)
    backupIds(input, 'checkouts', MAX_USERS)
    backupIds(input, 'choreCompletions')
    backupIds(input, 'activity')

    const named = (value) => typeof value === 'string' && value.trim()
    const validAssignments = (entry) => entry.assignedUserIds === undefined
      || (Array.isArray(entry.assignedUserIds) && entry.assignedUserIds.every((id) => users.has(id)))
    if (input.users.some((user) => !named(user.name) || !Number.isFinite(user.timeRemainingSeconds) || user.timeRemainingSeconds < 0)
      || input.items.some((item) => !named(item.name) || !validAssignments(item))
      || input.chores.some((chore) => !named(chore.title) || !validAssignments(chore) || !VALID_RECURRENCES.has(chore.recurrence)
        || !Number.isInteger(chore.rewardMinutes) || chore.rewardMinutes < 0)) {
      throw new AppError(400, 'The backup contains invalid people, items, chores, or assignments.')
    }
    const validDate = (value) => typeof value === 'string' && Number.isFinite(Date.parse(value))
    if (input.checkouts.some((entry) => !users.has(entry.userId) || !items.has(entry.itemId) || !validDate(entry.checkedOutAt)
      || !Number.isFinite(entry.remainingAtCheckout) || entry.remainingAtCheckout < 0)
      || new Set(input.checkouts.map((entry) => entry.userId)).size !== input.checkouts.length
      || new Set(input.checkouts.map((entry) => entry.itemId)).size !== input.checkouts.length) {
      throw new AppError(400, 'The backup contains invalid or conflicting checkouts.')
    }
    // Historical decisions can outlive the person or chore. Pending submissions must still be actionable.
    const validCompletion = (entry) => {
      if (!validDate(entry.submittedAt) || !named(entry.periodKey)) return false
      if (entry.status === 'pending') return users.has(entry.userId) && chores.has(entry.choreId)
      return ['approved', 'rejected'].includes(entry.status) && validDate(entry.reviewedAt)
    }
    if (!input.choreCompletions.every(validCompletion)) {
      throw new AppError(400, 'The backup contains invalid chore submissions.')
    }
    if (input.activity.some((entry) => !validDate(entry.createdAt) || typeof entry.message !== 'string')) {
      throw new AppError(400, 'The backup contains invalid activity history.')
    }
  } else {
    if (input.users.length > MAX_USERS || input.items.length > MAX_ITEMS
      || input.users.some((user) => typeof user?.userName !== 'string' || !user.userName.trim())
      || input.items.some((item) => typeof item?.itemName !== 'string' || !item.itemName.trim())
      || input.userItemAssociations.some((entry) => entry?.userId == null || entry.itemId == null)
      || (input.adminSettings.timeSettings !== undefined && !Array.isArray(input.adminSettings.timeSettings))) {
      throw new AppError(400, 'The backup contains invalid ExpressACC records.')
    }
  }
}

export function createService(database) {
  const state = () => database.read()

  async function ensureDailyReset() {
    if (needsDailyReset(state())) {
      await database.transaction((data) => {
        resetDayIfNeeded(data)
      })
    }
  }

  async function getPublicState() {
    await ensureDailyReset()
    const data = state()
    const activeUsers = data.users.filter((user) => !user.disabled)
    const status = currentChoreStatus(data)
    const counts = new Map(activeUsers.map((user) => [user.id, { assignedChoreCount: 0, pendingChoreCount: 0 }]))
    const outstandingChores = data.chores.filter((chore) => !chore.disabled).map((chore) => {
      const assignees = []
      for (const user of activeUsers) {
        if (!isCheckoutRequirement(chore, user.id)) continue
        const progress = status(chore, user.id)
        if (progress === 'approved') continue
        const count = counts.get(user.id)
        count.assignedChoreCount++
        if (progress === 'pending') count.pendingChoreCount++
        assignees.push({ id: user.id, name: user.name, pending: progress === 'pending' || undefined })
      }
      return {
        id: chore.id,
        title: chore.title,
        description: chore.description,
        recurrence: chore.recurrence,
        rewardMinutes: chore.rewardMinutes,
        assignedToEveryone: chore.assignedUserIds.length === 0 && assignees.length === activeUsers.length && !assignees.some((a) => a.pending),
        assignedUserIds: chore.assignedUserIds,
        assignees,
      }
    }).filter((chore) => chore.assignees.length > 0)
    return {
      applicationName: data.settings.applicationName,
      kioskMessage: data.settings.kioskMessage,
      users: activeUsers.map((user) => ({
        ...publicUser(user, data),
        ...counts.get(user.id),
      })),
      chores: outstandingChores,
    }
  }

  return {
    get settings() { return state().settings },

    status() {
      const settings = state().settings
      return {
        isSetup: settings.isSetup,
        applicationName: settings.applicationName,
        timeZone: settings.timeZone,
        darkMode: settings.darkMode,
        familySpaceProtected: Boolean(settings.familyPasswordHash),
        kioskTimeoutSeconds: settings.kioskTimeoutSeconds,
      }
    },

    async setup(input) {
      if (state().settings.isSetup) throw new AppError(409, 'Setup has already been completed.')
      const passwordHash = await hashSecret(input.password)
      return database.transaction((data) => {
        data.settings = { ...data.settings, ...input, password: undefined, passwordHash, isSetup: true }
        log(data, 'setup', 'Application setup completed')
        return this.status()
      })
    },

    verifyAdmin(password) {
      return verifySecret(password, state().settings.passwordHash)
    },

    isFamilySpaceProtected() {
      return Boolean(state().settings.familyPasswordHash)
    },

    verifyFamilyPassword(password) {
      return verifySecret(password, state().settings.familyPasswordHash)
    },

    async resetAdminPassword(password) {
      const passwordHash = await hashSecret(password)
      return database.transaction((data) => {
        data.settings.passwordHash = passwordHash
        data.settings.sessionSecret = randomBytes(32).toString('base64url')
        log(data, 'security', 'Admin password reset with a recovery code')
        return { reset: true }
      })
    },

    async getPublicState() {
      return getPublicState()
    },

    async getAdminState() {
      await ensureDailyReset()
      const data = state()
      const status = currentChoreStatus(data)
      return {
        settings: sanitizedSettings(data.settings),
        users: data.users.map((user) => adminUser(user, data, status)),
        items: data.items.map((item) => ({ ...item })),
        chores: data.chores.map((chore) => ({ ...chore })),
        completions: adminCompletions(data),
        activity: data.activity.slice(0, 100),
      }
    },

    async updateSettings(input) {
      let passwordHash
      let familyPasswordHash
      if (input.password) passwordHash = await hashSecret(input.password)
      if (input.familyPassword) familyPasswordHash = await hashSecret(input.familyPassword)
      return database.transaction((data) => {
        if (input.applicationName !== undefined) data.settings.applicationName = input.applicationName
        if (input.timeZone !== undefined) data.settings.timeZone = input.timeZone
        if (input.darkMode !== undefined) data.settings.darkMode = Boolean(input.darkMode)
        if (input.kioskMessage !== undefined) data.settings.kioskMessage = input.kioskMessage.trim()
        if (input.kioskTimeoutSeconds !== undefined) data.settings.kioskTimeoutSeconds = Number(input.kioskTimeoutSeconds)
        if (input.dailyTimeMinutes !== undefined) {
          data.settings.dailyTimeMinutes = Object.fromEntries(weekdays.map((day) => [day, Number(input.dailyTimeMinutes[day] || 0)]))
        }
        if (passwordHash) {
          data.settings.passwordHash = passwordHash
          data.settings.sessionSecret = randomBytes(32).toString('base64url')
        }
        if (input.clearFamilyPassword) {
          data.settings.familyPasswordHash = ''
          data.settings.familySessionSecret = randomBytes(32).toString('base64url')
        } else if (familyPasswordHash) {
          data.settings.familyPasswordHash = familyPasswordHash
          data.settings.familySessionSecret = randomBytes(32).toString('base64url')
        }
        log(data, 'settings', 'Application settings updated')
        return sanitizedSettings(data.settings)
      })
    },

    async createUser(input) {
      const nextPinHash = input.pin ? await hashSecret(input.pin) : ''
      return database.transaction((data) => {
        if (data.users.length >= MAX_USERS) throw new AppError(409, `A maximum of ${MAX_USERS} users is allowed.`)
        const user = {
          id: randomUUID(),
          name: input.name.trim(),
          pinHash: input.clearPin ? '' : nextPinHash,
          disabled: Boolean(input.disabled),
          checkoutEnabled: input.checkoutEnabled ?? true,
          timeRemainingSeconds: 0,
          timeDate: '',
          createdAt: new Date().toISOString(),
        }
        data.users.push(user)
        log(data, 'users', `User created: ${user.name}`, { userId: user.id })
        return adminUser(user, data)
      })
    },

    async updateUser(userId, input) {
      const nextPinHash = input.pin ? await hashSecret(input.pin) : undefined
      return database.transaction((data) => {
        const user = data.users.find((entry) => entry.id === userId)
        if (!user) throw new AppError(404, 'User not found.')
        const hasCheckout = data.checkouts.some((checkout) => checkout.userId === user.id)
        if (input.disabled === true && hasCheckout) {
          throw new AppError(409, `${user.name} must check in before being disabled.`)
        }
        if (input.checkoutEnabled === false && hasCheckout) {
          throw new AppError(409, `${user.name} must check in before checkout access can be turned off.`)
        }
        if (input.name !== undefined) user.name = input.name.trim()
        if (input.clearPin) user.pinHash = ''
        else if (nextPinHash) user.pinHash = nextPinHash
        if (input.disabled !== undefined) user.disabled = Boolean(input.disabled)
        if (input.checkoutEnabled !== undefined) user.checkoutEnabled = Boolean(input.checkoutEnabled)
        log(data, 'users', `User updated: ${user.name}`, { userId: user.id })
        return adminUser(user, data)
      })
    },

    async deleteUser(userId) {
      return database.transaction((data) => {
        const index = data.users.findIndex((entry) => entry.id === userId)
        if (index === -1) throw new AppError(404, 'User not found.')
        const user = data.users[index]
        if (data.checkouts.some((checkout) => checkout.userId === user.id)) {
          throw new AppError(409, `${user.name} must check in before being deleted.`)
        }
        if (data.choreCompletions.some((completion) => completion.userId === user.id && completion.status === 'pending')) {
          throw new AppError(409, `${user.name} has a pending chore submission. Review it before deleting this user.`)
        }
        const assignedItems = data.items.filter((item) => item.assignedUserIds?.includes(user.id)).map((item) => `item “${item.name}”`)
        const assignedChores = data.chores.filter((chore) => chore.assignedUserIds?.includes(user.id)).map((chore) => `chore “${chore.title}”`)
        const assignments = [...assignedItems, ...assignedChores]
        if (assignments.length) {
          throw new AppError(409, `${user.name} is still assigned to ${assignments.join(', ')}. Remove the user from those assignments before deleting.`)
        }
        data.users.splice(index, 1)
        log(data, 'users', `User deleted: ${user.name}`, { userId: user.id })
        return { deleted: true }
      })
    },

    async saveUsers(users) {
      const prepared = await Promise.all(users.map(async (user) => ({ ...user, nextPinHash: user.pin ? await hashSecret(user.pin) : undefined })))
      return database.transaction((data) => {
        const ids = new Set(prepared.map((user) => user.id).filter(Boolean))
        for (const old of data.users.filter((user) => !ids.has(user.id))) {
          if (data.checkouts.some((checkout) => checkout.userId === old.id)) throw new AppError(409, `${old.name} must check in before being deleted.`)
          if (data.choreCompletions.some((completion) => completion.userId === old.id && completion.status === 'pending')) {
            throw new AppError(409, `${old.name} has a pending chore submission. Review it before deleting this user.`)
          }
          const assignedItems = data.items.filter((item) => item.assignedUserIds?.includes(old.id)).map((item) => `item “${item.name}”`)
          const assignedChores = data.chores.filter((chore) => chore.assignedUserIds?.includes(old.id)).map((chore) => `chore “${chore.title}”`)
          const assignments = [...assignedItems, ...assignedChores]
          if (assignments.length) {
            throw new AppError(409, `${old.name} is still assigned to ${assignments.join(', ')}. Remove the user from those assignments before deleting.`)
          }
        }
        for (const input of prepared) {
          const existing = data.users.find((user) => user.id === input.id)
          if (!existing) continue
          const hasCheckout = data.checkouts.some((checkout) => checkout.userId === existing.id)
          if (input.disabled === true && hasCheckout) {
            throw new AppError(409, `${existing.name} must check in before being disabled.`)
          }
          if (input.checkoutEnabled === false && hasCheckout) {
            throw new AppError(409, `${existing.name} must check in before checkout access can be turned off.`)
          }
        }
        data.users = prepared.map((input) => {
          const existing = data.users.find((user) => user.id === input.id)
          return {
            id: input.id || randomUUID(),
            name: input.name.trim(),
            pinHash: input.clearPin ? '' : input.nextPinHash || existing?.pinHash || '',
            disabled: Boolean(input.disabled),
            checkoutEnabled: input.checkoutEnabled ?? existing?.checkoutEnabled ?? true,
            timeRemainingSeconds: existing?.timeRemainingSeconds || 0,
            timeDate: existing?.timeDate || '',
            createdAt: existing?.createdAt || new Date().toISOString(),
          }
        })
        log(data, 'users', 'User list updated', { count: data.users.length })
        return data.users.map((user) => ({ id: user.id, name: user.name, hasPin: Boolean(user.pinHash), disabled: user.disabled, checkoutEnabled: user.checkoutEnabled }))
      })
    },

    async createItem(input) {
      return database.transaction((data) => {
        if (data.items.length >= MAX_ITEMS) throw new AppError(409, `A maximum of ${MAX_ITEMS} items is allowed.`)
        const item = {
          id: randomUUID(),
          name: input.name.trim(),
          description: input.description?.trim() || '',
          isTimed: Boolean(input.isTimed),
          disabled: Boolean(input.disabled),
          assignedUserIds: input.assignedUserIds ?? [],
          createdAt: new Date().toISOString(),
        }
        data.items.push(item)
        log(data, 'items', `Item created: ${item.name}`, { itemId: item.id })
        return { ...item }
      })
    },

    async updateItem(itemId, input) {
      return database.transaction((data) => {
        resetDayIfNeeded(data)
        const item = data.items.find((entry) => entry.id === itemId)
        if (!item) throw new AppError(404, 'Item not found.')
        const isCheckedOut = data.checkouts.some((checkout) => checkout.itemId === item.id)
        if (input.disabled === true && isCheckedOut) {
          throw new AppError(409, `${item.name} must be checked in before being disabled.`)
        }
        if (input.isTimed !== undefined) {
          reconcileItemTimingChange(data, item, Boolean(input.isTimed))
          item.isTimed = Boolean(input.isTimed)
        }
        if (input.name !== undefined) item.name = input.name.trim()
        if (input.description !== undefined) item.description = input.description.trim()
        if (input.disabled !== undefined) item.disabled = Boolean(input.disabled)
        if (input.assignedUserIds !== undefined) item.assignedUserIds = input.assignedUserIds
        log(data, 'items', `Item updated: ${item.name}`, { itemId: item.id })
        return { ...item }
      })
    },

    async deleteItem(itemId) {
      return database.transaction((data) => {
        const index = data.items.findIndex((entry) => entry.id === itemId)
        if (index === -1) throw new AppError(404, 'Item not found.')
        const item = data.items[index]
        if (data.checkouts.some((checkout) => checkout.itemId === item.id)) {
          throw new AppError(409, `${item.name} must be checked in before being deleted.`)
        }
        data.items.splice(index, 1)
        log(data, 'items', `Item deleted: ${item.name}`, { itemId: item.id })
        return { deleted: true }
      })
    },

    async saveItems(items) {
      return database.transaction((data) => {
        resetDayIfNeeded(data)
        const ids = new Set(items.map((item) => item.id).filter(Boolean))
        for (const old of data.items.filter((item) => !ids.has(item.id))) {
          if (data.checkouts.some((checkout) => checkout.itemId === old.id)) throw new AppError(409, `${old.name} must be checked in before being deleted.`)
        }
        for (const input of items) {
          const existing = data.items.find((item) => item.id === input.id)
          if (!existing) continue
          if (input.disabled === true && data.checkouts.some((checkout) => checkout.itemId === existing.id)) {
            throw new AppError(409, `${existing.name} must be checked in before being disabled.`)
          }
          reconcileItemTimingChange(data, existing, Boolean(input.isTimed))
        }
        data.items = items.map((input) => {
          const existing = data.items.find((item) => item.id === input.id)
          return {
            id: input.id || randomUUID(),
            name: input.name.trim(),
            description: input.description?.trim() || '',
            isTimed: Boolean(input.isTimed),
            disabled: Boolean(input.disabled),
            assignedUserIds: input.assignedUserIds ?? existing?.assignedUserIds ?? [],
            createdAt: existing?.createdAt || new Date().toISOString(),
          }
        })
        log(data, 'items', 'Item list updated', { count: data.items.length })
        return data.items
      })
    },

    async createChore(input) {
      return database.transaction((data) => {
        if (data.chores.length >= MAX_CHORES) throw new AppError(409, `A maximum of ${MAX_CHORES} chores is allowed.`)
        const chore = {
          id: randomUUID(),
          title: input.title.trim(),
          description: input.description?.trim() || '',
          rewardMinutes: Number(input.rewardMinutes || 0),
          recurrence: input.recurrence,
          assignedUserIds: input.assignedUserIds ?? [],
          disabled: Boolean(input.disabled),
          createdAt: new Date().toISOString(),
        }
        data.chores.push(chore)
        log(data, 'chores', `Chore created: ${chore.title}`, { choreId: chore.id })
        return { ...chore }
      })
    },

    async updateChore(choreId, input) {
      return database.transaction((data) => {
        const chore = data.chores.find((entry) => entry.id === choreId)
        if (!chore) throw new AppError(404, 'Chore not found.')
        if (input.title !== undefined) chore.title = input.title.trim()
        if (input.description !== undefined) chore.description = input.description.trim()
        if (input.rewardMinutes !== undefined) chore.rewardMinutes = Number(input.rewardMinutes)
        if (input.recurrence !== undefined) chore.recurrence = input.recurrence
        if (input.assignedUserIds !== undefined) chore.assignedUserIds = input.assignedUserIds
        if (input.disabled !== undefined) chore.disabled = Boolean(input.disabled)
        log(data, 'chores', `Chore updated: ${chore.title}`, { choreId: chore.id })
        return { ...chore }
      })
    },

    async deleteChore(choreId) {
      return database.transaction((data) => {
        const index = data.chores.findIndex((entry) => entry.id === choreId)
        if (index === -1) throw new AppError(404, 'Chore not found.')
        const chore = data.chores[index]
        if (data.choreCompletions.some((completion) => completion.choreId === chore.id && completion.status === 'pending')) {
          throw new AppError(409, `${chore.title} has a pending submission. Review it before deleting this chore.`)
        }
        data.chores.splice(index, 1)
        log(data, 'chores', `Chore deleted: ${chore.title}`, { choreId: chore.id })
        return { deleted: true }
      })
    },

    async saveChores(chores) {
      return database.transaction((data) => {
        const ids = new Set(chores.map((chore) => chore.id).filter(Boolean))
        for (const old of data.chores.filter((chore) => !ids.has(chore.id))) {
          if (data.choreCompletions.some((completion) => completion.choreId === old.id && completion.status === 'pending')) {
            throw new AppError(409, `${old.title} has a pending submission. Review it before deleting this chore.`)
          }
        }
        data.chores = chores.map((input) => {
          const existing = data.chores.find((chore) => chore.id === input.id)
          return {
            id: input.id || randomUUID(),
            title: input.title.trim(),
            description: input.description?.trim() || '',
            rewardMinutes: Number(input.rewardMinutes || 0),
            recurrence: input.recurrence,
            assignedUserIds: input.assignedUserIds || [],
            disabled: Boolean(input.disabled),
            createdAt: existing?.createdAt || new Date().toISOString(),
          }
        })
        log(data, 'chores', 'Chore list updated', { count: data.chores.length })
        return data.chores
      })
    },

    async adjustTime(userId, deltaSeconds) {
      return database.transaction((data) => {
        resetDayIfNeeded(data)
        const user = data.users.find((entry) => entry.id === userId)
        if (!user) throw new AppError(404, 'User not found.')
        reconcileUser(data, user)
        user.timeRemainingSeconds = Math.max(0, user.timeRemainingSeconds + deltaSeconds)
        const checkout = data.checkouts.find((entry) => entry.userId === user.id)
        if (checkout) checkout.remainingAtCheckout = user.timeRemainingSeconds
        log(data, 'time', `${deltaSeconds >= 0 ? 'Added time to' : 'Removed time from'} ${user.name}`, {
          userId, deltaSeconds, timeRemainingSeconds: user.timeRemainingSeconds,
        })
        return publicUser(user, data)
      })
    },

    async setTime(userId, timeRemainingSeconds) {
      return database.transaction((data) => {
        resetDayIfNeeded(data)
        const user = data.users.find((entry) => entry.id === userId)
        if (!user) throw new AppError(404, 'User not found.')
        reconcileUser(data, user)
        user.timeRemainingSeconds = timeRemainingSeconds
        const checkout = data.checkouts.find((entry) => entry.userId === user.id)
        if (checkout) checkout.remainingAtCheckout = user.timeRemainingSeconds
        log(data, 'time', `Set ${user.name}’s time`, { timeRemainingSeconds })
        return publicUser(user, data)
      })
    },

    async resetTime(userId) {
      return database.transaction((data) => {
        resetDayIfNeeded(data)
        const user = data.users.find((entry) => entry.id === userId)
        if (!user) throw new AppError(404, 'User not found.')
        reconcileUser(data, user)
        user.timeRemainingSeconds = defaultTimeSeconds(data)
        const checkout = data.checkouts.find((entry) => entry.userId === user.id)
        if (checkout) checkout.remainingAtCheckout = user.timeRemainingSeconds
        log(data, 'time', `Reset ${user.name}’s time to the daily default`, { timeRemainingSeconds: user.timeRemainingSeconds })
        return publicUser(user, data)
      })
    },

    async unlockUser(userId, pin) {
      const user = state().users.find((entry) => entry.id === userId && !entry.disabled)
      if (!user) throw new AppError(404, 'User not found.')
      if (user.pinHash && !(await verifySecret(pin, user.pinHash))) throw new AppError(401, 'That PIN is not correct.')
      return user
    },

    async getUserState(userId) {
      await ensureDailyReset()
      const data = state()
      const user = data.users.find((entry) => entry.id === userId && !entry.disabled)
      if (!user) throw new AppError(404, 'User not found.')
      const status = currentChoreStatus(data)
      const occupiedItemIds = new Set(data.checkouts.map((checkout) => checkout.itemId))
      const chores = data.chores.filter((chore) => isCheckoutRequirement(chore, userId)).map((chore) => ({
        ...chore, requiredForCheckout: true, completionStatus: status(chore, userId),
      }))
      return {
        user: publicUser(user, data),
        availableItems: user.checkoutEnabled === false ? [] : data.items
          .filter((item) => !item.disabled && !occupiedItemIds.has(item.id) && (!item.assignedUserIds.length || item.assignedUserIds.includes(userId)))
          .map((item) => ({ ...item })),
        chores,
        checkoutBlocked: chores.some((chore) => chore.completionStatus !== 'approved'),
      }
    },

    async checkout(userId, itemId) {
      return database.transaction((data) => {
        resetDayIfNeeded(data)
        const user = data.users.find((entry) => entry.id === userId && !entry.disabled)
        const item = data.items.find((entry) => entry.id === itemId && !entry.disabled)
        if (!user || !item) throw new AppError(404, 'User or item not found.')
        if (user.checkoutEnabled === false) throw new AppError(403, 'Checkout access is not enabled for this user.')
        if (item.assignedUserIds.length && !item.assignedUserIds.includes(userId)) throw new AppError(403, 'This item is not assigned to this user.')
        if (data.checkouts.some((entry) => entry.userId === userId)) throw new AppError(409, 'This user already has an item checked out.')
        if (data.checkouts.some((entry) => entry.itemId === itemId)) throw new AppError(409, 'That item is already checked out.')
        const blockers = requiredChoreBlockers(data, userId, currentChoreStatus(data))
        if (blockers.length) {
          const titles = blockers.map((chore) => `“${chore.title}”`).join(', ')
          throw new AppError(409, `Required ${blockers.length === 1 ? 'chore' : 'chores'} must be approved before checkout: ${titles}.`)
        }
        if (item.isTimed && user.timeRemainingSeconds <= 0) throw new AppError(409, 'No timed-device allowance remains today.')
        const checkout = { id: randomUUID(), userId, itemId, checkedOutAt: new Date().toISOString(), remainingAtCheckout: user.timeRemainingSeconds }
        data.checkouts.push(checkout)
        log(data, 'checkout', `${user.name} checked out ${item.name}`, { userId, itemId })
        return publicUser(user, data)
      })
    },

    async checkin(userId, { byAdmin = false } = {}) {
      return database.transaction((data) => {
        resetDayIfNeeded(data)
        const user = data.users.find((entry) => entry.id === userId)
        const checkout = data.checkouts.find((entry) => entry.userId === userId)
        if (!user || !checkout) throw new AppError(404, 'No checked-out item was found.')
        const item = data.items.find((entry) => entry.id === checkout.itemId)
        reconcileUser(data, user)
        data.checkouts = data.checkouts.filter((entry) => entry.id !== checkout.id)
        const itemName = item?.name || 'an item'
        const message = byAdmin
          ? `Returned ${itemName} for ${user.name} (admin)`
          : `${user.name} checked in ${itemName}`
        log(data, 'checkin', message, { userId, itemId: item?.id, byAdmin })
        return publicUser(user, data)
      })
    },

    async completeChore(userId, choreId) {
      return database.transaction((data) => {
        const user = data.users.find((entry) => entry.id === userId)
        const chore = data.chores.find((entry) => entry.id === choreId && !entry.disabled)
        if (!user || !chore || (chore.assignedUserIds.length && !chore.assignedUserIds.includes(userId))) throw new AppError(404, 'Chore not found.')
        const today = localDate(new Date(), data.settings.timeZone)
        const periodKey = chorePeriod(chore, today.key)
        if (data.choreCompletions.some((entry) => entry.userId === userId && entry.choreId === choreId && entry.periodKey === periodKey && entry.status !== 'rejected')) {
          throw new AppError(409, 'This chore has already been submitted for this period.')
        }
        const completion = { id: randomUUID(), userId, choreId, periodKey, status: 'pending', submittedAt: new Date().toISOString(), reviewedAt: null }
        data.choreCompletions.unshift(completion)
        pruneChoreCompletions(data)
        log(data, 'chore', `${user.name} submitted “${chore.title}” for approval`, { completionId: completion.id })
        return completion
      })
    },

    async undoChoreSubmission(userId, choreId) {
      return database.transaction((data) => {
        const user = data.users.find((entry) => entry.id === userId)
        const chore = data.chores.find((entry) => entry.id === choreId)
        if (!user || !chore) throw new AppError(404, 'Chore submission not found.')
        const today = localDate(new Date(), data.settings.timeZone)
        const periodKey = chorePeriod(chore, today.key)
        const completion = data.choreCompletions.find((entry) => (
          entry.userId === userId
          && entry.choreId === choreId
          && entry.periodKey === periodKey
          && entry.status === 'pending'
        ))
        if (!completion) {
          const approved = data.choreCompletions.some((entry) => (
            entry.userId === userId
            && entry.choreId === choreId
            && entry.periodKey === periodKey
            && entry.status === 'approved'
          ))
          if (approved) throw new AppError(409, 'Approved chore submissions cannot be undone.')
          throw new AppError(404, 'Pending chore submission not found.')
        }
        data.choreCompletions = data.choreCompletions.filter((entry) => entry.id !== completion.id)
        log(data, 'chore', `${user.name} withdrew “${chore.title}” from approval`, { completionId: completion.id })
        return { undone: true }
      })
    },

    async reviewCompletion(completionId, status) {
      return database.transaction((data) => {
        resetDayIfNeeded(data)
        const completion = data.choreCompletions.find((entry) => entry.id === completionId)
        if (!completion || completion.status !== 'pending') throw new AppError(404, 'Pending completion not found.')
        const user = data.users.find((entry) => entry.id === completion.userId)
        const chore = data.chores.find((entry) => entry.id === completion.choreId)
        completion.status = status
        completion.reviewedAt = new Date().toISOString()
        if (status === 'approved' && user && chore) {
          reconcileUser(data, user)
          completion.rewardGrantedSeconds = chore.rewardMinutes * 60
          completion.rewardGrantedTimeDate = user.timeDate
          user.timeRemainingSeconds += completion.rewardGrantedSeconds
          const checkout = data.checkouts.find((entry) => entry.userId === user.id)
          if (checkout) checkout.remainingAtCheckout = user.timeRemainingSeconds
        }
        pruneChoreCompletions(data)
        log(data, 'chore', `${chore?.title || 'Chore'} ${status} for ${user?.name || 'user'}`, { completionId })
        return completion
      })
    },

    async resetCompletion(completionId) {
      return database.transaction((data) => {
        resetDayIfNeeded(data)
        const completion = data.choreCompletions.find((entry) => entry.id === completionId)
        if (!completion || completion.status !== 'approved') throw new AppError(404, 'Approved completion not found.')
        const user = data.users.find((entry) => entry.id === completion.userId)
        const chore = data.chores.find((entry) => entry.id === completion.choreId)
        let reversedSeconds = 0
        if (user) {
          const reviewedDate = completion.reviewedAt
            ? localDate(new Date(completion.reviewedAt), data.settings.timeZone).key
            : null
          const rewardDate = completion.rewardGrantedTimeDate || reviewedDate
          const rewardSeconds = Number(completion.rewardGrantedSeconds ?? Number(chore?.rewardMinutes || 0) * 60)
          if (rewardDate === user.timeDate && rewardSeconds > 0) {
            reconcileUser(data, user)
            reversedSeconds = Math.min(user.timeRemainingSeconds, rewardSeconds)
            user.timeRemainingSeconds -= reversedSeconds
            const checkout = data.checkouts.find((entry) => entry.userId === user.id)
            if (checkout) checkout.remainingAtCheckout = user.timeRemainingSeconds
          }
        }
        data.choreCompletions = data.choreCompletions.filter((entry) => entry.id !== completionId)
        log(data, 'chore', `Reset “${chore?.title || 'Chore'}” for ${user?.name || 'user'}`, { completionId, reversedSeconds })
        return { reset: true, reversedSeconds }
      })
    },

    exportData() {
      const exported = structuredClone(state())
      delete exported.settings.passwordHash
      delete exported.settings.sessionSecret
      delete exported.settings.familyPasswordHash
      delete exported.settings.familySessionSecret
      return exported
    },

    async importData(input) {
      validateBackup(input)
      await database.replace(input, (replacement, current) => {
        for (const key of ['isSetup', 'passwordHash', 'sessionSecret', 'familyPasswordHash', 'familySessionSecret']) {
          replacement.settings[key] = current.settings[key]
        }
        log(replacement, 'import', 'Database restored from backup')
      })
      return this.getAdminState()
    },

    hasActiveTimedCheckout() {
      const data = state()
      return data.checkouts.some((checkout) => data.items.find((item) => item.id === checkout.itemId)?.isTimed)
    },

    getTimerUpdates() {
      const data = state()
      const now = new Date()
      return data.users.filter((user) => !user.disabled)
        .map((user) => publicUser(user, data, now))
        .filter((user) => user.checkout?.item.isTimed)
        .map((user) => ({ checkoutId: user.checkout.id, timeRemainingSeconds: user.timeRemainingSeconds }))
    },

    needsDailyReset() {
      return needsDailyReset(state())
    },

    createEmptyDatabase: emptyDatabase,
  }
}

export { localDate, pruneChoreCompletions, publicUser, resetDayIfNeeded }
