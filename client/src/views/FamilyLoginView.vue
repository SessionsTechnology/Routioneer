<template>
  <section class="narrow-wrap">
    <div class="card card-pad">
      <h1 class="login-title">Unlock family board</h1>
      <p class="login-sub">Enter the family password to open profiles, chores, and checkouts. This device stays signed in for 30 days.</p>

      <div v-if="error" class="alert alert-error" role="alert">{{ error }}</div>

      <form class="form-stack" @submit.prevent="login">
        <div class="field">
          <label class="field-label" for="family-password">Family password</label>
          <input
            id="family-password"
            v-model="password"
            type="password"
            class="input"
            autocomplete="current-password"
            autofocus
            required
          />
        </div>
        <button id="family-login-submit" type="submit" class="btn btn-primary btn-lg btn-block" :disabled="loading">
          {{ loading ? 'Checking…' : 'Unlock' }}
        </button>
      </form>
    </div>

    <div class="back-row">
      <router-link to="/" class="btn btn-ghost btn-sm">← Back home</router-link>
    </div>
  </section>
</template>

<script setup>
import { inject, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { api } from '../lib/api.js'

const route = useRoute()
const router = useRouter()
const socket = inject('socket')
const password = ref('')
const loading = ref(false)
const error = ref('')

const destination = () => {
  const requested = typeof route.query.redirect === 'string' ? route.query.redirect : ''
  return requested.startsWith('/') && !requested.startsWith('//') ? requested : '/checkout'
}

async function login() {
  loading.value = true
  error.value = ''
  try {
    await api('/family/login', { method: 'POST', body: { password: password.value } })
    socket.disconnect().connect()
    await router.replace(destination())
  } catch (exception) {
    error.value = exception.message
  } finally {
    loading.value = false
  }
}
</script>

<style scoped>
.narrow-wrap {
  max-width: 440px;
  margin: 24px auto 0;
}

.login-title {
  margin: 0 0 8px;
  font-size: 1.5rem;
  font-weight: 700;
}

.login-sub {
  margin: 0 0 20px;
  color: var(--text-secondary);
  font-size: 0.94rem;
}

.form-stack {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.back-row {
  margin-top: 14px;
  text-align: center;
}
</style>
