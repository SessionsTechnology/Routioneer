<template>
  <section v-if="ready" class="admin-page">
    <AdminNav active="overview" />

    <header class="page-head">
      <div>
        <h1>Household overview</h1>
        <p>Live timers, checkouts, and chores · {{ timeZoneLabel }}</p>
      </div>
      <div class="head-actions">
        <button id="admin-view-assignments" type="button" class="btn btn-secondary btn-sm" @click="assignmentDialog = true">
          Chore assignments
        </button>
        <router-link to="/checkout" class="btn btn-secondary btn-sm">Family board →</router-link>
      </div>
    </header>

    <div v-if="notice" class="alert alert-success" role="status">
      <span>{{ notice }}</span>
      <button type="button" class="btn btn-ghost btn-sm" @click="notice = ''">Dismiss</button>
    </div>
    <div v-if="error" class="alert alert-error" role="alert">
      <span>{{ error }}</span>
      <button type="button" class="btn btn-ghost btn-sm" @click="error = ''">Dismiss</button>
    </div>

    <div v-if="!familySpaceProtected" class="alert alert-warn">
      <span>
        <strong>Family board has no password.</strong> Fine on a private home network; add one in Schedule &amp; General before exposing to the public internet.
      </span>
      <router-link :to="{ path: '/settings', query: { tab: 'general' } }" class="btn btn-secondary btn-sm">
        Set password
      </router-link>
    </div>

    <!-- Compact single-row summary -->
    <div class="summary-strip card">
      <div class="summary-cell">
        <span class="summary-label">People</span>
        <strong class="summary-num">{{ activeUsers.length }}</strong>
      </div>
      <div class="summary-cell">
        <span class="summary-label">Items out</span>
        <strong class="summary-num">{{ users.filter((u) => u.checkout).length }}</strong>
      </div>
      <div class="summary-cell">
        <span class="summary-label">Chores waiting</span>
        <strong class="summary-num" :class="{ 'text-amber': pending.length > 0 }">{{ pending.length }}</strong>
      </div>
      <div class="summary-cell">
        <span class="summary-label">Items available</span>
        <strong class="summary-num">{{ availableItemCount }}</strong>
      </div>
    </div>

    <!-- Pending chore approvals up front when waiting -->
    <section v-if="pending.length" class="card card-pad stack-block">
      <div class="block-head">
        <h2 class="section-title">Chores waiting for approval</h2>
        <span class="tag tag-amber">{{ pending.length }} waiting</span>
      </div>

      <div class="row-list">
          <div v-for="completion in pending.slice(0, pendingLimit)" :key="completion.id" class="approval-row">
          <div>
            <div class="row-title">{{ completion.choreTitle }}</div>
              <div class="row-sub">{{ completion.userName }} · {{ formatDate(completion.submittedAt, timeZone) }}</div>
          </div>
            <div class="row-actions" role="group" :aria-label="`${completion.choreTitle} for ${completion.userName}`">
              <button type="button" class="btn btn-danger-soft btn-sm" :disabled="reviewing.has(completion.id)" @click="review(completion, 'rejected')">Reject</button>
              <button type="button" class="btn btn-primary btn-sm" :disabled="reviewing.has(completion.id)" @click="review(completion, 'approved')">
                Approve<template v-if="rewards.get(completion.choreId)"> · +{{ rewards.get(completion.choreId) }} min</template>
              </button>
          </div>
        </div>
          <button v-if="pending.length > pendingLimit" type="button" class="btn btn-secondary btn-sm" @click="pendingLimit += 8">
            Show more submissions ({{ pending.length - pendingLimit }} left)
          </button>
      </div>
    </section>

    <!-- Everyone today -->
    <section class="stack-block">
      <div class="block-head">
        <h2 class="section-title">Today’s people</h2>
        <router-link :to="{ path: '/settings', query: { tab: 'users' } }" class="btn btn-ghost btn-sm">
          Edit people
        </router-link>
      </div>

      <div v-if="activeUsers.length" class="roster-grid">
        <div v-for="user in activeUsers" :key="user.id" class="card roster-card">
          <div class="roster-card__top">
            <div>
              <div class="roster-card__name">{{ user.name }}</div>
              <div class="roster-card__sub">
                {{ user.checkout ? `Using ${user.checkout.item.name}` : user.checkoutEnabled ? 'No item checked out' : 'Chores only' }}
              </div>
            </div>
            <span v-if="user.checkout" class="tag tag-amber">Item out</span>
          </div>

          <div class="roster-card__metrics">
            <div v-if="user.checkoutEnabled">
              <div class="roster-timer mono" :class="{ 'text-danger': user.timeRemainingSeconds === 0 }">
                {{ formatDuration(user.timeRemainingSeconds) }}
              </div>
              <span class="subtle metric-cap">left today</span>
            </div>
            <div v-if="user.assignedChoreCount || !user.checkoutEnabled">
              <div class="roster-timer">{{ choresToDo(user) }}</div>
              <span class="subtle metric-cap">to do</span>
            </div>
            <div v-if="user.pendingChoreCount">
              <div class="roster-timer text-amber">{{ user.pendingChoreCount }}</div>
              <span class="subtle metric-cap">pending</span>
            </div>
          </div>

          <div v-if="user.checkoutEnabled || user.checkout" class="roster-card__actions">
            <template v-if="user.checkoutEnabled">
              <button type="button" class="btn btn-secondary btn-sm" @click="adjust(user, -900)">−15m</button>
              <button type="button" class="btn btn-secondary btn-sm" @click="adjust(user, 900)">+15m</button>
              <button type="button" class="btn btn-secondary btn-sm" @click="openTimeDialog(user)">Set</button>
              <button type="button" class="btn btn-ghost btn-sm" @click="resetTime(user)">Default</button>
            </template>
            <button
              v-if="user.checkout"
              type="button"
              class="btn btn-danger-soft btn-sm"
              :disabled="returningUserId === user.id"
              @click="forceCheckin(user)"
            >
              {{ returningUserId === user.id ? 'Returning…' : 'Return item' }}
            </button>
          </div>
        </div>
      </div>

      <div v-else class="empty-box">
        No people added yet. Go to <router-link :to="{ path: '/settings', query: { tab: 'users' } }" class="inline-link">People</router-link> to add your household.
      </div>
    </section>

    <!-- Recently approved + Recent activity -->
    <div class="bottom-grid">
      <section class="card card-pad stack-block">
        <div class="block-head">
          <h2 class="section-title">Recently approved chores</h2>
        </div>

        <div v-if="approved.length" class="row-list">
          <div v-for="completion in approved" :key="completion.id" class="approval-row">
            <div>
              <div class="row-title">{{ completion.choreTitle }}</div>
              <div class="row-sub">
                {{ completion.userName }} · {{ formatDate(completion.reviewedAt, timeZone) }}
                <template v-if="completion.rewardGrantedSeconds"> · +{{ completion.rewardGrantedSeconds / 60 }} min</template>
              </div>
            </div>
            <button type="button" class="btn btn-secondary btn-sm" @click="openResetDialog(completion)">Reset</button>
          </div>
        </div>
        <div v-else class="empty-box">No recently approved chores.</div>
      </section>

      <section class="card card-pad stack-block">
        <div class="block-head">
          <h2 class="section-title">Recent activity</h2>
        </div>

        <div v-if="activity.length" class="activity-list">
          <input
            v-if="activity.length > 8 || activityQuery"
            v-model="activityQuery"
            type="search"
            class="input input--sm"
            :placeholder="`Search last ${activity.length} events`"
            aria-label="Search recent activity"
          />
          <div v-for="entry in filteredActivity.slice(0, activityLimit)" :key="entry.id" class="activity-row">
            <div class="activity-msg">{{ entry.message }}</div>
            <div class="activity-time subtle">
              {{ formatDate(entry.createdAt, timeZone) }}
              <template v-if="entry.type === 'time' && entry.details?.timeRemainingSeconds != null">
                · {{ formatDuration(entry.details.timeRemainingSeconds) }} left
              </template>
            </div>
          </div>
          <p v-if="!filteredActivity.length" role="status">No matching activity.</p>
          <button v-if="filteredActivity.length > activityLimit" type="button" class="btn btn-secondary btn-sm" @click="activityLimit += 8">
            Show more activity ({{ filteredActivity.length - activityLimit }} left)
          </button>
        </div>
        <div v-else class="empty-box">Activity will appear here as people check items in and out.</div>
      </section>
    </div>

    <!-- Sortable Chore Assignments Modal -->
    <div v-if="assignmentDialog" class="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="assignment-modal-title" @click.self="assignmentDialog = false">
      <div class="modal-panel modal-panel--wide">
        <div class="modal-head">
          <div>
            <h2 id="assignment-modal-title">Chore assignments</h2>
            <p class="muted">Active chores and who is responsible for them.</p>
          </div>
          <button type="button" class="btn btn-ghost btn-sm" @click="assignmentDialog = false">Close</button>
        </div>

        <div class="sort-bar">
          <select v-model="assignmentSortBy" class="select select--sm" aria-label="Sort assignments by">
            <option v-for="opt in assignmentSortOptions" :key="opt.value" :value="opt.value">Sort by: {{ opt.title }}</option>
          </select>
          <button type="button" class="btn btn-secondary btn-sm" @click="toggleAssignmentSortOrder">
            {{ assignmentSortOrder === 'asc' ? 'A → Z' : 'Z → A' }}
          </button>
        </div>

        <div v-if="choreAssignments.length" class="row-list">
          <div v-for="chore in choreAssignments" :key="chore.id" class="approval-row">
            <div>
              <div class="row-title">{{ chore.title }}</div>
              <div class="row-sub">{{ chore.description || recurrenceLabel(chore.recurrence) }}</div>
            </div>
            <div class="chip-wrap">
              <span v-if="!chore.assignedUserIds.length" class="tag tag-neutral">Everyone</span>
              <span v-for="assignee in chore.assignees" v-else :key="assignee.id" class="tag tag-neutral">
                {{ assignee.name }}<template v-if="assignee.disabled"> (inactive)</template>
              </span>
              <span v-if="chore.assignedUserIds.length && !chore.assignees.length" class="subtle">No users</span>
            </div>
          </div>
        </div>
        <div v-else class="empty-box">No active chores configured yet.</div>

        <div class="modal-foot">
          <router-link :to="{ path: '/settings', query: { tab: 'chores' } }" class="btn btn-secondary btn-sm" @click="assignmentDialog = false">
            Manage chores
          </router-link>
          <button type="button" class="btn btn-primary btn-sm" @click="assignmentDialog = false">Done</button>
        </div>
      </div>
    </div>

    <!-- Set Time Modal -->
    <div v-if="timeDialog" class="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="time-modal-title" @click.self="timeDialog = false">
      <div class="modal-panel">
        <h2 id="time-modal-title" class="modal-title">Set {{ selectedUser?.name }}’s time</h2>
        <p class="muted modal-sub">Replaces remaining time for today only. The daily default applies again tomorrow.</p>

        <div v-if="dialogError" class="alert alert-error" role="alert">{{ dialogError }}</div>

        <div class="time-fields">
          <div class="field">
            <label class="field-label" for="set-time-hours">Hours</label>
            <input id="set-time-hours" v-model.number="timeHours" type="number" min="0" max="24" class="input" />
          </div>
          <div class="field">
            <label class="field-label" for="set-time-minutes">Minutes</label>
            <input id="set-time-minutes" v-model.number="timeMinutes" type="number" min="0" max="59" class="input" />
          </div>
        </div>

        <div class="modal-foot">
          <button type="button" class="btn btn-ghost" @click="timeDialog = false">Cancel</button>
          <button type="button" class="btn btn-primary" :disabled="saving" @click="setTime">
            {{ saving ? 'Saving…' : 'Set time' }}
          </button>
        </div>
      </div>
    </div>

    <!-- Reset Approved Chore Modal -->
    <div v-if="resetDialog" class="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="reset-modal-title" @click.self="resetDialog = false">
      <div class="modal-panel">
        <h2 id="reset-modal-title" class="modal-title">Reset this chore?</h2>
        <p class="modal-sub">
          <strong>{{ resetTarget?.choreTitle }}</strong> for {{ resetTarget?.userName }} will be open to submit again.
          Any reward minutes from this approval still in today’s allowance will be removed.
        </p>

        <div class="modal-foot">
          <button type="button" class="btn btn-ghost" @click="resetDialog = false">Cancel</button>
          <button type="button" class="btn btn-danger" :disabled="saving" @click="resetCompletion">
            {{ saving ? 'Resetting…' : 'Reset chore' }}
          </button>
        </div>
      </div>
    </div>
  </section>
