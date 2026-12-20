<script setup>
import DensityInput from './DensityInput.vue'
import {useDensity} from './useDensity.js'
import PanelNav from './PanelNav.vue'
import DualInfo from './DualInfo.vue'
import PanelClock from './PanelClock.vue'
import { computed, onMounted, onUnmounted, ref } from 'vue'
import PartnerPicker from './PartnerPicker.vue'
import ProcessLine from './ProcessLine.vue'
import RequiredText from './RequiredText.vue'
import { batchRequirement, validTarget } from './partner.js'
const props=defineProps({ username:String })
const emit = defineEmits(['home','logout','session-ended'])
const page = ref(location.hash === '#/dual/history' ? 'history' : 'home')
function selectPage(key) {
  page.value = key
  history.replaceState(null, '', key === 'history' ? '#/dual/history' : '#/dual')
}
const state = ref({})
const online = ref(false), unloaded = ref(false), message = ref('')
const density=useDensity(state,online,emit)
const pending = ref(false), inputs = ref([])
const emptyEntry=()=>({target:null,partner:null})
function missing(i){
  const entry=inputs.value[i]
  return density.missing || batchRequirement(unloaded.value,entry?.partner?.id,entry?.target,i===1)
}
const names = ['進料','卸料']
const dual = computed(() => state.value.dual)
const lanes = computed(() => dual.value?.lanes)
const ready = computed(() => online.value && dual.value?.ready && state.value.gpioOk)
const locked = computed(() => state.value.pump || ['stopped','complete'].includes(state.value.batch?.status))
const volume = n => n.toLocaleString('zh-TW')
let socket, key, timer, disposed = false
function connect() {
  socket = new WebSocket('ws://' + location.host + '/live')
  socket.onmessage = e => {
    const data = JSON.parse(e.data)
    if (data.relayKey) key = data.relayKey
    if (!data.dual?.ready || !data.gpioOk) unloaded.value=false
    const before = dual.value?.lanes
    state.value = data
    online.value = true
    if (data.dual && !inputs.value.length)
      inputs.value = data.dual.lanes.map(emptyEntry)
    data.dual?.lanes.forEach((l,i) => {
      if (before?.[i].partner && !l.partner) inputs.value[i]=emptyEntry()
      if (l.limit !== null || l.done || l.partner) {
        inputs.value[i].target = l.target
        inputs.value[i].partner = l.partner
      }
    })
    if (socket.readyState === 1) socket.send('alive')
  }
  socket.onclose = async () => {
    online.value = unloaded.value = false
    if (disposed) return
    try {
      const r = await fetch('/api/session')
      if (r.ok && !(await r.json()).username) return emit('session-ended')
    } catch {}
    if (!disposed) timer = setTimeout(connect,1500)
  }
}
onMounted(connect)
onUnmounted(() => { disposed = true; clearTimeout(timer); socket?.close() })

