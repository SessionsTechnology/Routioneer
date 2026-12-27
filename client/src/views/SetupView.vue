<template>
  <section class="narrow-wrap">
    <div class="card card-pad">
      <h1 class="setup-title">Set up Routioneer</h1>
      <p class="setup-sub">
        Name your household and choose an admin password. You can add people, items, chores, and daily limits on the next screen.
      </p>

      <div v-if="error" class="alert alert-error" role="alert">{{ error }}</div>

      <form class="form-stack" @submit.prevent="submit">
        <div class="field">
          <label class="field-label" for="setup-name">Household or group name</label>
          <input
            id="setup-name"
            v-model="form.applicationName"
            type="text"
            class="input"
            autocomplete="organization"
            placeholder="e.g. Sessions Family"
            required
          />
        </div>

        <div class="field">
          <label class="field-label" for="setup-password">Admin password</label>
          <input
            id="setup-password"
            v-model="form.password"
            type="password"
            class="input"
            autocomplete="new-password"
            minlength="8"
            placeholder="At least 8 characters"
            required
          />
          <p class="field-hint">Used by parents or organizers to approve chores and change settings.</p>
        </div>

        <div class="field">
          <label class="field-label" for="setup-timezone">Time zone</label>
          <select id="setup-timezone" v-model="form.timeZone" class="select">
            <option v-for="zone in timeZones" :key="zone" :value="zone">{{ zone }}</option>
          </select>
          <p class="field-hint">Daily time allowances reset at midnight in this time zone.</p>
        </div>

        <button id="setup-submit" type="submit" class="btn btn-primary btn-lg btn-block" :disabled="loading">
          {{ loading ? 'Setting up…' : 'Complete setup' }}
        </button>
      </form>
    </div>
  </section>
</template>

<script setup>
import { inject, reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import { api } from '../lib/api.js'

const socket = inject('socket')
const router = useRouter()
const loading = ref(false)
const error = ref('')
const guessedZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
const timeZones = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : [guessedZone, 'UTC']
const form = reactive({ applicationName: 'My Household', password: '', timeZone: guessedZone })

async function submit() {
  error.value = ''
  loading.value = true
  try {
    await api('/setup', { method: 'POST', body: form })
    try {
      await api('/admin/login', { method: 'POST', body: { password: form.password } })
      socket.disconnect().connect()
      await router.replace({ path: '/settings', query: { tab: 'users' } })
    } catch {
      await router.replace('/admin/login')
    }
  } catch (exception) {
    error.value = exception.message
  } finally {
    loading.value = false
  }
}
</script>

<style scoped>
.narrow-wrap {
  max-width: 500px;
  margin: 16px auto 0;
}

.setup-title {
  margin: 0 0 8px;
  font-size: 1.6rem;
  font-weight: 700;
  letter-spacing: -0.02em;
}

.setup-sub {
  margin: 0 0 22px;
  color: var(--text-secondary);
  font-size: 0.95rem;
}

.form-stack {
  display: flex;
  flex-direction: column;
  gap: 18px;
}
</style>
