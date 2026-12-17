<script setup>
import { onMounted, onUnmounted, ref } from 'vue'

defineProps({sending:Boolean})
const emit=defineEmits(['account','session-ended'])
const status=ref({}), busy=ref(false), error=ref(''), file=ref(null)
let timer, disposed=false
async function update(action='',body={}) {
  if(busy.value) return
  clearTimeout(timer)
  error.value=''
  busy.value=true
  try {
    const r=await fetch('/api/gmail'+(action?'/'+action:''),action?{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)
    }:{})
    if(r.status===401) return emit('session-ended')
    const result=await r.json()
    if(!r.ok) throw Error(result.error || '無法更新 Gmail 狀態。')
    if(disposed) return
    status.value=result
    emit('account', result.email)
    if(result.waiting) timer=setTimeout(()=>update(),1500)
  } catch(e) {error.value=e.message}
  finally {busy.value=false}
}
async function importClient() {
  const selected=file.value.files[0]
  if(!selected) return
  try {
    if(selected.size>32768) throw Error()
    const {installed}=JSON.parse(await selected.text())
    if(!installed?.client_id || !installed.client_secret) throw Error()
    await update('import',{installed:{client_id:installed.client_id,client_secret:installed.client_secret}})
  } catch {error.value='請匯入 Google Cloud 下載的電腦版 OAuth 用戶端 JSON。'}
  finally {if(file.value)file.value.value=''}
}
function disconnect() {
  if(confirm('要撤銷此 Google 用戶端的授權並解除 Gmail 連結嗎？')) update('disconnect')
}
onMounted(()=>update())
onUnmounted(()=>{disposed=true;clearTimeout(timer)})
</script>

<template>
  <div class="gmail">
    <div v-if="status.email" class="row">
      <span>寄件帳號　<strong>{{ status.email }}</strong></span>
      <button type="button" :disabled="sending || busy" @click="disconnect">解除連結</button>
    </div>
    <template v-else-if="status.waiting">
      <a v-if="status.url" :href="status.url" target="_blank" rel="noopener noreferrer">使用 Google 帳號登入並授權寄件 ↗</a>
      <span v-else>另一個工作階段正在連結 Gmail。</span>
      <div class="row"><small>完成後請返回此視窗，等候顯示寄件帳號。</small>
        <button type="button" :disabled="busy" @click="update('cancel')">取消授權流程</button>
      </div>
    </template>
    <template v-else>
      <template v-if="!status.configured">
        <strong>首次設定 Gmail OAuth 2.0</strong>
        <small>在同一個 Google Cloud 專案中，先<a href="https://console.cloud.google.com/apis/library/gmail.googleapis.com" target="_blank" rel="noopener noreferrer">啟用 Gmail API</a>，再<a href="https://console.cloud.google.com/auth/clients" target="_blank" rel="noopener noreferrer">建立電腦版用戶端</a>並下載 JSON。</small>
      </template>
      <div class="row">
        <input hidden type="file" ref="file" accept=".json,application/json" @change="importClient">
        <button type="button" :disabled="busy" @click="file.click()">{{ status.configured?'更換用戶端 JSON':'匯入 OAuth 用戶端 JSON' }}</button>
        <button v-if="status.configured" class="connect" type="button" :disabled="busy" @click="update('connect')">連結 Gmail</button>
      </div>
      <small>只要求寄件及取得帳號電子郵件地址。授權保存在這台 Pi。</small>
    </template>
    <span v-if="error || status.error" class="warning">{{ error || status.error }} <button type="button" @click="update()">重新整理</button></span>
  </div>
</template>

<style scoped>
.gmail {display:grid;gap:8px}
.row {display:flex;flex-wrap:wrap;align-items:center;gap:8px;justify-content:space-between}
strong {color:#78e4c5;overflow-wrap:anywhere}
small {color:var(--muted);line-height:1.6}
a {color:#84d8ff}
button {border:0;border-radius:7px;background:#265675;padding:5px 12px;min-height:38px;font-size:14px}
.connect {background:#176455}
</style>