async function control(action,index) {
  const entry = inputs.value[index]
  message.value = ''
  const target = entry?.target
  if (action === 'start' && missing(index)) {
    message.value=missing(index)
    return
  }
  pending.value = true
  try {
    const r = await fetch('/api/dual', {method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({action,index,density:density.draft,relayKey:key,target,partnerId:action==='start'?entry.partner.id:null,confirmReal:state.value.production && unloaded.value,unloaded:unloaded.value})})
    if (r.status === 401) return emit('session-ended')
    if (!r.ok) throw Error((await r.json()).error)
    if(action==='reset') inputs.value[index]=emptyEntry()
  } catch (e) { message.value = e.message }
  finally { pending.value = false }
}
</script>
<template>
  <main class="duplex">
    <header>
      <h1>NaOH ｜ 雙向輸送</h1>
      <span class="simulation">{{ state.production ? '正式運轉 · PORT 2 · 實體繼電器' : state.relayTest ? 'RS485 繼電器測試 · 僅限空載' : 'GPIO 停用' }}</span>
      <PanelClock />
      <button :disabled="dual?.busy" @click="emit('home')">返回首頁</button>
      <button :disabled="dual?.busy" @click="emit('logout')">{{ username }} 登出</button>
    </header>
    <div class="tools">
      <strong :class="ready?'ok':'warning'">{{ !online?'連線中斷':!state.linked?'請啟動 RS485 聯動或空載測試':!state.gpioOk?'GPIO 狀態未知':dual?.error || (state.production?(ready?'實表通訊正常':'等待實表回覆'):(ready?'RS485 雙站正常':'等待雙站回覆')) }}</strong>
      <label v-if="dual"><input required v-model="unloaded" type="checkbox" :disabled="dual?.busy"> <RequiredText :value="unloaded">{{ state.production?'確認現場允許實體控制':'確認進入系統控制' }}</RequiredText></label>
      <button class="stop" @click="control('stop','all')">兩路輸出停止</button>
    </div>
    <div v-if="locked || message" role="alert" class="warning">{{ locked?'請先回單向頁確認停機並重設批次':message }}</div>
    <div v-if="page==='home' || page==='manual'" class="work">
    <template v-if="lanes">
      <div v-if="lanes.some(l=>l.local)" class="warning">Q 系列獨立訊號僅供讀表，不驅動 GPIO、不計入輸送批次。請在 Q 系列視窗停止模擬。</div>
      <section v-if="page==='home'" class="line">
        <div class="schematic" v-if="ready">
          <ProcessLine :lanes="lanes" :stock="volume(lanes[0].total-lanes[1].total)"
            :net="(lanes[0].flow-lanes[1].flow).toFixed(2)" />
          <PartnerPicker v-model="inputs[0].partner" :locked="!!lanes[0].partner || lanes[0].running || pending" directory="suppliers" label="供料商" @session-ended="emit('session-ended')"/>
          <PartnerPicker v-if="lanes[1].station!==null" v-model="inputs[1].partner" :locked="!!lanes[1].partner || lanes[1].running || pending" directory="recipients" label="取料商" @session-ended="emit('session-ended')"/>
        </div>
        <strong v-else>無有效即時資料，請確認 GPIO 與流量計連線</strong>
      </section>
      <h2 v-if="page==='manual'">手動控制 · 兩路獨立啟停</h2>
      <section class="cards">
        <article v-for="(lane,i) in lanes" :key="i">
          <template v-if="lane.station===null">
            <h2>卸料 · GPIO27 已停用</h2>
            <p>尚未指定獨立卸料表。請在繼電器測試模式搜尋第二台。</p>
          </template>
          <template v-else>
          <PartnerPicker v-if="page==='manual'" inline :directory="i?'recipients':'suppliers'" :label="i?'取料商':'供料商'"
            v-model="inputs[i].partner" :locked="!!lane.partner || lane.running || pending" @session-ended="emit('session-ended')"/>
          <h2>{{ i?'儲存槽 → 運輸車':'運輸車 → 儲存槽' }} <span>{{ ready?(lane.local?'Q 系列獨立模擬':lane.status):'狀態未知' }}</span></h2>
          <small>ID {{ state.production?lane.station:'0'+lane.station }}　Q{{ i+1 }} / GPIO{{ i?27:17 }}　流量計 {{ ready?volume(lane.meter):'—' }} L</small>
          <div class="values">
            <DensityInput :field="density" />
            <div>本次{{ names[i] }} L<b>{{ volume(lane.done) }}</b></div>
            <div>累積{{ names[i] }} L<b>{{ volume(lane.total) }}</b></div>
          </div>
          <progress :max="lane.limit!==null||lane.done?lane.target:1" :value="lane.done"/>
          <div class="entry">
            <label>RS485 瞬時流量 L/min<output>{{ ready?lane.flow.toFixed(3):'—' }}</output></label>
            <label><RequiredText :value="validTarget(inputs[i].target)?inputs[i].target:null">目標量 L</RequiredText><input type="number" required placeholder="輸入 L" min="1" max="9999000" step="1" :disabled="lane.local || !!lane.partner || lane.limit!==null || lane.done>0" v-model.number="inputs[i].target"></label>
          </div>
          <div class="buttons">
            <button class="start" :disabled="!ready || lane.local || locked || pending || lane.limit!==null || lane.done>=lane.target || !!missing(i)"
              @click="control('start',i)">{{ lane.done && lane.done<lane.target?'繼續':'啟動' }}{{ names[i] }}</button>
            <button class="stop" :disabled="lane.local" @click="control('stop',i)">{{ lane.local?'由 Q 系列停止':'停止'+names[i] }}</button>
            <button :disabled="!ready || lane.local || pending || lane.limit!==null" @click="control('reset',i)">重設本次</button>
          </div>
          </template>
        </article>
      </section>
      <small>{{ state.production?'PORT 2 · 各路獨立計量及達標停機':'PORT 1 → PORT 4 模擬雙表' }}　｜　槽內淨變化＝累積進料 − 累積卸料，從服務啟動起計算。重設本次保留累積。</small>
    </template>
    </div>
    <DualInfo v-else :page="page" :state="state" @session-ended="emit('session-ended')" />
    <PanelNav :page="page" @select="selectPage"/>
  </main>
