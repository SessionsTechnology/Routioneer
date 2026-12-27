<template>
  <section v-if="ready" class="settings-page">
    <AdminNav :active="tab" />

    <!-- PEOPLE TAB -->
    <section v-if="tab === 'users'" class="card card-pad stack">
      <div class="block-head">
        <div>
          <h1>People</h1>
          <p class="muted">PINs are optional and can contain up to 20 digits. Checkout and disabled switches save right away.</p>
        </div>
      </div>

      <form class="quick-add" @submit.prevent="createUserNow">
        <input
          id="new-user-name"
          aria-label="Person’s name"
          v-model="newUser.name"
          type="text"
          class="input"
          placeholder="Name (e.g. Alex)"
          required
        />
        <input
          id="new-user-pin"
          aria-label="PIN (optional)"
          pattern="[0-9]{0,20}"
          title="Use up to 20 digits."
          v-model="newUser.pin"
          type="password"
          inputmode="numeric"
          class="input input-pin"
          placeholder="PIN (optional)"
        />
        <label class="check-label">
          <input v-model="newUser.checkoutEnabled" type="checkbox" />
          Can borrow items
        </label>
        <button id="new-user-submit" type="submit" class="btn btn-primary" :disabled="creatingUser">
          {{ creatingUser ? 'Adding…' : 'Add person' }}
        </button>
      </form>

      <div v-if="users.length" class="entry-list">
        <div v-for="user in users" :key="user.id" class="entry-card">
          <div class="user-grid">
            <div class="field">
              <label class="field-label" :for="`user-name-${user.id}`">Name</label>
              <input :id="`user-name-${user.id}`" v-model="user.name" :disabled="isEntryBusy(user)" type="text" class="input input--sm" />
            </div>
            <div class="field">
              <label class="field-label" :for="`user-pin-${user.id}`">{{ user.hasPin ? 'New PIN (optional)' : 'PIN (optional)' }}</label>
              <input :id="`user-pin-${user.id}`" v-model="user.pin" :disabled="isEntryBusy(user)" type="password" inputmode="numeric" class="input input--sm" :placeholder="user.hasPin ? 'PIN set' : 'No PIN'" />
            </div>
          </div>

          <div class="entry-controls">
            <div class="toggles">
              <label class="check-label">
                <input
                  type="checkbox"
                  :checked="user.checkoutEnabled"
                  :disabled="isEntryBusy(user)"
                  @change="saveToggle('users', user, 'checkoutEnabled', $event.target.checked)"
                />
                Checkout access
              </label>
              <label class="check-label">
                <input
                  type="checkbox"
                  :checked="user.disabled"
                  :disabled="isEntryBusy(user)"
                  @change="saveToggle('users', user, 'disabled', $event.target.checked)"
                />
                Disabled
              </label>
            </div>

            <div class="entry-actions">
              <span v-if="isEntryDirty('users', user)" class="tag tag-amber">Unsaved</span>
              <button v-if="user.hasPin" type="button" class="btn btn-ghost btn-sm" :disabled="isEntryBusy(user)" @click="clearUserPin(user)">
                Remove PIN
              </button>
              <button type="button" class="btn btn-sm" :class="isEntryDirty('users', user) ? 'btn-primary' : 'btn-secondary'" :disabled="isEntryBusy(user)" @click="saveEntry('users', user)">
                Save
              </button>
              <button type="button" class="btn btn-danger-soft btn-sm" :disabled="isEntryBusy(user)" @click="requestRemove('users', user)">
                Delete
              </button>
            </div>
          </div>
        </div>
      </div>

      <div v-else class="empty-box">No people added yet.</div>
    </section>

    <!-- ITEMS TAB -->
    <section v-if="tab === 'items'" class="card card-pad stack">
      <div class="block-head">
        <div>
          <h1>Shared items</h1>
          <p class="muted">Devices or items people can check out. Leave assignees unchecked so everyone can borrow the item.</p>
        </div>
      </div>

      <form class="quick-add-block" @submit.prevent="createItemNow">
        <div class="quick-add">
          <input
            id="new-item-name"
            v-model="newItem.name"
            type="text"
            class="input"
            placeholder="Item name (e.g. Living Room iPad)"
            required
          />
          <input
            id="new-item-desc"
            v-model="newItem.description"
            type="text"
            class="input"
            placeholder="Short note (optional)"
          />
          <button id="new-item-submit" type="submit" class="btn btn-primary" :disabled="creatingItem">
            {{ creatingItem ? 'Adding…' : 'Add item' }}
          </button>
        </div>
        <div class="quick-add-options">
          <label class="check-label">
            <input v-model="newItem.isTimed" type="checkbox" />
            Counts toward daily time
          </label>
          <div v-if="assignableUsers.length" class="assignee-picker">
            <span class="subtle">Limit to:</span>
            <label v-for="u in assignableUsers" :key="u.id" class="check-label">
              <input v-model="newItem.assignedUserIds" type="checkbox" :value="u.id" />
              {{ u.name }}
            </label>
          </div>
        </div>
      </form>

      <div v-if="items.length" class="entry-list">
        <div v-for="item in items" :key="item.id" class="entry-card">
          <div class="user-grid">
            <div class="field">
              <label class="field-label" :for="`item-name-${item.id}`">Item name</label>
              <input :id="`item-name-${item.id}`" v-model="item.name" :disabled="isEntryBusy(item)" type="text" class="input input--sm" />
            </div>
            <div class="field">
              <label class="field-label" :for="`item-desc-${item.id}`">Note</label>
              <input :id="`item-desc-${item.id}`" v-model="item.description" :disabled="isEntryBusy(item)" type="text" class="input input--sm" placeholder="Optional" />
            </div>
          </div>

          <div v-if="assignableUsersFor(item).length" class="assignee-picker">
            <span class="subtle">Who can borrow (none = everyone):</span>
            <label v-for="u in assignableUsersFor(item)" :key="u.id" class="check-label">
              <input v-model="item.assignedUserIds" type="checkbox" :value="u.id" :disabled="isEntryBusy(item)" />
              {{ u.name }}<template v-if="u.disabled"> (disabled)</template>
            </label>
          </div>

          <div class="entry-controls">
            <div class="toggles">
              <label class="check-label">
                <input
                  type="checkbox"
                  :checked="item.isTimed"
                  :disabled="isEntryBusy(item)"
                  @change="saveToggle('items', item, 'isTimed', $event.target.checked)"
                />
                Uses daily time
              </label>
              <label class="check-label">
                <input
                  type="checkbox"
                  :checked="item.disabled"
                  :disabled="isEntryBusy(item)"
                  @change="saveToggle('items', item, 'disabled', $event.target.checked)"
                />
                Disabled
              </label>
            </div>
            <div class="entry-actions">
              <span v-if="isEntryDirty('items', item)" class="tag tag-amber">Unsaved</span>
              <button type="button" class="btn btn-sm" :class="isEntryDirty('items', item) ? 'btn-primary' : 'btn-secondary'" :disabled="isEntryBusy(item)" @click="saveEntry('items', item)">
                Save
              </button>
              <button type="button" class="btn btn-danger-soft btn-sm" :disabled="isEntryBusy(item)" @click="requestRemove('items', item)">
                Delete
              </button>
            </div>
          </div>
        </div>
      </div>

      <div v-else class="empty-box">No items added yet.</div>
    </section>

    <!-- CHORES TAB -->
    <section v-if="tab === 'chores'" class="card card-pad stack">
      <div class="block-head">
        <div>
          <h1>Chores &amp; rewards</h1>
          <p class="muted">Active chores must be approved before assigned people can check out items. Approved chores add reward minutes.</p>
        </div>
      </div>

      <form class="quick-add-block" @submit.prevent="createChoreNow">
        <div class="quick-add">
          <input
            id="new-chore-title"
            v-model="newChore.title"
            type="text"
            class="input"
            placeholder="Chore title (e.g. Unload dishwasher)"
            required
          />
          <input
            id="new-chore-desc"
            v-model="newChore.description"
            type="text"
            class="input"
            placeholder="Details (optional)"
          />
          <button id="new-chore-submit" type="submit" class="btn btn-primary" :disabled="creatingChore">
            {{ creatingChore ? 'Adding…' : 'Add chore' }}
          </button>
        </div>
        <div class="quick-add-options">
          <label class="inline-field">
            <span class="subtle">Reward</span>
            <input v-model.number="newChore.rewardMinutes" type="number" min="0" max="1440" class="input input--sm input-min" />
            <span class="subtle">min</span>
          </label>
          <label class="inline-field">
            <span class="subtle">Repeats</span>
            <select v-model="newChore.recurrence" class="select select--sm">
              <option value="once">One time</option>
              <option value="daily">Daily</option>
              <option value="weekly">Weekly</option>
            </select>
          </label>
          <div v-if="assignableUsers.length" class="assignee-picker">
            <span class="subtle">Assigned to (none = everyone):</span>
            <label v-for="u in assignableUsers" :key="u.id" class="check-label">
              <input v-model="newChore.assignedUserIds" type="checkbox" :value="u.id" />
              {{ u.name }}
            </label>
          </div>
        </div>
      </form>

      <div v-if="chores.length" class="entry-list">
        <div v-for="chore in chores" :key="chore.id" class="entry-card">
          <div class="chore-grid">
            <div class="field">
              <label class="field-label" :for="`chore-title-${chore.id}`">Chore</label>
              <input :id="`chore-title-${chore.id}`" v-model="chore.title" :disabled="isEntryBusy(chore)" type="text" class="input input--sm" />
            </div>
            <div class="field">
              <label class="field-label" :for="`chore-desc-${chore.id}`">Details</label>
              <input :id="`chore-desc-${chore.id}`" v-model="chore.description" :disabled="isEntryBusy(chore)" type="text" class="input input--sm" placeholder="Optional" />
            </div>
            <div class="field">
              <label class="field-label" :for="`chore-reward-${chore.id}`">Reward (min)</label>
              <input :id="`chore-reward-${chore.id}`" v-model.number="chore.rewardMinutes" :disabled="isEntryBusy(chore)" type="number" min="0" max="1440" class="input input--sm" />
            </div>
            <div class="field">
              <label class="field-label" :for="`chore-recurrence-${chore.id}`">Repeats</label>
              <select :id="`chore-recurrence-${chore.id}`" v-model="chore.recurrence" :disabled="isEntryBusy(chore)" class="select select--sm">
                <option value="once">One time</option>
                <option value="daily">Daily</option>
                <option value="weekly">Weekly</option>
              </select>
            </div>
          </div>

          <div v-if="assignableUsersFor(chore).length" class="assignee-picker">
            <span class="subtle">Assigned to (none = everyone):</span>
            <label v-for="u in assignableUsersFor(chore)" :key="u.id" class="check-label">
              <input v-model="chore.assignedUserIds" type="checkbox" :value="u.id" :disabled="isEntryBusy(chore)" />
              {{ u.name }}<template v-if="u.disabled"> (disabled)</template>
            </label>
          </div>

          <div class="entry-controls">
            <label class="check-label">
              <input
                type="checkbox"
                :checked="chore.disabled"
                :disabled="isEntryBusy(chore)"
                @change="saveToggle('chores', chore, 'disabled', $event.target.checked)"
              />
              Turned off
            </label>
            <div class="entry-actions">
              <span v-if="isEntryDirty('chores', chore)" class="tag tag-amber">Unsaved</span>
              <button type="button" class="btn btn-sm" :class="isEntryDirty('chores', chore) ? 'btn-primary' : 'btn-secondary'" :disabled="isEntryBusy(chore)" @click="saveEntry('chores', chore)">
                Save
              </button>
              <button type="button" class="btn btn-danger-soft btn-sm" :disabled="isEntryBusy(chore)" @click="requestRemove('chores', chore)">
                Delete
              </button>
            </div>
          </div>
        </div>
      </div>

      <div v-else class="empty-box">No chores added yet.</div>
    </section>

    <!-- SCHEDULE & GENERAL TAB -->
    <section v-if="tab === 'general'" class="card card-pad stack">
      <div class="block-head">
        <div>
          <h1>Schedule &amp; general settings</h1>
          <p class="muted">Configure daily time limits, household name, kiosk message, and passwords.</p>
        </div>
      </div>

      <div class="general-grid">
        <div class="field">
          <label class="field-label" for="set-app-name">Household or board name</label>
          <input id="set-app-name" v-model="settings.applicationName" :disabled="saving" type="text" class="input" />
        </div>

        <div class="field">
          <label class="field-label" for="set-timezone">Time zone</label>
          <select id="set-timezone" v-model="settings.timeZone" :disabled="saving" class="select">
            <option v-for="zone in timeZones" :key="zone" :value="zone">{{ zone }}</option>
          </select>
        </div>
      </div>

      <div class="toggle-banner">
        <div>
          <strong>Dark mode</strong>
          <p class="field-hint">Applies to every open screen right away.</p>
        </div>
        <label class="check-label">
          <input
            type="checkbox"
            :checked="settings.darkMode"
            :disabled="saving || savingDarkMode || hasEntryOperations"
            @change="saveDarkMode($event.target.checked)"
          />
          Enable dark mode
        </label>
      </div>

      <div class="sub-block">
        <div class="block-head">
          <div>
            <h2 class="section-title">Daily timed-device allowance</h2>
            <p class="field-hint">
              Allowances reset at midnight in your selected time zone. To apply a new limit to someone today,
              choose <strong>Default</strong> on their Overview card. This replaces their remaining time.
            </p>
          </div>
          <div class="quick-copy">
            <button type="button" class="btn btn-ghost btn-sm" @click="copyMondayToWeekdays">Copy Mon to Mon–Fri</button>
            <button type="button" class="btn btn-ghost btn-sm" @click="copyMondayToAll">Copy Mon to all</button>
          </div>
        </div>

        <div class="days-grid">
          <div v-for="day in weekdays" :key="day" class="day-cell">
            <label :for="`day-${day}`" class="field-label">{{ day }}</label>
            <div class="inline-field">
              <input
                :id="`day-${day}`"
                v-model.number="settings.dailyTimeMinutes[day]"
                :disabled="saving"
                type="number"
                min="0"
                max="1440"
                class="input input--sm"
              />
              <span class="subtle">min</span>
            </div>
          </div>
        </div>
      </div>

      <div class="sub-block">
        <h2 class="section-title">Kiosk display</h2>
        <div class="general-grid">
          <div class="field">
            <label class="field-label" for="set-kiosk-msg">Household note (optional)</label>
            <textarea
              id="set-kiosk-msg"
              v-model="settings.kioskMessage"
              :disabled="saving"
              maxlength="500"
              class="textarea"
              placeholder="e.g. Homework and backpacks first, please."
            />
          </div>
          <div class="field">
            <label class="field-label" for="set-kiosk-timeout">Return idle profile to board after (seconds)</label>
            <input
              id="set-kiosk-timeout"
              v-model.number="settings.kioskTimeoutSeconds"
              :disabled="saving"
              type="number"
              min="5"
              max="3600"
              class="input"
            />
            <p class="field-hint">Between 5 and 3600 seconds.</p>
          </div>
        </div>
      </div>

      <div class="sub-block">
        <div class="block-head">
          <div>
            <h2 class="section-title">Passwords</h2>
            <p class="field-hint">Family board password is optional on a private network, recommended if exposed to the internet.</p>
          </div>
          <span class="tag" :class="settings.familySpaceProtected ? 'tag-green' : 'tag-amber'">
            Family board: {{ settings.familySpaceProtected ? 'Protected' : 'Public' }}
          </span>
        </div>

        <div class="general-grid">
          <div class="field">
            <label class="field-label" for="set-admin-pass">New admin password</label>
            <input
              id="set-admin-pass"
              v-model="settings.password"
              :disabled="saving"
              type="password"
              autocomplete="new-password"
              class="input"
              placeholder="Leave blank to keep current"
            />
          </div>
          <div class="field">
            <label class="field-label" for="set-family-pass">
              {{ settings.familySpaceProtected ? 'New family board password' : 'Family board password' }}
            </label>
            <input
              id="set-family-pass"
              v-model="settings.familyPassword"
              :disabled="saving || settings.clearFamilyPassword"
              type="password"
              autocomplete="new-password"
              class="input"
              placeholder="At least 8 characters"
            />
            <label v-if="settings.familySpaceProtected" class="check-label" style="margin-top: 6px">
              <input v-model="settings.clearFamilyPassword" :disabled="saving" type="checkbox" />
              Remove family board password (make public)
            </label>
          </div>
        </div>
      </div>

      <div>
        <button
          id="save-general-btn"
          type="button"
          class="btn btn-primary btn-lg"
          :disabled="saving || savingDarkMode || hasEntryOperations"
          @click="saveSettings"
        >
          {{ saving ? 'Saving…' : 'Save settings' }}
        </button>
      </div>
    </section>

    <!-- BACKUP TAB -->
    <section v-if="tab === 'data'" class="backup-grid">
      <div class="card card-pad stack">
        <h2 class="section-title">Download backup</h2>
        <p class="muted">Download household settings, people, items, checkouts, chores, and activity. Keep the file private. It contains member PIN hashes.</p>
        <div>
          <a href="/api/admin/export" class="btn btn-primary">Download JSON backup</a>
        </div>
      </div>

      <div class="card card-pad stack">
        <h2 class="section-title">Restore backup</h2>
        <p class="muted">Restore a Routioneer JSON backup up to 16 MiB. Your current admin and family board passwords stay in place.</p>
        <label for="backup-file" class="field-label">JSON backup</label>
        <input
          id="backup-file"
          ref="backupInput"
          type="file"
          accept="application/json,.json"
          class="input"
          :disabled="saving || hasEntryOperations || readingBackup"
          @change="onFileSelect"
        />
        <div>
          <button
            type="button"
            class="btn btn-danger-soft"
            :disabled="!backupFile || readingBackup || saving || hasEntryOperations || savingDarkMode"
            @click="previewRestore"
          >
            {{ readingBackup ? 'Reading…' : saving ? 'Restoring…' : 'Preview backup' }}
          </button>
        </div>
      </div>
    </section>

    <!-- Delete confirmation modal -->
    <div v-if="deleteTarget" class="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="delete-modal-title" @click.self="closeDeleteDialog">
      <div class="modal-panel">
        <h2 id="delete-modal-title" class="modal-title">Delete {{ deleteType }}?</h2>
        <p class="muted">Delete “{{ deleteName }}”? This cannot be undone.</p>
        <div class="modal-foot">
          <button type="button" class="btn btn-ghost" :disabled="deleteBusy" @click="closeDeleteDialog">Cancel</button>
          <button type="button" class="btn btn-danger" :disabled="deleteBusy" @click="confirmRemove">
            {{ deleteBusy ? 'Deleting…' : 'Delete' }}
          </button>
        </div>
      </div>
    </div>

    <!-- Restore backup confirmation modal -->
    <dialog v-if="restorePreview" ref="restoreDialog" class="modal-panel restore-panel" aria-labelledby="restore-modal-title" @cancel.prevent="closeRestoreDialog">
      <h2 id="restore-modal-title" class="modal-title">Restore this backup?</h2>
      <p class="muted">
        <strong>{{ backupFile.name }}</strong> will replace the data and settings for <strong>{{ restorePreview.current.name }}</strong>
        with those from <strong>{{ restorePreview.name }}</strong>.
      </p>
      <table class="restore-counts">
        <thead>
          <tr><th scope="col">Records</th><th scope="col">Current</th><th scope="col">Backup</th></tr>
        </thead>
        <tbody>
          <tr><th scope="row">People</th><td>{{ restorePreview.current.people }}</td><td>{{ restorePreview.people }}</td></tr>
          <tr><th scope="row">Items</th><td>{{ restorePreview.current.items }}</td><td>{{ restorePreview.items }}</td></tr>
          <tr><th scope="row">Chores</th><td>{{ restorePreview.current.chores }}</td><td>{{ restorePreview.chores }}</td></tr>
          <tr><th scope="row">Checkouts</th><td>{{ restorePreview.current.checkouts }}</td><td>{{ restorePreview.checkouts }}</td></tr>
        </tbody>
      </table>
      <p v-if="!restorePreview.people && restorePreview.current.people" class="alert alert-warn">
        This backup has no people. Restoring it will remove all current profiles.
      </p>
      <p class="muted">
        The app will save a copy of your current data to <code>db.json.bak</code> first.
        Your admin and family board passwords will stay in place.
      </p>
      <div class="modal-foot">
        <button type="button" class="btn btn-ghost" autofocus :disabled="saving" @click="closeRestoreDialog">Cancel</button>
        <button type="button" class="btn btn-danger" :disabled="saving" @click="restore">
          {{ saving ? 'Restoring…' : 'Replace current data' }}
        </button>
      </div>
    </dialog>

    <!-- Toasts -->
    <div v-if="toasts.length" class="toast-stack" role="status" aria-live="polite">
      <div
        v-for="t in toasts"
        :key="t.id"
        class="toast"
        :class="t.color === 'error' ? 'toast--error' : 'toast--success'"
      >
        <span>{{ t.text }}</span>
      </div>
    </div>
  </section>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import AdminNav from '../components/AdminNav.vue'
