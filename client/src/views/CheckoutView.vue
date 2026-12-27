<template>
  <section class="checkout-page">
    <header class="page-head">
      <div>
        <h1>{{ timeGreeting }}</h1>
        <p>Tap your name to check off chores or borrow and return items.</p>
      </div>
      <div class="board-head-right">
        <time
          class="clock mono"
          :datetime="currentTime.toISOString()"
          :aria-label="`Current time: ${formattedCurrentTime}`"
        >
          {{ formattedCurrentTime }}
        </time>
        <button
          v-if="familySpaceProtected"
          id="family-lock-btn"
          type="button"
          class="btn btn-secondary btn-sm"
          @click="lockFamilySpace"
        >
          Lock
        </button>
      </div>
    </header>

    <div v-if="error" class="alert alert-error" role="alert">{{ error }}</div>
    <div v-if="kioskMessage" class="alert alert-info kiosk-note">{{ kioskMessage }}</div>

    <div class="section-bar">
      <h2 class="section-title">People</h2>
      <span class="subtle">{{ users.length }} {{ users.length === 1 ? 'person' : 'people' }}</span>
    </div>

    <div v-if="users.length" class="person-grid">
      <router-link
        v-for="user in users"
        :key="user.id"
        :id="`person-card-${user.id}`"
        :to="`/user/${user.id}`"
        class="card person-card"
        :class="{
          'person-card--active': Boolean(user.checkout),
          'person-card--empty': user.checkoutEnabled && user.timeRemainingSeconds === 0 && !user.assignedChoreCount
        }"
      >
        <div class="person-card__top">
          <span class="person-card__name">{{ user.name }}</span>
          <span
            class="tag"
            :class="user.checkout || user.pendingChoreCount ? 'tag-amber' : user.assignedChoreCount ? 'tag-neutral' : 'tag-green'"
          >
            {{ boardStatus(user) }}
          </span>
        </div>

        <div class="person-card__metric">
          <template v-if="user.checkoutEnabled">
            <span class="metric-label">Time left today</span>
            <div class="metric-clock mono" :class="{ 'text-danger': user.timeRemainingSeconds === 0 }">
              {{ user.timeRemainingSeconds === 0 ? "Time's up" : formatDuration(user.timeRemainingSeconds) }}
            </div>
          </template>
          <template v-else>
            <span class="metric-label">Chores</span>
            <div class="metric-text">
              {{ user.assignedChoreCount ? `${choresToDo(user)} to do` : 'All caught up' }}
            </div>
          </template>
        </div>

        <div class="person-card__foot">
          <span v-if="user.checkout">Tap to return or view chores</span>
          <span v-else-if="user.pendingChoreCount && user.checkoutEnabled && choresToDo(user)">{{ choresToDo(user) }} still to do</span>
          <span v-else>Tap to open</span>
          <span aria-hidden="true">→</span>
        </div>
      </router-link>
    </div>

    <div v-else class="empty-box">
      No people added yet. Sign in to <router-link to="/admin" class="inline-link">Parent admin</router-link> to add your household.
    </div>

    <section v-if="chores.length" class="chores-section" aria-labelledby="kiosk-chores-heading">
      <div class="section-bar">
        <h2 id="kiosk-chores-heading" class="section-title">Today’s chores</h2>
        <span class="subtle">Tap your name above to mark chores done</span>
      </div>

      <div class="card chore-list">
        <div v-for="chore in chores" :key="chore.id" class="chore-row">
          <div class="chore-row__info">
            <div class="chore-row__title">{{ chore.title }}</div>
            <div class="chore-row__sub">{{ chore.description || recurrenceLabel(chore.recurrence) }}</div>
          </div>
          <div class="chore-row__people">
            <span v-if="chore.assignedToEveryone" class="tag tag-neutral">Everyone</span>
            <template v-else-if="chore.assignees.length">
              <span v-for="assignee in chore.assignees" :key="assignee.id" class="tag" :class="assignee.pending ? 'tag-amber' : 'tag-neutral'">
                {{ assignee.name }}<template v-if="assignee.pending"> · awaiting approval</template>
              </span>
            </template>
            <span v-else class="subtle">No active users</span>
          </div>
        </div>
      </div>
    </section>
  </section>
</template>

