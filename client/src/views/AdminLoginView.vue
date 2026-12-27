<template>
  <section class="narrow-wrap">
    <div class="card card-pad">
      <h1 class="login-title">{{ recoveryMode ? 'Reset admin password' : 'Parent admin sign in' }}</h1>
      <p class="login-sub">
        {{ recoveryMode ? 'Generate a one-time recovery code in the server logs, then enter it below.' : 'Enter your admin password to manage chores, timers, and settings.' }}
      </p>

      <div v-if="success" class="alert alert-success" role="status">{{ success }}</div>
      <div v-if="error" class="alert alert-error" role="alert">{{ error }}</div>

      <form v-if="!recoveryMode" class="form-stack" @submit.prevent="login">
        <div class="field">
          <label class="field-label" for="admin-password">Admin password</label>
          <input
            id="admin-password"
            v-model="password"
            type="password"
            class="input"
            autocomplete="current-password"
            autofocus
            required
          />
        </div>
        <button id="admin-login-submit" type="submit" class="btn btn-primary btn-lg btn-block" :disabled="loading">
          {{ loading ? 'Signing in…' : 'Sign in' }}
        </button>
        <button type="button" class="btn btn-ghost btn-block" :disabled="loading" @click="startRecovery">
          Forgot admin password?
        </button>
      </form>

      <form v-else class="form-stack" @submit.prevent="resetPassword">
        <div v-if="recoveryRequested" class="alert alert-info">
          <div>
            A recovery code was printed to your server logs (<code>docker compose logs routioneer</code>). It expires in 10 minutes.
          </div>
        </div>

        <template v-if="recoveryRequested">
          <div class="field">
            <label class="field-label" for="recovery-code">Recovery code</label>
            <input id="recovery-code" v-model="recovery.code" type="text" class="input" autocomplete="one-time-code" autofocus required />
          </div>
          <div class="field">
            <label class="field-label" for="recovery-new-pass">New admin password</label>
            <input id="recovery-new-pass" v-model="recovery.password" type="password" class="input" autocomplete="new-password" minlength="8" required />
          </div>
          <div class="field">
            <label class="field-label" for="recovery-confirm-pass">Confirm new password</label>
            <input id="recovery-confirm-pass" v-model="recovery.confirmPassword" type="password" class="input" autocomplete="new-password" minlength="8" required />
          </div>
          <button type="submit" class="btn btn-primary btn-lg btn-block" :disabled="loading">
            {{ loading ? 'Resetting…' : 'Reset password' }}
          </button>
          <button type="button" class="btn btn-secondary btn-block" :disabled="loading" @click="requestRecovery">
            Send a new code to logs
          </button>
        </template>

        <button v-else type="button" class="btn btn-primary btn-lg btn-block" :disabled="loading" @click="requestRecovery">
          {{ loading ? 'Sending…' : 'Send recovery code to server logs' }}
        </button>

        <button type="button" class="btn btn-ghost btn-block" :disabled="loading" @click="cancelRecovery">
          Back to sign in
        </button>
      </form>
    </div>

    <div class="back-row">
      <router-link to="/" class="btn btn-ghost btn-sm">← Back home</router-link>
    </div>
  </section>
</template>

<script setup>
import { inject, reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import { api } from '../lib/api.js'

const router = useRouter()
const socket = inject('socket')
const password = ref('')
const loading = ref(false)
const error = ref('')
const success = ref('')
const recoveryMode = ref(false)
const recoveryRequested = ref(false)
const recovery = reactive({ code: '', password: '', confirmPassword: '' })

async function login() {
  loading.value = true
  error.value = ''
  success.value = ''
  try {
    await api('/admin/login', { method: 'POST', body: { password: password.value } })
    socket.disconnect().connect()
    await router.replace('/admin')
  } catch (exception) {
    error.value = exception.message
  } finally {
    loading.value = false
  }
}

function startRecovery() {
  recoveryMode.value = true
  error.value = ''
  success.value = ''
}

function cancelRecovery() {
  recoveryMode.value = false
  recoveryRequested.value = false
  recovery.code = ''
  recovery.password = ''
  recovery.confirmPassword = ''
  error.value = ''
}

async function requestRecovery() {
  loading.value = true
  error.value = ''
  try {
    await api('/admin/recovery/request', { method: 'POST' })
    recoveryRequested.value = true
    recovery.code = ''
  } catch (exception) {
    error.value = exception.message
  } finally {
    loading.value = false
  }
}

async function resetPassword() {
  error.value = ''
  success.value = ''
  if (recovery.password !== recovery.confirmPassword) {
    error.value = 'The new passwords do not match.'
    return
  }
  loading.value = true
  try {
    await api('/admin/recovery/reset', { method: 'POST', body: { code: recovery.code, password: recovery.password } })
    cancelRecovery()
    success.value = 'Admin password reset. Sign in with your new password.'
    password.value = ''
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
  gap: 14px;
}

.back-row {
  margin-top: 14px;
  text-align: center;
}

code {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 0.86em;
}
</style>