</template>

<script setup>
import { computed, inject, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import AdminNav from '../components/AdminNav.vue'
import { api } from '../lib/api.js'
import { choresToDo, formatDate, formatDuration } from '../lib/format.js'
import { useTimerTicks } from '../lib/timers.js'

const router = useRouter()
const socket = inject('socket')

const ready = ref(false)
const saving = ref(false)
const returningUserId = ref('')
const error = ref('')
const notice = ref('')
const familySpaceProtected = ref(false)
const users = ref([])
useTimerTicks(socket, () => users.value)
const items = ref([])
const chores = ref([])
const completions = ref([])
const activity = ref([])
const timeZone = ref('UTC')
const timeZoneLabel = computed(() => new Intl.DateTimeFormat(undefined, {
  timeZone: timeZone.value, timeZoneName: 'longGeneric',
}).formatToParts().find((part) => part.type === 'timeZoneName')?.value || timeZone.value)
const pendingLimit = ref(8)
const reviewing = ref(new Set())
const rewards = computed(() => new Map(chores.value.map((chore) => [chore.id, chore.rewardMinutes])))
const activityLimit = ref(8)
const activityQuery = ref('')
const filteredActivity = computed(() => {
  const query = activityQuery.value.trim().toLocaleLowerCase()
  return activity.value.filter((entry) => entry.message.toLocaleLowerCase().includes(query))
})
watch(activityQuery, () => { activityLimit.value = 8 })

const assignmentDialog = ref(false)
const assignmentSortOptions = [
  { title: 'Chore name', value: 'title' },
  { title: 'Assigned person', value: 'assignee' },
  { title: 'Recurrence', value: 'recurrence' }
]
const assignmentSortKeys = new Set(assignmentSortOptions.map((option) => option.value))

function savedAssignmentPreference(key, fallback) {
  try { return window.localStorage.getItem(key) || fallback } catch { return fallback }
}

const savedAssignmentSortBy = savedAssignmentPreference('routioneer:assignment-sort-by', 'title')
const savedAssignmentSortOrder = savedAssignmentPreference('routioneer:assignment-sort-order', 'asc')
const assignmentSortBy = ref(assignmentSortKeys.has(savedAssignmentSortBy) ? savedAssignmentSortBy : 'title')
const assignmentSortOrder = ref(['asc', 'desc'].includes(savedAssignmentSortOrder) ? savedAssignmentSortOrder : 'asc')

const timeDialog = ref(false)
const selectedUser = ref(null)
const timeHours = ref(0)
const timeMinutes = ref(0)
const dialogError = ref('')
const resetDialog = ref(false)
const resetTarget = ref(null)

const assignmentCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
const activeUsers = computed(() => users.value.filter((user) => !user.disabled))
const activeChores = computed(() => chores.value.filter((chore) => !chore.disabled))
const recurrenceLabel = (recurrence) => ({ once: 'One-time chore', daily: 'Daily chore', weekly: 'Weekly chore' }[recurrence] || 'Chore')

function assignmentSortValue(chore) {
  if (assignmentSortBy.value === 'assignee') {
    if (!chore.assignedUserIds.length) return 'Everyone'
    return chore.assignees.map((assignee) => assignee.name).join(', ') || 'No users'
  }
  if (assignmentSortBy.value === 'recurrence') return recurrenceLabel(chore.recurrence)
  return chore.title
}

const choreAssignments = computed(() => {
  const direction = assignmentSortOrder.value === 'asc' ? 1 : -1
  return activeChores.value
    .map((chore) => ({
      ...chore,
      assignees: users.value
        .filter((user) => chore.assignedUserIds.includes(user.id))
        .sort((left, right) => assignmentCollator.compare(left.name, right.name))
    }))
    .sort((left, right) => direction * (assignmentCollator.compare(assignmentSortValue(left), assignmentSortValue(right)) || assignmentCollator.compare(left.title, right.title)))
})

const pending = computed(() => completions.value.filter((completion) => completion.status === 'pending'))
const approved = computed(() => completions.value.filter((completion) => completion.status === 'approved').slice(0, 5))
const checkedOutItemIds = computed(() => new Set(users.value.map((user) => user.checkout?.item?.id).filter(Boolean)))
const availableItemCount = computed(() => items.value.filter((item) => !item.disabled && !checkedOutItemIds.value.has(item.id)).length)

function toggleAssignmentSortOrder() {
  assignmentSortOrder.value = assignmentSortOrder.value === 'asc' ? 'desc' : 'asc'
}

watch([assignmentSortBy, assignmentSortOrder], ([sortBy, sortOrder]) => {
  try {
    window.localStorage.setItem('routioneer:assignment-sort-by', sortBy)
    window.localStorage.setItem('routioneer:assignment-sort-order', sortOrder)
  } catch {}
})

async function load() {
  try {
    const state = await api('/admin/state')
    timeZone.value = state.settings.timeZone
    familySpaceProtected.value = Boolean(state.settings.familySpaceProtected)
    users.value = state.users
    items.value = state.items
    chores.value = state.chores
    completions.value = state.completions
    activity.value = state.activity
  } catch (exception) {
    if (exception.status === 401) return router.replace('/admin/login')
    error.value = exception.message
  } finally {
    ready.value = true
  }
}

async function adjust(user, deltaSeconds) {
  try {
    await api(`/admin/users/${user.id}/time`, { method: 'POST', body: { deltaSeconds } })
    await load()
  } catch (exception) {
    error.value = exception.message
  }
}

async function forceCheckin(user) {
  if (!user.checkout || returningUserId.value) return
  returningUserId.value = user.id
  error.value = ''
  try {
    const itemName = user.checkout.item.name
    await api(`/admin/users/${user.id}/checkin`, { method: 'POST' })
    notice.value = `Returned ${itemName} for ${user.name}.`
    await load()
  } catch (exception) {
    error.value = exception.message
  } finally {
    returningUserId.value = ''
  }
}

async function review(completion, status) {
  if (reviewing.value.has(completion.id)) return
  reviewing.value.add(completion.id)
  try {
    await api(`/admin/completions/${completion.id}/review`, { method: 'POST', body: { status } })
    notice.value = status === 'approved' ? `Approved “${completion.choreTitle}”.` : `Rejected “${completion.choreTitle}”.`
    await load()
  } catch (exception) {
    error.value = exception.message
  } finally {
    reviewing.value.delete(completion.id)
  }
}

function openTimeDialog(user) {
  selectedUser.value = user
  timeHours.value = Math.floor(user.timeRemainingSeconds / 3600)
  timeMinutes.value = Math.floor((user.timeRemainingSeconds % 3600) / 60)
  dialogError.value = ''
  timeDialog.value = true
}

async function setTime() {
  const hours = Number(timeHours.value)
  const minutes = Number(timeMinutes.value)
  const seconds = (hours * 60 + minutes) * 60
  if (!Number.isInteger(hours) || !Number.isInteger(minutes) || hours < 0 || minutes < 0 || minutes > 59 || seconds > 86400) {
    dialogError.value = 'Enter a time between 0 and 24 hours.'
    return
  }
  saving.value = true
  dialogError.value = ''
  try {
    await api(`/admin/users/${selectedUser.value.id}/time`, { method: 'PUT', body: { timeRemainingSeconds: seconds } })
    notice.value = `${selectedUser.value.name}’s time was updated.`
    timeDialog.value = false
    await load()
  } catch (exception) {
    dialogError.value = exception.message
  } finally {
    saving.value = false
  }
}

async function resetTime(user) {
  try {
    await api(`/admin/users/${user.id}/time/reset`, { method: 'POST' })
    notice.value = `${user.name}’s time was reset to today’s default.`
    await load()
  } catch (exception) {
    error.value = exception.message
  }
}

function openResetDialog(completion) {
  resetTarget.value = completion
  resetDialog.value = true
}

async function resetCompletion() {
  saving.value = true
  try {
    await api(`/admin/completions/${resetTarget.value.id}/reset`, { method: 'POST' })
    notice.value = `Reset “${resetTarget.value.choreTitle}” for ${resetTarget.value.userName}.`
    resetDialog.value = false
    await load()
  } catch (exception) {
    error.value = exception.message
  } finally {
    saving.value = false
  }
}

function handleKeydown(event) {
  if (event.key !== 'Escape' || saving.value) return
  if (resetDialog.value) resetDialog.value = false
  else if (timeDialog.value) timeDialog.value = false
  else if (assignmentDialog.value) assignmentDialog.value = false
}

const onChanged = () => load()
const onTick = ({ users: next }) => {
  if (!Array.isArray(next)) return
  const byId = new Map(next.map((u) => [u.id, u]))
  users.value = users.value.map((u) => {
    const live = byId.get(u.id)
    return live ? { ...u, timeRemainingSeconds: live.timeRemainingSeconds, checkout: live.checkout,
      assignedChoreCount: live.assignedChoreCount, pendingChoreCount: live.pendingChoreCount } : u
  })
}

onMounted(() => {
  load()
  window.addEventListener('keydown', handleKeydown)
  socket.on('connect', onChanged)
  socket.on('state:changed', onChanged)
  socket.on('checkout:update', onTick)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleKeydown)
  socket.off('connect', onChanged)
  socket.off('state:changed', onChanged)
  socket.off('checkout:update', onTick)
})
</script>