import { api } from '../lib/api.js'
import { readBackupPreview } from '../lib/backup.js'
import { timeZoneOptions } from '../lib/format.js'

const route = useRoute()
const router = useRouter()
const settingsTabs = new Set(['general', 'users', 'items', 'chores', 'data'])
const tab = ref(settingsTabs.has(route.query.tab) ? route.query.tab : 'users')

watch(() => route.query.tab, (next) => {
  if (settingsTabs.has(next)) tab.value = next
})

const ready = ref(false)
const saving = ref(false)
const savingDarkMode = ref(false)
const backupFile = ref(null)
const backupInput = ref(null)
const readingBackup = ref(false)
const restorePreview = shallowRef(null)
const restoreDialog = ref(null)
const weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const guessedZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'

const settings = reactive({
  applicationName: '',
  password: '',
  familyPassword: '',
  clearFamilyPassword: false,
  familySpaceProtected: false,
  timeZone: guessedZone,
  darkMode: false,
  kioskMessage: '',
  kioskTimeoutSeconds: 30,
  dailyTimeMinutes: Object.fromEntries(weekdays.map((day) => [day, 0]))
})

const timeZones = computed(() => timeZoneOptions(settings.timeZone))
const users = ref([])
const items = ref([])
const chores = ref([])
const toasts = ref([])
const entryOperations = reactive(new Map())
const savedSnapshots = reactive(new Map())
const deleteTarget = ref(null)