</template>
<style scoped>
.duplex { padding:12px; max-width:1450px; height:100dvh; margin:auto; display:flex; flex-direction:column; gap:10px; font-variant-numeric:tabular-nums }
.work {display:flex; flex:1; flex-direction:column; gap:8px; min-height:0; overflow:auto}
.duplex > nav {flex:none}
header,.tools,h2 { display:flex; align-items:center; gap:10px; flex-wrap:wrap }
h1,.tools strong {margin-right:auto}
.tools label {display:flex;align-items:center;cursor:pointer}
input[type=checkbox]{width:22px;height:22px;accent-color:#179467}
button {border:0; border-radius:7px; padding:4px 14px; font-weight:600}
button:not(.stop,.start){background:#28465c}
.line {position:relative;min-height:112px;display:grid;place-items:center;flex:1;background:#15232e;border-radius:12px}
.line {container-type:size}
.schematic {position:relative;width:min(100cqw,500cqh);aspect-ratio:5;container-type:inline-size}
.line svg {position:absolute;inset:0;width:100%;height:100%}
.cards,.entry,.buttons,.values {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
article {--accent:#52e2bd;background:#192935; border-radius:12px; border-top:3px solid var(--accent);padding:16px;display:grid;gap:10px}
article+article {--accent:#74caff}
h2 {font-size:18px;justify-content:space-between;margin:0;color:var(--accent)}
h2 span {font-size:15px}
small,.values,.entry {color:var(--muted);font-size:14px}
.values,.buttons {grid-template-columns:repeat(3,minmax(0,1fr))}
b {display:block;color:white;font-size:clamp(20px,2.4vw,32px)}
progress {width:100%;accent-color:var(--accent);height:9px}
.entry label {display:grid;gap:4px}
.entry output {display:flex;align-items:center;color:var(--accent);font-weight:700;font-size:21px;padding:3px 8px;background:#11232e;border-radius:6px}
.entry input {width:100%;background:#0e1d29;border:1px solid #486479;color:white;border-radius:6px;padding:7px;font-size:17px}
.buttons button {padding:4px}
@media(max-height:720px),(max-width:900px){
 .duplex,article {gap:5px;padding:7px}
 .work {gap:4px}
 .line {min-height:94px}
 small,.entry,.values {font-size:12px}
 .buttons,.values,.cards {gap:6px}
 h2 {font-size:16px}
 button {font-size:14px;min-height:38px;padding:4px 9px}
}
@media(max-height:560px) and (min-width:651px) {
 .duplex {padding:4px 7px;gap:3px}
 article {padding:4px 7px;gap:2px}
 .entry {gap:6px}
 .entry label {gap:1px}
 .entry input {min-height:34px;padding:2px 6px}
 .entry output {font-size:18px}
 .work > small {font-size:11px}
 progress {height:6px}
 .line {min-height:88px}
}
@media(max-width:650px){.cards{grid-template-columns:1fr}.line{overflow-x:auto;display:block;min-height:135px}.schematic{min-width:660px}}
</style>
