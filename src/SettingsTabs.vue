<script setup>
import { computed, ref } from 'vue'

const emit = defineEmits(['session-ended'])
const sqlite = ref(false)
const directories = {suppliers:'供料商', recipients:'取料商'}
const kind = ref('suppliers')
const label = computed(() => directories[kind.value])
const contacts = ref([])
const query = ref('')
const busy = ref(false)
const error = ref('')
const notice = ref('')
const blank = () => ({name:'', phone:'', address:''})
const drafts = ref({suppliers:blank(), recipients:blank()})
const draft = computed({
  get: () => drafts.value[kind.value],
  set: value => { drafts.value[kind.value] = value }
})
function selectDirectory(key) {
  if (busy.value || kind.value === key) return
  kind.value = key
  contacts.value = []
  query.value = ''
  load()
}
const results = computed(() => {
  const text = query.value.trim().toLowerCase()
  return contacts.value.filter(s => [s.name,s.phone,s.address].some(v => v.toLowerCase().includes(text)))
})
function edit(row) {
  draft.value = row ? {...row} : blank()
  error.value = notice.value = ''
}
async function request(options) {
  const response = await fetch('/api/'+kind.value,options)
  if (response.status === 401) emit('session-ended')
  const result = await response.json()
  if (!response.ok) throw Error(result.error || '無法讀取'+label.value+'資料')
  return result
}
async function load() {
  if (busy.value) return
  sqlite.value = true
  busy.value = true
  error.value = notice.value = ''
  try { contacts.value = await request() }
  catch (e) { error.value = e.message }
  finally { busy.value = false }
}
async function save() {
  if (busy.value) return
  busy.value = true
  error.value = notice.value = ''
  try {
    const row = await request({method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(draft.value)})
    contacts.value = [row,...contacts.value.filter(s=>s.id!==row.id)]
    query.value = ''
    edit()
    notice.value = '已儲存「'+row.name+'」'
  } catch (e) { error.value = e.message }
  finally { busy.value = false }
}
</script>
<template>
  <div class="switches" role="group" aria-label="設定分類">
    <button :aria-pressed="!sqlite" @click="sqlite=false">系統設定</button>
    <button :aria-pressed="sqlite" @click="load">SQLite</button>
    <div v-if="sqlite" class="kinds" role="group" aria-label="名單分類">
      <button v-for="(name,key) in directories" :key="key" :data-kind="key"
        :aria-pressed="kind===key" :disabled="busy" @click="selectDirectory(key)">{{ name }}</button>
    </div>
  </div>
  <slot v-if="!sqlite"/>
  <section v-else class="suppliers">
    <form @submit.prevent="save">
      <label>{{ label }}名稱<input v-model.trim="draft.name" maxlength="120" required :disabled="busy" autocomplete="organization"></label>
      <label>電話<input v-model.trim="draft.phone" type="tel" maxlength="50" required :disabled="busy" autocomplete="tel"></label>
      <label class="address">地址<input v-model.trim="draft.address" maxlength="300" required :disabled="busy" autocomplete="street-address"></label>
      <div class="actions">
        <button class="save" :disabled="busy">{{ draft.id?'儲存修改':'新增'+label }}</button>
        <button type="button" :disabled="busy" @click="edit()">{{ draft.id?'取消編輯':'清空' }}</button>
      </div>
      <div v-if="error" class="error" role="alert">{{ error }}</div>
      <div v-if="notice" class="ok" role="status">{{ notice }}</div>
    </form>
    <div class="directory">
      <div class="actions">
        <input v-model="query" type="search" :aria-label="'搜尋'+label" placeholder="搜尋名稱、電話或地址">
        <button :disabled="busy" @click="load">重新整理</button>
      </div>
      <p v-if="!results.length && !busy && !error">{{ contacts.length?'查無符合的'+label:'尚無'+label+'資料' }}</p>
      <div v-for="s in results" :key="s.id" class="supplier">
        <div><strong>{{ s.name }}</strong><span>{{ s.phone }}</span><span>{{ s.address }}</span></div>
        <button :disabled="busy" @click="edit(s)">編輯</button>
      </div>
    </div>
  </section>
</template>
<style scoped>
.switches,.actions,.supplier {display:flex;align-items:center;gap:8px}
.switches {margin-bottom:10px}
.kinds {display:flex;gap:6px;border-left:1px solid #486072;padding-left:10px}
.kinds button[aria-pressed=true] {background:#245674;box-shadow:inset 0 -3px #69dcc6}
.switches {flex-wrap:wrap}
button {background:#28465c;border:0;border-radius:7px;padding:5px 14px;white-space:nowrap}
button[aria-pressed=true],.save {background:#176455}
.suppliers {display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:18px;min-height:0;overflow:auto}
form {display:grid;grid-template-columns:1fr 1fr;align-content:start;gap:10px}
form>div,.address {grid-column:1/-1}
label {display:grid;gap:4px;color:var(--muted);min-width:0}
input {min-width:0;width:100%;color:white}
.directory {min-width:0;overflow:auto}
.directory .actions {position:sticky;top:0;background:var(--panel);padding-bottom:5px}
.supplier {justify-content:space-between;border-bottom:1px solid #3b5060;padding:10px 2px;overflow-wrap:anywhere}
.supplier span {display:block;color:var(--muted);font-size:14px}
@media(max-height:600px){button,input{min-height:36px;font-size:14px}.switches{margin-bottom:5px}form{gap:5px}label{font-size:13px}}
@media(max-width:650px){.suppliers{grid-template-columns:1fr}.directory{overflow:visible}}
</style>