const newUser = reactive({ name: '', pin: '', checkoutEnabled: true })
const creatingUser = ref(false)

const newItem = reactive({ name: '', description: '', isTimed: true, assignedUserIds: [] })
const creatingItem = ref(false)

const newChore = reactive({ title: '', description: '', rewardMinutes: 15, recurrence: 'daily', assignedUserIds: [] })
const creatingChore = ref(false)

const assignableUsers = computed(() => users.value.filter((user) => user.id && !user.disabled))
const hasEntryOperations = computed(() => entryOperations.size > 0)
const deleteBusy = computed(() => Boolean(deleteTarget.value && entryOperation(deleteTarget.value.entry) === 'delete'))
const deleteType = computed(() => deleteTarget.value ? entryConfig[deleteTarget.value.kind].singular.toLowerCase() : 'entry')
const deleteName = computed(() => deleteTarget.value?.entry.name || deleteTarget.value?.entry.title || `this ${deleteType.value}`)

function assignableUsersFor(entry) {
  const assigned = new Set(entry.assignedUserIds || [])
  return users.value.filter((user) => user.id && (!user.disabled || assigned.has(user.id)))
}

let nextToastId = 0
function showToast(text, color = 'success') {
  const id = ++nextToastId
  toasts.value.push({ id, text, color })
  window.setTimeout(() => {
    toasts.value = toasts.value.filter((t) => t.id !== id)
  }, 3500)
}