<style scoped>
.admin-page {
  display: flex;
  flex-direction: column;
  overflow-wrap: anywhere;
}

.head-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.summary-strip {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  margin-bottom: 24px;
  overflow: hidden;
}

.summary-cell {
  padding: 16px 18px;
  border-right: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.summary-cell:last-child {
  border-right: none;
}

.summary-label {
  font-size: 0.8rem;
  font-weight: 600;
  color: var(--text-muted);
}

.summary-num {
  font-size: 1.55rem;
  font-weight: 700;
  line-height: 1.1;
}

.text-amber {
  color: var(--amber);
}

.text-danger {
  color: var(--danger);
}

.stack-block {
  margin-bottom: 24px;
}

.block-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 14px;
}

.roster-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
  gap: 14px;
}

.roster-card {
  padding: 18px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.roster-card__top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
}

.roster-card__name {
  font-size: 1.1rem;
  font-weight: 700;
}

.roster-card__sub {
  font-size: 0.86rem;
  color: var(--text-secondary);
}

.roster-card__metrics {
  display: flex;
  flex-wrap: wrap;
  gap: 16px;
}

.roster-timer {
  font-size: 1.5rem;
  font-weight: 600;
  line-height: 1.15;
}

.metric-cap {
  font-size: 0.8rem;
}

