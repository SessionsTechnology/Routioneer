<template>
  <nav class="admin-nav" aria-label="Admin sections">
    <div class="admin-nav__tabs">
      <router-link
        to="/admin"
        class="admin-tab"
        :class="{ 'admin-tab--active': active === 'overview' }"
      >
        Overview
      </router-link>
      <router-link
        :to="{ path: '/settings', query: { tab: 'users' } }"
        class="admin-tab"
        :class="{ 'admin-tab--active': active === 'users' }"
      >
        People
      </router-link>
      <router-link
        :to="{ path: '/settings', query: { tab: 'items' } }"
        class="admin-tab"
        :class="{ 'admin-tab--active': active === 'items' }"
      >
        Items
      </router-link>
      <router-link
        :to="{ path: '/settings', query: { tab: 'chores' } }"
        class="admin-tab"
        :class="{ 'admin-tab--active': active === 'chores' }"
      >
        Chores
      </router-link>
      <router-link
        :to="{ path: '/settings', query: { tab: 'general' } }"
        class="admin-tab"
        :class="{ 'admin-tab--active': active === 'general' }"
      >
        Schedule &amp; General
      </router-link>
      <router-link
        :to="{ path: '/settings', query: { tab: 'data' } }"
        class="admin-tab"
        :class="{ 'admin-tab--active': active === 'data' }"
      >
        Backup
      </router-link>
    </div>

    <button id="admin-sign-out" type="button" class="btn btn-ghost btn-sm" @click="logout">
      Sign out
    </button>
  </nav>
</template>

<script setup>
import { inject } from 'vue'
import { useRouter } from 'vue-router'
import { api } from '../lib/api.js'

defineProps({
  active: {
    type: String,
    required: true
  }
})

const socket = inject('socket')
const router = useRouter()

async function logout() {
  await api('/admin/logout', { method: 'POST' })
  socket.disconnect().connect()
  await router.replace('/')
}
</script>

<style scoped>
.admin-nav {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px;
  padding-bottom: 14px;
  margin-bottom: 22px;
  border-bottom: 1px solid var(--border);
}

.admin-nav__tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.admin-tab {
  padding: 8px 13px;
  border-radius: 8px;
  font-size: 0.9rem;
  font-weight: 600;
  color: var(--text-secondary);
  border: 1px solid transparent;
}

.admin-tab:hover {
  background: var(--surface-subtle);
  color: var(--text);
}

.admin-tab--active {
  background: var(--surface);
  border-color: var(--border-strong);
  color: var(--text);
  box-shadow: var(--shadow-sm);
}
</style>