function entryKey(entry) { return entry?.id || entry }
function entryOperation(entry) { return entryOperations.get(entryKey(entry)) || '' }
function isEntryBusy(entry) { return saving.value || Boolean(entryOperation(entry)) }

const entryConfig = {
  users: { singular: 'Person', collection: users },
  items: { singular: 'Item', collection: items },
  chores: { singular: 'Chore', collection: chores }
}

function entrySnapshot(kind, entry) {
  if (kind === 'users') {
    return JSON.stringify({ name: (entry.name || '').trim(), pin: entry.pin || '' })
  }
  if (kind === 'items') {
    return JSON.stringify({
      name: (entry.name || '').trim(),
      description: (entry.description || '').trim(),
      assignedUserIds: [...(entry.assignedUserIds || [])].sort(),
    })
  }
  return JSON.stringify({
    title: (entry.title || '').trim(),
    description: (entry.description || '').trim(),
    rewardMinutes: Number(entry.rewardMinutes) || 0,
    recurrence: entry.recurrence,
    assignedUserIds: [...(entry.assignedUserIds || [])].sort(),
  })
}

function rememberSnapshot(kind, entry) {
  savedSnapshots.set(`${kind}:${entry.id}`, entrySnapshot(kind, entry))
}

function isEntryDirty(kind, entry) {
  const saved = savedSnapshots.get(`${kind}:${entry.id}`)
  return saved !== undefined && saved !== entrySnapshot(kind, entry)
}

