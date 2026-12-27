<template>
  <section class="user-page">
    <header class="page-head">
      <div v-if="!accessReady">
        <h1>Opening profile…</h1>
      </div>
      <div v-else-if="!token">
        <h1>{{ profileName ? `Enter PIN for ${profileName}` : 'Enter your PIN' }}</h1>
        <p>Type or tap the PIN for this profile.</p>
      </div>
      <div v-else-if="state.user">
        <h1>{{ state.user.name }}</h1>
        <p v-if="state.user.checkoutEnabled">
          <strong class="mono">{{ formatDuration(state.user.timeRemainingSeconds) }}</strong> left today
        </p>
        <p v-else>Your chores for today</p>
      </div>
      <router-link id="user-back-btn" to="/checkout" class="btn btn-secondary btn-sm">← Family board</router-link>
    </header>

    <div v-if="!accessReady" class="card card-pad loading-note">
      Checking profile access…
    </div>

    <!-- PIN entry -->
    <div v-else-if="!token" class="card card-pad pin-card">
      <div v-if="error" class="alert alert-error" role="alert">{{ error }}</div>

      <div class="pin-display" :class="{ 'pin-display--error': Boolean(error) }">
        <span v-if="!pin.length" class="subtle">Enter PIN</span>
        <span v-else class="pin-dots" role="img" :aria-label="`${pin.length} digits entered`">
          <span v-for="idx in pin.length" :key="idx" class="pin-dot" />
        </span>
      </div>

      <div class="pin-grid">
        <button
          v-for="num in [1,2,3,4,5,6,7,8,9]"
          :key="num"
          type="button"
          class="pin-key"
          @click="appendDigit(String(num))"
        >
          {{ num }}
        </button>
        <button type="button" class="pin-key pin-key--alt" @click="pin = ''">Clear</button>
        <button type="button" class="pin-key" @click="appendDigit('0')">0</button>
        <button type="button" class="pin-key pin-key--alt" aria-label="Delete digit" @click="pin = pin.slice(0, -1)">⌫</button>
      </div>

      <button id="pin-unlock-btn" type="button" class="btn btn-primary btn-lg btn-block" :disabled="!pin.length || loading" @click="unlock">
        {{ loading ? 'Checking…' : 'Unlock' }}
      </button>
    </div>

    <!-- Unlocked profile -->
    <template v-else-if="state.user">
      <div v-if="message" class="alert alert-success" role="status">
        <span>{{ message }}</span>
        <button type="button" class="btn btn-ghost btn-sm" @click="message = ''">Dismiss</button>
      </div>
      <div v-if="error" class="alert alert-error" role="alert">
        <span>{{ error }}</span>
        <button type="button" class="btn btn-ghost btn-sm" @click="error = ''">Dismiss</button>
      </div>

      <div class="profile-stack">
        <!-- Chores card -->
        <section v-if="state.chores.length || !state.user.checkoutEnabled" class="card card-pad">
          <div class="block-head">
            <h2 class="section-title">Chores</h2>
            <span v-if="requiredChoresRemaining > 0 && state.user.checkoutEnabled" class="tag tag-amber">
              {{ requiredChoresRemaining }} required before checkout
            </span>
          </div>

          <div v-if="state.chores.length" class="list-stack">
            <div v-for="chore in state.chores" :key="chore.id" class="list-row">
              <div class="list-row__copy">
                <div class="list-row__title">
                  {{ chore.title }}
                  <span v-if="chore.rewardMinutes" class="tag tag-green">+{{ chore.rewardMinutes }}m</span>
                </div>
                <div class="list-row__sub">{{ chore.description || `${chore.recurrence} chore` }}</div>
              </div>

              <div class="list-row__action">
                <span v-if="chore.completionStatus === 'approved'" class="tag tag-green">Approved</span>
                <template v-else-if="chore.completionStatus === 'pending'">
                  <span class="tag tag-amber">Waiting for parent</span>
                  <button type="button" class="btn btn-ghost btn-sm" :disabled="loading" @click="undoChoreSubmission(chore)">
                    Undo
                  </button>
                </template>
                <button
                  v-else
                  type="button"
                  class="btn btn-primary btn-sm"
                  :disabled="loading"
                  @click="completeChore(chore)"
                >
                  Mark done
                </button>
              </div>
            </div>
          </div>

          <div v-else class="empty-box">No chores assigned right now.</div>
        </section>

        <!-- Checked-out item card -->
        <section v-if="state.user.checkoutEnabled && state.user.checkout" class="card card-pad active-checkout">
          <div class="block-head">
            <h2 class="section-title">Currently checked out</h2>
            <span class="tag tag-amber">In use</span>
          </div>

          <div class="checkout-box">
            <div>
              <div class="checkout-box__name">{{ state.user.checkout.item.name }}</div>
              <p v-if="state.user.checkout.item.description" class="muted checkout-box__desc">
                {{ state.user.checkout.item.description }}
              </p>
            </div>
            <div class="checkout-box__timer">
              <span class="subtle">Time left</span>
              <strong class="mono">{{ formatDuration(state.user.timeRemainingSeconds) }}</strong>
            </div>
          </div>

          <button
            id="user-checkin-btn"
            type="button"
            class="btn btn-primary btn-lg btn-block"
            :disabled="loading"
            @click="checkin"
          >
            {{ loading ? 'Returning…' : `Return ${state.user.checkout.item.name}` }}
          </button>
        </section>

        <!-- Available items card (1-tap checkout!) -->
        <section v-else-if="state.user.checkoutEnabled" class="card card-pad">
          <div class="block-head">
            <h2 class="section-title">Available items</h2>
            <span class="subtle">Tap an item to check it out</span>
          </div>

          <div v-if="state.checkoutBlocked" class="alert alert-warn">
            {{ checkoutHint }}
          </div>

          <div v-if="state.availableItems.length" class="list-stack">
            <div v-for="item in state.availableItems" :key="item.id" class="list-row">
              <div class="list-row__copy">
                <div class="list-row__title">
                  {{ item.name }}
                  <span class="tag" :class="item.isTimed ? 'tag-amber' : 'tag-green'">
                    {{ item.isTimed ? 'Uses time' : 'Untimed' }}
                  </span>
                </div>
                <div v-if="item.description" class="list-row__sub">{{ item.description }}</div>
              </div>

              <button
                :id="`checkout-item-${item.id}`"
                type="button"
                class="btn btn-primary btn-sm"
                :disabled="loading || state.checkoutBlocked || (item.isTimed && state.user.timeRemainingSeconds <= 0)"
                @click="checkout(item.id)"
              >
                {{ item.isTimed && state.user.timeRemainingSeconds <= 0 ? 'No time left' : 'Check out' }}
              </button>
            </div>
          </div>

          <div v-else class="empty-box">No items are available right now.</div>
        </section>
      </div>
    </template>
  </section>
