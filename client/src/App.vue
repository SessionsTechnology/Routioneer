<template>
  <div class="app-shell">
    <header class="top-bar">
      <div class="top-bar__inner">
        <router-link id="nav-home" to="/" class="brand" aria-label="Routioneer home">
          <span class="brand__mark" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
              <circle cx="12" cy="12" r="8.5" />
              <path d="M12 7.5v4.8l3.2 1.9" />
            </svg>
          </span>
          <span class="brand__name">{{ headerTitle }}</span>
        </router-link>

        <nav class="top-nav" aria-label="Main navigation">
          <template v-if="status.isSetup">
            <router-link
              id="nav-family"
              to="/checkout"
              class="nav-link"
              :class="{ 'nav-link--active': route.path === '/checkout' || route.path.startsWith('/user/') }"
            >
              Family board
            </router-link>
            <router-link
              id="nav-admin"
              to="/admin"
              class="nav-link"
              :class="{ 'nav-link--active': route.path.startsWith('/admin') || route.path === '/settings' }"
            >
              Admin
            </router-link>
          </template>
          <span v-if="!connected" class="tag tag-amber" role="status" aria-live="polite">Reconnecting…</span>
        </nav>
      </div>
    </header>

    <main class="app-main">
      <router-view v-if="ready" />
      <div v-else class="loading-box" role="status" aria-live="polite">
        Loading…
      </div>
    </main>
  </div>
</template>

<script setup>
import { computed, inject, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { api } from './lib/api.js'

const socket = inject('socket')
const router = useRouter()
const route = useRoute()
const ready = ref(false)
const connected = ref(socket.connected)
const status = reactive({})

const headerTitle = computed(() => status.applicationName || 'Routioneer')

function applyStatus(nextStatus) {
  Object.assign(status, nextStatus)
  const darkMode = Boolean(status.darkMode)
  document.documentElement.dataset.theme = darkMode ? 'dark' : 'light'
  document.title = status.applicationName || 'Routioneer'
}

async function bootstrap() {
  try {
    applyStatus(await api('/status'))
    if (!status.isSetup && route.name !== 'setup') await router.replace('/setup')
    if (status.isSetup && route.name === 'setup') await router.replace('/')
  } finally {
    ready.value = true
  }
}

const onConnect = () => {
  connected.value = true
  if (ready.value) void onChanged()
}
const onDisconnect = () => { connected.value = false }
const onChanged = async () => {
  applyStatus(await api('/status'))
  if (route.meta.familySpace && status.familySpaceProtected) {
    try { await api('/family/me') }
    catch (exception) {
      if (exception.status === 401) await router.replace({ name: 'family-login', query: { redirect: route.fullPath } })
    }
  }
}
const onFamilyLocked = () => {
  if (route.meta.familySpace) void router.replace({ name: 'family-login', query: { redirect: route.fullPath } })
}

onMounted(() => {
  bootstrap()
  socket.on('connect', onConnect)
  socket.on('disconnect', onDisconnect)
  socket.on('state:changed', onChanged)
  socket.on('family:locked', onFamilyLocked)
})
onBeforeUnmount(() => {
  socket.off('connect', onConnect)
  socket.off('disconnect', onDisconnect)
  socket.off('state:changed', onChanged)
  socket.off('family:locked', onFamilyLocked)
})
</script>

<style scoped>
.top-bar {
  position: sticky;
  top: 0;
  z-index: 40;
  background: var(--surface);
  border-bottom: 1px solid var(--border);
}

.top-bar__inner {
  max-width: 1040px;
  margin: 0 auto;
  padding: 0 20px;
  height: 58px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}

.brand {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.brand__mark {
  width: 32px;
  height: 32px;
  border-radius: 8px;
  background: var(--accent);
  color: #ffffff;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

:root[data-theme="dark"] .brand__mark {
  color: #0e1d15;
}

.brand__name {
  font-weight: 700;
  font-size: 1.02rem;
  letter-spacing: -0.015em;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.top-nav {
  display: flex;
  align-items: center;
  gap: 6px;
}

.nav-link {
  padding: 7px 12px;
  border-radius: 8px;
  font-size: 0.92rem;
  font-weight: 600;
  color: var(--text-secondary);
}

.nav-link:hover {
  background: var(--surface-subtle);
  color: var(--text);
}

.nav-link--active {
  background: var(--accent-soft);
  color: var(--accent);
}

.loading-box {
  padding: 80px 20px;
  text-align: center;
  color: var(--text-muted);
}
</style>