function entryPayload(kind, entry) {
  if (kind === 'users') return { name: entry.name, pin: entry.pin || undefined, disabled: entry.disabled, checkoutEnabled: entry.checkoutEnabled }
  if (kind === 'items') return { name: entry.name, description: entry.description, isTimed: entry.isTimed, disabled: entry.disabled, assignedUserIds: entry.assignedUserIds }
  return { title: entry.title, description: entry.description, rewardMinutes: entry.rewardMinutes, recurrence: entry.recurrence, assignedUserIds: entry.assignedUserIds, disabled: entry.disabled }
}

async function load() {
  try {
    const state = await api('/admin/state')
    Object.assign(settings, state.settings, { password: '', familyPassword: '', clearFamilyPassword: false })
    users.value = state.users.map((user) => ({ ...user, pin: '', clearPin: false }))
    items.value = state.items.map((item) => ({ ...item, assignedUserIds: [...(item.assignedUserIds || [])] }))
    chores.value = state.chores.map((chore) => ({ ...chore, assignedUserIds: [...(chore.assignedUserIds || [])] }))
    savedSnapshots.clear()
    for (const user of users.value) rememberSnapshot('users', user)
    for (const item of items.value) rememberSnapshot('items', item)
    for (const chore of chores.value) rememberSnapshot('chores', chore)
  } catch (exception) {
    if (exception.status === 401) return router.replace('/admin/login')
    showToast(exception.message, 'error')
  } finally {
    ready.value = true
  }
}