</template>

<script setup>
import { computed, inject, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { api, userApi } from '../lib/api.js'
import { formatDuration } from '../lib/format.js'
import { useTimerTicks } from '../lib/timers.js'

const route = useRoute()
const router = useRouter()
const socket = inject('socket')
const userId = computed(() => String(route.params.id || ''))
const token = ref('')
const pin = ref('')
const profileName = ref('')
const loading = ref(false)
const error = ref('')
const message = ref('')
const accessReady = ref(false)
const idleTimeoutSeconds = ref(30)
const state = reactive({ user: null, availableItems: [], chores: [], checkoutBlocked: false })
useTimerTicks(socket, () => [state.user])
const activityEvents = ['pointerdown', 'keydown', 'touchstart', 'scroll']
let idleTimer
let disposed = false
let lastActivityAt = Date.now()

const requiredChoresRemaining = computed(() =>
  state.chores.filter((chore) => chore.requiredForCheckout && chore.completionStatus !== 'approved').length
)

const checkoutHint = computed(() => {
  const pending = state.chores.filter((chore) => chore.requiredForCheckout && chore.completionStatus === 'pending').length
  const remaining = requiredChoresRemaining.value - pending
  if (!remaining) return 'All chores submitted. You can borrow an item once they’re approved.'
  const todo = `Finish ${remaining} more ${remaining === 1 ? 'chore' : 'chores'} before checkout.`
  return pending ? `${todo} ${pending} awaiting approval.` : `${todo} A parent must approve them first.`
})

function appendDigit(d) {
  if (pin.value.length >= 20) return
  if (error.value) error.value = ''
  pin.value += d
}

function handleKeydown(event) {
  if (!accessReady.value || token.value) return
  if (event.key >= '0' && event.key <= '9') {
    event.preventDefault()
    appendDigit(event.key)
  } else if (event.key === 'Backspace') {
    event.preventDefault()
    pin.value = pin.value.slice(0, -1)
  } else if (event.key === 'Enter' && pin.value.length) {
    event.preventDefault()
    unlock()
  }
}

async function load() {
  if (!token.value) return
  try {
    Object.assign(state, await userApi(userId.value, token.value))
    if (state.user?.name) profileName.value = state.user.name
  } catch (exception) {
    if (exception.status === 401) {
      if (await redirectIfFamilySessionExpired()) return
      token.value = ''
    } else {
      error.value = exception.message
    }
  }
}

function clearProtectedState() {
  token.value = ''
  Object.assign(state, { user: null, availableItems: [], chores: [], checkoutBlocked: false })
}

async function redirectIfFamilySessionExpired() {
  try {
    await api('/family/me')
    return false
  } catch (exception) {
    if (exception.status !== 401) return false
    clearProtectedState()
    await router.replace({ name: 'family-login', query: { redirect: route.fullPath } })
    return true
  }
}

async function prepareAccess() {
  try {
    if (token.value) await load()
    if (!token.value) {
      const publicState = await api('/state')
      const publicUser = publicState.users.find((user) => user.id === userId.value)
      if (!publicUser) throw new Error('User not found.')
      profileName.value = publicUser.name
      if (!publicUser.hasPin) await unlock()
    }
  } catch (exception) {
    if (exception.status !== 401 || !(await redirectIfFamilySessionExpired())) error.value = exception.message
  } finally {
    accessReady.value = true
  }
}

const timeoutMilliseconds = () => Math.max(5, Number(idleTimeoutSeconds.value) || 30) * 1000

function leaveInactiveProfile() {
  if (Date.now() - lastActivityAt < timeoutMilliseconds()) return scheduleIdleTimeout()
  token.value = ''
  void router.replace('/checkout')
}

function scheduleIdleTimeout() {
  if (disposed) return
  window.clearTimeout(idleTimer)
  const remaining = Math.max(0, timeoutMilliseconds() - (Date.now() - lastActivityAt))
  idleTimer = window.setTimeout(leaveInactiveProfile, remaining)
}

function recordActivity() {
  lastActivityAt = Date.now()
  scheduleIdleTimeout()
}

function checkAfterVisibilityChange() {
  if (!document.hidden) leaveInactiveProfile()
}

async function refreshIdleSettings() {
  try {
    const status = await api('/status')
    idleTimeoutSeconds.value = Number(status.kioskTimeoutSeconds) || 30
    scheduleIdleTimeout()
  } catch (exception) {
    error.value = exception.message
  }
}

async function unlock() {
  loading.value = true
  error.value = ''
  try {
    const result = await api(`/users/${userId.value}/unlock`, { method: 'POST', body: { pin: pin.value } })
    token.value = result.token
    pin.value = ''
    await load()
  } catch (exception) {
    if (exception.status !== 401 || !(await redirectIfFamilySessionExpired())) {
      error.value = exception.message
      pin.value = ''
    }
  } finally {
    loading.value = false
  }
}

async function act(path, body, success, method = 'POST') {
  loading.value = true
  error.value = ''
  try {
    await userApi(userId.value, token.value, path, { method, body })
    message.value = success
    await load()
  } catch (exception) {
    if (exception.status === 401) {
      if (await redirectIfFamilySessionExpired()) return
      token.value = ''
    }
    error.value = exception.message
  } finally {
    loading.value = false
  }
}

const checkout = (itemId) => act('/checkout', { itemId }, 'Item checked out.')
const checkin = () => act('/checkin', {}, 'Item returned.')
const completeChore = (chore) => act(`/chores/${chore.id}/complete`, {}, `“${chore.title}” submitted for parent approval.`)
const undoChoreSubmission = (chore) => act(`/chores/${chore.id}/complete`, undefined, `“${chore.title}” submission undone.`, 'DELETE')

const onChanged = () => {
  if (!accessReady.value) return
  if (token.value) load()
  else prepareAccess()
  refreshIdleSettings()
}

const onTick = (publicState) => {
  if (!state.user || !Array.isArray(publicState?.users)) return
  const updated = publicState.users.find((u) => u.id === state.user.id)
  if (updated) state.user.timeRemainingSeconds = updated.timeRemainingSeconds
}

watch(userId, (nextId, prevId) => {
  if (!nextId || nextId === prevId) return
  clearProtectedState()
  pin.value = ''
  profileName.value = ''
  error.value = ''
  message.value = ''
  accessReady.value = false
  lastActivityAt = Date.now()
  scheduleIdleTimeout()
  void prepareAccess()
})

onMounted(async () => {
  lastActivityAt = Date.now()
  for (const event of activityEvents) window.addEventListener(event, recordActivity, { passive: true })
  window.addEventListener('keydown', handleKeydown)
  document.addEventListener('visibilitychange', checkAfterVisibilityChange)
  scheduleIdleTimeout()
  socket.on('connect', onChanged)
  socket.on('state:changed', onChanged)
  socket.on('checkout:update', onTick)
  await Promise.all([refreshIdleSettings(), prepareAccess()])
})

onBeforeUnmount(() => {
  disposed = true
  window.clearTimeout(idleTimer)
  for (const event of activityEvents) window.removeEventListener(event, recordActivity)
  window.removeEventListener('keydown', handleKeydown)
  document.removeEventListener('visibilitychange', checkAfterVisibilityChange)
  socket.off('connect', onChanged)
  socket.off('state:changed', onChanged)
  socket.off('checkout:update', onTick)
})
</script>

<style scoped>
.user-page {
  max-width: 740px;
  margin: 0 auto;
}

.loading-note {
  text-align: center;
  color: var(--text-secondary);
}

.pin-card {
  max-width: 400px;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.pin-display {
  height: 52px;
  border-radius: 10px;
  border: 1px solid var(--border-strong);
  background: var(--surface-subtle);
  display: flex;
  align-items: center;
  justify-content: center;
}

.pin-display--error {
  border-color: var(--danger);
  background: var(--danger-soft);
}

.pin-dots {
  display: inline-flex;
  max-width: calc(100% - 20px);
  gap: clamp(4px, 1.2vw, 7px);
}

.pin-dot {
  width: 11px;
  aspect-ratio: 1;
  border-radius: 50%;
  background: var(--text);
}

.pin-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 10px;
}

.pin-key {
  height: 58px;
  border-radius: 10px;
  border: 1px solid var(--border);
  background: var(--surface);
  font-size: 1.3rem;
  font-weight: 600;
  box-shadow: var(--shadow-sm);
}

.pin-key:hover {
  background: var(--surface-subtle);
}

.pin-key--alt {
  font-size: 0.94rem;
  color: var(--text-secondary);
  background: var(--surface-subtle);
}

@media (max-height: 700px) and (max-width: 480px) {
  .pin-card {
    padding: 12px;
    gap: 10px;
  }

  .pin-key {
    height: 46px;
  }

  .pin-display {
    height: 42px;
  }
}

.profile-stack {
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.block-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 16px;
}

.list-stack {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.list-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
  padding: 13px 15px;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--surface-hover);
}

.list-row__copy {
  min-width: 0;
  flex: 1 1 220px;
}

.list-row__title {
  font-weight: 600;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.list-row__sub {
  margin-top: 2px;
  font-size: 0.86rem;
  color: var(--text-secondary);
}

.list-row__action {
  display: flex;
  align-items: center;
  gap: 8px;
}

.checkout-box {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 16px;
  padding: 16px;
  border-radius: var(--radius-md);
  background: var(--surface-subtle);
  margin-bottom: 16px;
}

.checkout-box__name {
  font-size: 1.25rem;
  font-weight: 700;
}

.checkout-box__desc {
  margin: 4px 0 0;
  font-size: 0.9rem;
}

.checkout-box__timer {
  text-align: right;
  display: flex;
  flex-direction: column;
}

.checkout-box__timer strong {
  font-size: 1.5rem;
}
</style>
