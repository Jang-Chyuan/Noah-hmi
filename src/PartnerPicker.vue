<script setup>
import { partnerKey } from './partner.js'
import { computed, onMounted, ref } from 'vue'

const props = defineProps({ directory: String, label: String, username: String, inline: Boolean, locked: Boolean })
const emit = defineEmits(['session-ended'])
const storageKey = partnerKey(props.username,props.directory)
const selected = ref(Number(sessionStorage.getItem(storageKey)))
const contacts = ref([])
const search = ref('')
const panel = ref(null)
const input = ref(null)
const busy = ref(false)
const error = ref('')
const current = computed(() => contacts.value.find(c => c.id === selected.value))
const matches = computed(() => {
  const term = search.value.trim().toLowerCase()
  return contacts.value.filter(c => [c.name,c.phone,c.address].some(v => v.toLowerCase().includes(term)))
})

async function load() {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    const response = await fetch('/api/' + props.directory)
    if (response.status === 401) return emit('session-ended')
    if (!response.ok) throw Error()
    contacts.value = await response.json()
  } catch {
    error.value = '無法載入名單，請重試。'
  } finally {
    busy.value = false
  }
}
function open() {
  search.value = ''
  panel.value.showPopover()
  input.value.focus()
  load()
}
function select(row) {
  if (props.locked) return
  selected.value = row?.id ?? 0
  if (row) sessionStorage.setItem(storageKey, String(row.id))
  else sessionStorage.removeItem(storageKey)
  panel.value.hidePopover()
}
onMounted(() => { if (selected.value) load() })
</script>

<template>
  <button type="button" class="partner" :class="[directory,{inline}]" :disabled="locked" aria-haspopup="dialog"
    :title="current ? label+'：'+current.name : '選擇'+label" @click="open">
    <span>{{ label }} ▾</span><strong v-if="current">{{ current.name }}</strong>
  </button>
  <section ref="panel" class="picker" popover="auto" role="dialog" :aria-label="'選擇'+label">
    <div class="bar">
      <h2>選擇{{ label }}</h2>
      <button v-if="selected" type="button" @click="select(null)">清除選擇</button>
      <button type="button" @click="panel.hidePopover()">關閉</button>
    </div>
    <input ref="input" v-model="search" type="search" :aria-label="'搜尋'+label" placeholder="搜尋名稱、電話或地址">
    <div class="list">
      <p v-if="busy">載入中…</p>
      <p v-else-if="error" class="warning">{{ error }} <button @click="load">重試</button></p>
      <p v-else-if="!contacts.length">尚無{{ label }}資料，請到「設定 → SQLite → {{ label }}」新增。</p>
      <p v-else-if="!matches.length">查無符合的{{ label }}</p>
      <button v-for="row in busy || error ? [] : matches" :key="row.id" type="button"
        :aria-pressed="selected===row.id" @click="select(row)">
        <strong>{{ selected===row.id?'✓ ':'' }}{{ row.name }}</strong>
        <span>{{ row.phone }}</span><small>{{ row.address }}</small>
      </button>
    </div>
  </section>
</template>

<style scoped>
.partner {
  position:absolute; top:86%; transform:translate(-50%,-50%); width:17%; min-height:0;
  height:26%; padding:0 3px; display:grid; align-content:center; justify-items:center;
  border:1px solid currentColor; border-radius:7px; font-size:clamp(12px,1.85cqw,21px);
  line-height:1.1; font-weight:600;
}
.suppliers {left:9%;background:#143e3d;color:#69ebc5}
.recipients {left:91%;background:#193b55;color:#8bd4ff}
.partner.inline {position:static; transform:none; width:100%; height:auto; min-height:44px; font-size:14px; padding:3px; min-width:0}
.partner:hover {filter:brightness(1.2)}
.partner strong {max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:white;font-size:.91em}
.picker {width:min(510px,94vw);max-height:65dvh;background:#142531;color:#edf6ff;border:1px solid #54768a;border-radius:14px;padding:14px;box-shadow:0 10px 40px #0009}
.picker:popover-open {display:flex;flex-direction:column;gap:10px}
.bar {display:flex;gap:8px;align-items:center}
h2 {margin:0 auto 0 0;font-size:18px}
.picker button {border:0;border-radius:7px;background:#27465b;padding:6px 12px}
.list {overflow:auto;display:grid;gap:6px}
.list button {text-align:left;display:flex;flex-wrap:wrap;justify-content:space-between;gap:4px;overflow-wrap:anywhere}
.list button:hover,.list button[aria-pressed=true] {background:#176455}
small {width:100%;color:var(--muted)}
</style>