async function createUserNow() {
  const name = newUser.name.trim()
  if (!name || creatingUser.value) return
  creatingUser.value = true
  try {
    const saved = await api('/admin/users', {
      method: 'POST',
      body: { name, pin: newUser.pin.trim() || undefined, checkoutEnabled: newUser.checkoutEnabled, disabled: false }
    })
    const record = { ...saved, pin: '', clearPin: false }
    users.value.unshift(record)
    rememberSnapshot('users', record)
    newUser.name = ''
    newUser.pin = ''
    newUser.checkoutEnabled = true
    showToast(`Added ${saved.name}.`)
  } catch (exception) {
    showToast(exception.message, 'error')
  } finally {
    creatingUser.value = false
  }
}

async function createItemNow() {
  const name = newItem.name.trim()
  if (!name || creatingItem.value) return
  creatingItem.value = true
  try {
    const saved = await api('/admin/items', {
      method: 'POST',
      body: {
        name,
        description: newItem.description.trim(),
        isTimed: newItem.isTimed,
        disabled: false,
        assignedUserIds: [...newItem.assignedUserIds]
      }
    })
    const record = { ...saved, assignedUserIds: [...(saved.assignedUserIds || [])] }
    items.value.unshift(record)
    rememberSnapshot('items', record)
    newItem.name = ''
    newItem.description = ''
    newItem.isTimed = true
    newItem.assignedUserIds = []
    showToast(`Added ${saved.name}.`)
  } catch (exception) {
    showToast(exception.message, 'error')
  } finally {
    creatingItem.value = false
  }
}

