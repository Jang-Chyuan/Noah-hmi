<script setup>
import GmailLink from './GmailLink.vue'
import { ref, onUnmounted } from 'vue'
import { dateRange } from './time.js'

const props=defineProps({mode:String,direction:String,dual:Boolean,from:String,to:String})
const emit=defineEmits(['session-ended'])
const panel=ref(null), destination=ref('local'), sending=ref(false)
const filename=ref('')
const sender=ref(''), recipient=ref('')
const drive=ref({}), error=ref(''), result=ref(''), checking=ref(false)
let timer, closed=false
const options={local:'本機下載',gmail:'Email（Gmail）',drive:'Google 雲端硬碟'}
const actions={local:'下載 Excel',gmail:'確認寄送附件',drive:'確認上傳'}
const directions={all:'全部',inbound:'進料',outbound:'卸料'}
function stopPolling() {
  closed=true
  clearTimeout(timer)
}
onUnmounted(stopPolling)
function open() {
  closed=false
  if(!sending.value) {
    destination.value='local'
    filename.value=props.mode==='completed'?'NaOH-completed':props.dual?'NaOH-dual':'water-hmi'
    result.value=error.value=''
  }
  panel.value.showPopover()
}
async function request(url,body) {
  const r=await fetch(url,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})
  if(r.status===401) emit('session-ended')
  if(!r.ok) throw Error((await r.json().catch(()=>null))?.error || '匯出失敗，請確認服務狀態。')
  return r
}
async function checkDrive(connect=false) {
  clearTimeout(timer)
  checking.value=true
  error.value=''
  try {
    drive.value=await (await request(connect?'/api/drive/connect':'/api/drive',connect?{}:null)).json()
    if(drive.value.waiting && !closed && destination.value==='drive') timer=setTimeout(()=>checkDrive(),1000)
  } catch(e) {error.value=e.message}
  finally {checking.value=false}
}
function select(key) {
  clearTimeout(timer)
  destination.value=key
  sender.value=result.value=error.value=''
  if(key==='drive') checkDrive()
}
async function submit() {
  if(sending.value || (destination.value==='gmail' && !sender.value)) return
  sending.value=true
  result.value=error.value=''
  try {
    const params=dateRange(props.from,props.to)
    const completed=props.mode==='completed'
    if(completed) {
      params.set('direction',props.direction)
      params.set('excel','1')
    } else if(props.dual) params.set('dual','1')
    const url='/api/'+(completed?'completed':'export')+'?'+params
    const key=destination.value
    if(key==='local') {
      const name=filename.value.trim().replace(/(?:\.xlsx)+$/i,'').trim()
      if(!name || /^\.+$/.test(name) || /[\\/:*?"<>|\x00-\x1f]/.test(name))
        throw Error('請輸入有效檔名，請勿包含路徑或特殊符號。')
      if(new TextEncoder().encode(name).length>250) throw Error('檔名過長，請縮短後再下載。')
      const link=URL.createObjectURL(await (await request(url)).blob())
      Object.assign(document.createElement('a'),{href:link,download:name+'.xlsx'}).click()
      setTimeout(()=>URL.revokeObjectURL(link),1000)
      panel.value.hidePopover()
    } else {
      const body=key==='gmail'?{destination:key,sender:sender.value,recipient:recipient.value}:{destination:key}
      result.value=(await (await request(url,body)).json()).message
    }
  } catch(e) {error.value=e.message}
  finally {sending.value=false}
}
</script>
<template>
  <button class="export" @click="open">匯出 Excel ▾</button>
  <section ref="panel" popover="auto" role="dialog" aria-label="匯出 Excel" @toggle="e=>{if(e.newState==='closed')stopPolling()}">
    <div class="heading"><h2>匯出 Excel</h2><button type="button" @click="panel.hidePopover()">關閉</button></div>
    <small>{{ mode==='completed'?'達標批次 · '+directions[direction]:dual?'雙向即時取樣':'單向即時取樣' }}　{{ from || '最早' }} ～ {{ to || '目前' }}</small>
    <div class="destinations">
      <button v-for="(label,key) in options" :key="key" :data-destination="key" :disabled="sending"
        :aria-pressed="destination===key" @click="select(key)">{{ label }}</button>
    </div>
    <form @submit.prevent="submit" autocomplete="off">
      <template v-if="destination==='gmail'">
        <GmailLink :sending="sending" @account="sender=$event" @session-ended="emit('session-ended')"/>
        <label v-if="sender">收件人<input type="email" required v-model.trim="recipient" :disabled="sending" placeholder="收件 Email"></label>
      </template>
      <template v-if="destination==='drive'">
        <small>上傳位置：我的雲端硬碟 / NaOH</small>
        <a v-if="drive.waiting && drive.url" :href="drive.url" target="_blank" rel="noopener noreferrer">開啟 Google 授權頁面，完成後回到此處</a>
        <small v-else-if="drive.waiting">正在準備授權…</small>
        <button v-else type="button" :disabled="checking || sending" @click="checkDrive(true)">{{ drive.linked?'已連結 · 重新授權':'連結 Google 雲端硬碟' }}</button>
        <span v-if="drive.error" class="warning">{{ drive.error }}</span>
      </template>
      <template v-else-if="destination==='local'">
        <label>下載檔名<input v-model="filename" name="filename" required :disabled="sending"
          placeholder="輸入檔名" @focus="$event.target.select()" @input="error=''"></label>
        <small>可使用中文檔名，下載時會自動加上 .xlsx。</small>
      </template>
      <span v-if="error" class="warning" role="alert">{{ error }}</span>
      <span v-if="result" class="ok" role="status">{{ result }}</span>
      <button v-if="destination!=='gmail' || sender" class="submit" :disabled="sending || (destination==='drive' && (!drive.linked || drive.waiting || checking))">{{ sending?'處理中…':actions[destination] }}</button>
    </form>
  </section>
</template>
<style scoped>
section {width:min(94vw,540px);max-height:67dvh;padding:16px;border:1px solid #537286;border-radius:12px;background:#152531;color:#f1f7fb;box-shadow:0 10px 40px #0009;overflow:auto}
section:popover-open,form {display:grid;gap:10px}
.heading,.destinations,label {display:flex;align-items:center;gap:7px}
.heading {justify-content:space-between}
h2 {margin:0}
label {display:grid;grid-template-columns:7em 1fr}
input {min-width:0;width:100%}
small {color:var(--muted)}
a {color:#78d4ff}
.destinations button {flex:auto}
section button {font-size:14px;border:none;border-radius:7px;background:#25465b;padding:6px 10px}
section button[aria-pressed=true] {background:#225965;box-shadow:inset 0 -3px #5ae2c4}
section .submit {background:#176455;font-weight:bold}
span {overflow-wrap:anywhere}
@media(max-height:600px){section{padding:10px}section:popover-open,form {gap:5px}section button,input{min-height:34px}label {font-size:14px}}
</style>