.roster-card__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  padding-top: 10px;
  border-top: 1px solid var(--border);
}

.bottom-grid {
  display: grid;
  grid-template-columns: 1.15fr 0.85fr;
  gap: 18px;
  align-items: start;
}

.row-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.approval-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
  padding: 12px 14px;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--surface-hover);
}

.row-title {
  font-weight: 600;
}

.row-sub {
  font-size: 0.84rem;
  color: var(--text-secondary);
}

.row-actions,
.chip-wrap {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.activity-list {
  display: flex;
  flex-direction: column;
}

.activity-list .btn {
  margin-top: 12px;
}

.activity-row {
  padding: 10px 0;
  border-bottom: 1px solid var(--border);
}

.activity-row:last-child {
  border-bottom: none;
}

.activity-msg {
  font-size: 0.92rem;
}

.activity-time {
  font-size: 0.8rem;
}

.inline-link {
  color: var(--accent);
  font-weight: 600;
  text-decoration: underline;
}

.modal-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 14px;
}

.modal-head h2,
.modal-title {
  margin: 0 0 4px;
  font-size: 1.25rem;
}

.modal-head p,
.modal-sub {
  margin: 0 0 16px;
  font-size: 0.92rem;
}

.sort-bar {
  display: flex;
  gap: 8px;
  margin-bottom: 14px;
}

.time-fields {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
  margin-bottom: 18px;
}

.modal-foot {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 18px;
}

@media (max-width: 780px) {
  .summary-strip {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .summary-cell:nth-child(2) {
    border-right: none;
  }

  .summary-cell:nth-child(1),
  .summary-cell:nth-child(2) {
    border-bottom: 1px solid var(--border);
  }

  .bottom-grid {
    grid-template-columns: 1fr;
  }
}
</style>