async function createChoreNow() {
  const title = newChore.title.trim()
  if (!title || creatingChore.value) return
  creatingChore.value = true
  try {
    const saved = await api('/admin/chores', {
      method: 'POST',
      body: {
        title,
        description: newChore.description.trim(),
        rewardMinutes: Number(newChore.rewardMinutes) || 0,
        recurrence: newChore.recurrence,
        assignedUserIds: [...newChore.assignedUserIds],
        disabled: false
      }
    })
    const record = { ...saved, assignedUserIds: [...(saved.assignedUserIds || [])] }
    chores.value.unshift(record)
    rememberSnapshot('chores', record)
    newChore.title = ''
    newChore.description = ''
    newChore.rewardMinutes = 15
    newChore.recurrence = 'daily'
    newChore.assignedUserIds = []
    showToast(`Added “${saved.title}”.`)
  } catch (exception) {
    showToast(exception.message, 'error')
  } finally {
    creatingChore.value = false
  }
}

async function saveEntry(kind, entry) {
  if (isEntryBusy(entry)) return
  const config = entryConfig[kind]
  const key = entryKey(entry)
  entryOperations.set(key, 'save')
  try {
    const saved = await api(`/admin/${kind}/${entry.id}`, { method: 'PATCH', body: entryPayload(kind, entry) })
    Object.assign(entry, saved)
    if (kind === 'users') Object.assign(entry, { pin: '', clearPin: false })
    if (kind === 'items' || kind === 'chores') entry.assignedUserIds = [...(saved.assignedUserIds || [])]
    rememberSnapshot(kind, entry)
    showToast(`${config.singular} saved.`)
  } catch (exception) {
    showToast(exception.message, 'error')
  } finally {
    entryOperations.delete(key)
  }
}

async function saveToggle(kind, entry, field, value) {
  if (isEntryBusy(entry)) return
  const previous = entry[field]
  const key = entryKey(entry)
  entry[field] = value
  entryOperations.set(key, `toggle-${field}`)
  try {
    await api(`/admin/${kind}/${entry.id}`, { method: 'PATCH', body: { [field]: value } })
    showToast(`${entryConfig[kind].singular} updated.`)
  } catch (exception) {
    entry[field] = previous
    showToast(exception.message, 'error')
  } finally {
    entryOperations.delete(key)
  }
}

async function clearUserPin(user) {
  if (!user.id || isEntryBusy(user)) return
  const key = entryKey(user)
  entryOperations.set(key, 'pin')
  try {
    await api(`/admin/users/${user.id}`, { method: 'PATCH', body: { clearPin: true } })
    Object.assign(user, { hasPin: false, pin: '', clearPin: false })
    rememberSnapshot('users', user)
    showToast('PIN removed.')
  } catch (exception) {
    showToast(exception.message, 'error')
  } finally {
    entryOperations.delete(key)
  }
}

function requestRemove(kind, entry) {
  deleteTarget.value = { kind, entry }
}

function closeDeleteDialog() {
  if (!deleteBusy.value) deleteTarget.value = null
}

function closeRestoreDialog() {
  if (saving.value) return
  restoreDialog.value?.close()
  restorePreview.value = null
}

async function confirmRemove() {
  const target = deleteTarget.value
  if (!target || isEntryBusy(target.entry)) return
  const config = entryConfig[target.kind]
  const key = entryKey(target.entry)
  entryOperations.set(key, 'delete')
  try {
    await api(`/admin/${target.kind}/${target.entry.id}`, { method: 'DELETE' })
    const idx = config.collection.value.indexOf(target.entry)
    if (idx >= 0) config.collection.value.splice(idx, 1)
    savedSnapshots.delete(`${target.kind}:${target.entry.id}`)
    deleteTarget.value = null
    showToast(`${config.singular} deleted.`)
  } catch (exception) {
    showToast(exception.message, 'error')
  } finally {
    entryOperations.delete(key)
  }
}

function copyMondayToWeekdays() {
  const value = Number(settings.dailyTimeMinutes.Monday) || 0
  for (const day of ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday']) {
    settings.dailyTimeMinutes[day] = value
  }
}

function copyMondayToAll() {
  const value = Number(settings.dailyTimeMinutes.Monday) || 0
  for (const day of weekdays) {
    settings.dailyTimeMinutes[day] = value
  }
}

async function saveDarkMode(value) {
  if (saving.value || savingDarkMode.value || hasEntryOperations.value) return
  const previous = settings.darkMode
  settings.darkMode = value
  savingDarkMode.value = true
  try {
    await api('/admin/settings', { method: 'PATCH', body: { darkMode: value } })
    showToast(`Dark mode turned ${value ? 'on' : 'off'}.`)
  } catch (exception) {
    settings.darkMode = previous
    showToast(exception.message, 'error')
  } finally {
    savingDarkMode.value = false
  }
}