<script setup>
import { computed, inject, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { api } from '../lib/api.js'
import { choresToDo, formatDuration } from '../lib/format.js'
import { useTimerTicks } from '../lib/timers.js'

const socket = inject('socket')
const router = useRouter()
const users = ref([])
useTimerTicks(socket, () => users.value)
const chores = ref([])
const kioskMessage = ref('')
const error = ref('')
const familySpaceProtected = ref(false)
const timeZone = ref(Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC')
const currentTime = ref(new Date())

function boardStatus(user) {
  if (user.checkout) return `Using ${user.checkout.item.name}`
  if (user.pendingChoreCount) return `${user.pendingChoreCount} awaiting approval`
  if (user.assignedChoreCount) return `${user.assignedChoreCount} ${user.assignedChoreCount === 1 ? 'chore' : 'chores'} left`
  return user.checkoutEnabled ? 'Ready' : 'All caught up'
}

const formattedCurrentTime = computed(() => {
  try {
    return new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', timeZone: timeZone.value }).format(currentTime.value)
  } catch {
    return new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(currentTime.value)
  }
})
const timeGreeting = computed(() => {
  let hour = currentTime.value.getHours()
  try {
    const parts = new Intl.DateTimeFormat('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: timeZone.value }).formatToParts(currentTime.value)
    const parsed = Number(parts.find((part) => part.type === 'hour')?.value)
    if (Number.isFinite(parsed)) hour = parsed
  } catch {}
  if (hour < 5 || hour >= 21) return 'Good night'
  if (hour < 12) return 'Good morning'
  if (hour < 17) return 'Good afternoon'
  return 'Good evening'
})

let clockInterval
const update = (state) => {
  users.value = state.users || []
  chores.value = state.chores || []
  kioskMessage.value = state.kioskMessage || ''
}
const recurrenceLabel = (recurrence) => ({ once: 'One-time chore', daily: 'Daily chore', weekly: 'Weekly chore' }[recurrence] || 'Chore')

async function refreshStatus() {
  try {
    const status = await api('/status')
    familySpaceProtected.value = Boolean(status.familySpaceProtected)
    if (status.timeZone) timeZone.value = status.timeZone
  } catch {}
}

async function lockFamilySpace() {
  await api('/family/logout', { method: 'POST' })
  socket.disconnect().connect()
  await router.replace({ name: 'family-login', query: { redirect: '/checkout' } })
}

onMounted(async () => {
  clockInterval = window.setInterval(() => { currentTime.value = new Date() }, 1000)
  socket.on('connect', refreshStatus)
  socket.on('checkout:update', update)
  socket.on('state:changed', refreshStatus)
  try {
    const [state, status] = await Promise.all([api('/state'), api('/status')])
    update(state)
    familySpaceProtected.value = Boolean(status.familySpaceProtected)
    if (status.timeZone) timeZone.value = status.timeZone
  } catch (exception) {
    if (exception.status === 401) return router.replace({ name: 'family-login', query: { redirect: '/checkout' } })
    error.value = exception.message
  }
})

onBeforeUnmount(() => {
  window.clearInterval(clockInterval)
  socket.off('connect', refreshStatus)
  socket.off('checkout:update', update)
  socket.off('state:changed', refreshStatus)
})
</script>

<style scoped>
.board-head-right {
  display: flex;
  align-items: center;
  gap: 12px;
}

.clock {
  font-size: 1.45rem;
  font-weight: 700;
  color: var(--text);
}

.kiosk-note {
  white-space: pre-line;
  font-weight: 500;
}

.section-bar {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 12px;
  font-size: 0.88rem;
}

.person-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(265px, 1fr));
  gap: 14px;
}

.person-card {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  padding: 20px;
  gap: 16px;
  transition: transform 0.12s ease, border-color 0.14s ease, box-shadow 0.14s ease;
}

.person-card:hover {
  transform: translateY(-2px);
  border-color: var(--accent);
  box-shadow: var(--shadow-md);
}

.person-card--active {
  border-color: var(--amber-border);
}

.person-card--empty {
  border-color: var(--danger-border);
}

.person-card__top {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  min-height: 28px;
}

.person-card__name,
.chore-row__info,
.tag {
  overflow-wrap: anywhere;
  white-space: normal;
}

.person-card__name {
  font-size: 1.25rem;
  font-weight: 700;
  line-height: 1.2;
}

.person-card__metric {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.metric-label {
  font-size: 0.78rem;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--text-muted);
}

.metric-clock {
  font-size: 1.85rem;
  font-weight: 600;
  line-height: 1.1;
}

.metric-text {
  font-size: 1.25rem;
  font-weight: 700;
}

.text-danger {
  color: var(--danger);
}

.person-card__foot {
  padding-top: 12px;
  border-top: 1px solid var(--border);
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 0.88rem;
  font-weight: 600;
  color: var(--accent);
}

.inline-link {
  color: var(--accent);
  font-weight: 600;
  text-decoration: underline;
}

.chores-section {
  margin-top: 32px;
}

.chore-list {
  overflow: hidden;
}

.chore-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
  padding: 14px 18px;
  border-bottom: 1px solid var(--border);
}

.chore-row:last-child {
  border-bottom: none;
}

.chore-row__title {
  font-weight: 600;
}

.chore-row__sub {
  font-size: 0.86rem;
  color: var(--text-secondary);
}

.chore-row__people {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
</style>
