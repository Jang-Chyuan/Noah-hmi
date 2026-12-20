<script setup>
import { onMounted, ref } from 'vue'
import Dual from './Dual.vue'
import App from './App.vue'

const username = ref(null)
const production = ref(false)
async function enter(name) {
  if (name) {
    const response=await fetch('/api/settings')
    if (!response.ok) throw Error('無法取得運作模式')
    production.value=(await response.json()).mode==='production'
    if(production.value) openDual()
  }
  username.value=name
}
const direction = ref(['#/dual','#/dual/history'].includes(location.hash) ? 'dual' : null)
function home() {
  direction.value = null
  history.replaceState(null, '', location.pathname + location.search)
}
function openDual() {
  direction.value = 'dual'
  history.replaceState(null, '', '#/dual')
}
const directions = [
  ['inbound', '運輸車 → 儲存槽', '進料'],
  ['outbound', '儲存槽 → 運輸車', '卸料']
]
const account = ref('')
const password = ref('')
const busy = ref(true)
const error = ref('')

onMounted(async () => {
  try {
    const response = await fetch('/api/session')
    if (!response.ok) throw new Error('無法連線到登入服務')
    await enter((await response.json()).username)
  } catch {
    error.value = '無法連線到登入服務'
  } finally {
    busy.value = false
  }
})

async function login() {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    const response = await fetch('/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: account.value.trim(), password: password.value })
    })
    const result = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(result.error || '登入失敗')
    await enter(result.username)
  } catch (problem) {
    error.value = problem.message
  } finally {
    password.value = ''
    busy.value = false
  }
}

async function logout() {
  if (busy.value) return
  busy.value = true
  try {
    const response = await fetch('/api/logout', { method: 'POST' })
    if (!response.ok) throw new Error('登出失敗，請重試')
    username.value = null
    home()
    error.value = ''
  } catch (problem) {
    error.value = problem.message
  } finally {
    busy.value = false
  }
}

function sessionEnded() {
  username.value = null
  direction.value = null
  error.value = '登入已逾時，請重新登入'
}
</script>

<template>
  <Dual v-if="username && direction === 'dual'" :username="username" @home="home" @logout="logout" @session-ended="sessionEnded" />
  <App v-else-if="username && direction" :key="direction" :username="username" :direction="direction"
    @change-direction="direction = null" @logout="logout" @session-ended="sessionEnded" />
  <main v-else-if="username" class="login">
    <section class="login-panel direction-panel">
      <h1>NaOH 液鹼輸送控制系統</h1>
      <h2>選擇輸送方向</h2>
      <button v-for="[key, path, label] in (production ? [] : directions)" :key="key" class="direction-choice" type="button" @click="direction = key">
        <strong>{{ path }}</strong>
        <span>{{ label }}</span>
      </button>
      <button class="direction-choice dual-choice" type="button" @click="openDual">
        <strong>運輸車 → 儲存槽 → 運輸車</strong>
        <span>雙向輸送　進料與卸料可同時操作</span>
      </button>
      <button class="logout" type="button" @click="logout">{{ username }} 登出</button>
    </section>
  </main>
  <main v-else class="login">
    <form class="login-panel" @submit.prevent="login">
      <h1>NaOH 液鹼輸送控制系統</h1>
      <h2>管理者登入</h2>
      <label>帳號
        <input v-model="account" name="username" autocomplete="username" autocapitalize="none" maxlength="100" required>
      </label>
      <label>密碼
        <input v-model="password" name="password" type="password" autocomplete="current-password" maxlength="256" required>
      </label>
      <p v-if="error" class="error" role="alert">{{ error }}</p>
      <button type="submit" :disabled="busy">{{ busy ? '處理中…' : '登入' }}</button>
    </form>
  </main>
  <p v-if="username && error" class="error login-notice" role="alert">{{ error }}</p>
</template>