async function saveSettings() {
  if (savingDarkMode.value || hasEntryOperations.value) return
  saving.value = true
  try {
    const saved = await api('/admin/settings', { method: 'PATCH', body: settings })
    Object.assign(settings, saved, { password: '', familyPassword: '', clearFamilyPassword: false })
    showToast('Settings saved.')
  } catch (exception) {
    showToast(exception.message, 'error')
  } finally {
    saving.value = false
  }
}

function onFileSelect(event) {
  closeRestoreDialog()
  backupFile.value = event.target.files?.[0] || null
}

async function previewRestore() {
  const file = backupFile.value
  if (!file || readingBackup.value || saving.value) return
  readingBackup.value = true
  try {
    const preview = await readBackupPreview(file)
    const state = await api('/admin/state')
    if (backupFile.value !== file || tab.value !== 'data') return
    const current = {
      name: state.settings.applicationName,
      people: state.users.length,
      items: state.items.length,
      chores: state.chores.length,
      checkouts: state.users.filter((user) => user.checkout).length,
    }
    restorePreview.value = { ...preview, current }
    await nextTick()
    restoreDialog.value?.showModal()
  } catch (exception) {
    showToast(exception.message, 'error')
  } finally {
    readingBackup.value = false
  }
}

async function restore() {
  if (!restorePreview.value || saving.value || hasEntryOperations.value || savingDarkMode.value) return
  saving.value = true
  try {
    await api('/admin/import', { method: 'POST', body: restorePreview.value.data })
    restoreDialog.value?.close()
    restorePreview.value = null
    backupFile.value = null
    if (backupInput.value) backupInput.value.value = ''
    await load()
    showToast('Backup restored.')
  } catch (exception) {
    restoreDialog.value?.close()
    restorePreview.value = null
    showToast(exception.message, 'error')
  } finally {
    saving.value = false
  }
}

function handleKeydown(event) {
  if (event.key !== 'Escape') return
  if (restorePreview.value) closeRestoreDialog()
  else if (deleteTarget.value) closeDeleteDialog()
}

onMounted(() => {
  load()
  window.addEventListener('keydown', handleKeydown)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleKeydown)
})
</script>

<style scoped>
.stack {
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.block-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px;
}

.block-head h1 {
  margin: 0 0 4px;
  font-size: 1.45rem;
  font-weight: 700;
}

.block-head p {
  margin: 0;
  font-size: 0.92rem;
}

.quick-add {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}

.quick-add > .input {
  flex: 1 1 180px;
}

.input-pin {
  max-width: 150px;
}

.input-min {
  width: 78px;
  text-align: center;
}

.quick-add-block {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 16px;
  border-radius: var(--radius-md);
  background: var(--surface-subtle);
}

.quick-add-options {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 16px;
}

.inline-field {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 0.9rem;
}

.assignee-picker {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
  font-size: 0.88rem;
}

.entry-list {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.entry-card {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 16px;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--surface-hover);
}

.user-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}

.chore-grid {
  display: grid;
  grid-template-columns: 1.3fr 1.3fr 0.7fr 0.8fr;
  gap: 10px;
}

.entry-controls {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
  padding-top: 10px;
  border-top: 1px solid var(--border);
}

.toggles,
.entry-actions,
.quick-copy {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
}

.entry-actions {
  gap: 6px;
}

.general-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px;
}

.toggle-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
  padding: 14px 16px;
  border-radius: var(--radius-md);
  background: var(--surface-subtle);
}

.sub-block {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding-top: 18px;
  border-top: 1px solid var(--border);
}

.days-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(130px, 1fr));
  gap: 12px;
}

.day-cell {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--surface-hover);
}

.backup-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 18px;
}

.modal-title {
  margin: 0 0 8px;
  font-size: 1.25rem;
}

.modal-foot {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 18px;
}

.restore-panel {
  width: calc(100% - 32px);
  margin: auto;
  color: var(--text);
  overflow-wrap: anywhere;
}

.restore-panel::backdrop {
  background: rgba(20, 18, 16, 0.5);
}

.restore-counts {
  width: 100%;
  margin: 16px 0;
  border-collapse: collapse;
  font-size: 0.9rem;
  text-align: right;
  font-variant-numeric: tabular-nums;
}

.restore-counts :is(th, td) {
  padding: 6px 4px;
  border-bottom: 1px solid var(--border);
  text-align: inherit;
}

.restore-counts th:first-child {
  text-align: left;
}

.restore-counts tbody th {
  font-weight: 500;
}

@media (max-width: 720px) {
  .user-grid,
  .chore-grid,
  .general-grid,
  .backup-grid {
    grid-template-columns: 1fr;
  }

  .input-pin {
    max-width: none;
  }
}
</style>
