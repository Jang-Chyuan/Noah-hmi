<script setup>
import DensityInput from './DensityInput.vue'
import {useDensity} from './useDensity.js'
import PartnerPicker from './PartnerPicker.vue'
import RequiredText from './RequiredText.vue'
import { batchRequirement, validTarget } from './partner.js'
import OperatingMode from './OperatingMode.vue'
import SettingsTabs from './SettingsTabs.vue'
import PanelClock from './PanelClock.vue'
import { time } from './time.js'
import History from './History.vue'
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'

const emit = defineEmits(['logout', 'session-ended', 'change-direction'])
const props = defineProps({
  username: { type: String, required: true },
  direction: { type: String, required: true }
})
const displayDirection = computed(() => state.value.linked && state.value.pump && state.value.batch?.jog
  ? state.value.batch.direction : props.direction)
const outbound = computed(() => displayDirection.value === 'outbound')
const directionTitle = computed(() => outbound.value ? '儲存槽 → 運輸車' : '運輸車 → 儲存槽')
const operation = computed(() => outbound.value ? '卸料' : '進料')
const diagramX = x => outbound.value ? 800 - x : x

import PanelNav, { tabs } from './PanelNav.vue'
const metrics = [['flow', '即時流量', 'L/min', 2], ['total', '流量計總累積', 'L', 0], ['density', '流體密度', 'kg/L', 3]]
const page = ref('home')
const state = ref({})
const connected = ref(false)
const density=useDensity(state,connected,emit)
const busy = ref(false)
const target = ref(null)
const partner = ref(null)
const confirmed = ref(false)
const rate = ref(null)
const directionAllowed = computed(() => state.value.simulation || state.value.relayTest || state.value.hardwareDirection === props.direction)
const currentBatch = computed(() => state.value.batch?.direction === displayDirection.value ? state.value.batch : null)
const paused = computed(() => currentBatch.value?.status === 'stopped' && !currentBatch.value.jog)
const completed = computed(() => state.value.batch?.status==='complete')
const batchLocked = computed(() => paused.value || completed.value || running.value)
const targetInput = computed({
  get: () => currentBatch.value && !currentBatch.value.jog && batchLocked.value
    ? currentBatch.value.target : target.value,
  set: value => { target.value = value }
})
const missing = computed(()=>density.missing || batchRequirement(confirmed.value,partner.value?.id,targetInput.value,outbound.value,!!state.value.linked))
watch(()=>currentBatch.value?.status,(status,previous)=>{
  if(status==='complete') confirmed.value=false
  if((previous==='running' && status==='fault') || (previous && !status)){
    target.value=null
    partner.value=null
    confirmed.value=false
  }
})
const otherDirectionRunning = computed(() => state.value.pump === true && !currentBatch.value)
const remainingVolume = computed(() => {
  const batch = currentBatch.value
  return batch ? Math.max(0, batch.target - batch.liters) : 0
})
const tankProgress = computed(() => {
  const batch = currentBatch.value
  if (!connected.value || !batch || batch.jog) return 0
  const volume = outbound.value ? remainingVolume.value : batch.liters
  return Math.min(1, Math.max(0, volume / batch.target))
})
const truckProgress = computed(() => connected.value && currentBatch.value && !currentBatch.value.jog ? 1 - tankProgress.value : 0)
const batchLabel = computed(() => ({ running: currentBatch.value?.jog ? `${operation.value}點動` : `${operation.value}中`, complete: '已達標，請重設', stopped: currentBatch.value?.jog ? '手動停止' : '已暫停', fault: '異常停止' }[currentBatch.value?.status] ?? '待啟動'))
const error = ref('')
const events = ref([])
const settings = ref(null)
const chartElement = ref(null)
const metric = ref('flow')
let socket, retry, chart, chartApi, chartObserver
let disposed = false
let trendRows = []
let loadVersion = 0
const healthy = computed(() => connected.value && state.value.meterOk && state.value.gpioOk && state.value.storageOk)
const pumpLabel = computed(() => {
  if (otherDirectionRunning.value) return '另一方向輸送中'
  if (!connected.value || state.value.pump == null) return '水泵輸出未知'
  if (state.value.dual?.busy) return '雙向頁控制中'
  if (state.value.relayTest) return state.value.pump ? (outbound.value ? 'Q2 輸出開啟' : 'Q1 輸出開啟') : '兩路輸出關閉'
  if (state.value.linked) return state.value.pump ? (outbound.value ? 'Q2 卸料演練' : 'Q1 進料演練') : '演練馬達停止'
  if (state.value.simulation) return state.value.pump ? '水泵運轉中' : '水泵已停止'
  return state.value.pump ? '水泵輸出開啟' : '水泵輸出關閉'
})
const running = computed(() => connected.value && state.value.pump === true)
const number = (value, digits) => value == null ? '—' : value.toLocaleString('zh-TW', {
  minimumFractionDigits: digits, maximumFractionDigits: digits
})
let relayKey
function connect() {
  relayKey = null
  socket = new WebSocket(`ws://${location.host}/live`)
  socket.onmessage = event => {
    state.value = JSON.parse(event.data)
    if (currentBatch.value?.partner && batchLocked.value) {
      partner.value=currentBatch.value.partner
    }
    if (state.value.relayKey) relayKey = state.value.relayKey
    if (state.value.relayTest && socket.readyState === 1) socket.send('alive')
    if (rate.value === null && state.value.simulation) rate.value = state.value.simulatedRate
    connected.value = true
    if (page.value === 'trend' && trendRows.at(-1)?.ts !== state.value.ts) {
      trendRows = [...trendRows, state.value].slice(state.value.linked ? -600 : -150)
      drawChart()
    }
  }
  socket.onclose = async () => {
    confirmed.value = false
    connected.value = false
    if (disposed) return
    try {
      const response = await fetch('/api/session')
      if (response.ok && !(await response.json()).username) return emit('session-ended')
    } catch {
      // Retry the live connection when the local service becomes available.
    }
    if (!disposed) retry = setTimeout(connect, 1500)
  }
}
async function request(url, options) {
  const response = await fetch(url, options)
  if (response.status === 401) emit('session-ended')
  if (!response.ok) throw new Error((await response.json().catch(() => null))?.error ?? '服務無法回應')
  return response
}
async function control(action) {
  if (busy.value) return
  if (['start','resume'].includes(action) && completed.value) return
  if (['start','resume'].includes(action) && missing.value) {
    error.value=missing.value
    return
  }
  busy.value = true
  error.value = ''
  try {
    const response = await request('/api/control', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, relayKey,
        density:density.draft,confirmed:confirmed.value,partnerId:partner.value?.id, target: action === 'resume' ? currentBatch.value.target : typeof target.value === 'number' ? target.value : null, rate: rate.value, direction: props.direction })
    })
    state.value = await response.json()
    if (action === 'reset') {target.value=null; partner.value=null; confirmed.value=false}
  } catch (problem) {
    error.value = problem.message
  } finally {
    busy.value = false
  }
}
function drawChart() {
  if (!chart) return
  const [, label, unit, digits] = metrics.find(([key]) => key === metric.value)
  chart.setOption({
    grid: { left: 57, right: 25, top: 43, bottom: 48 },
    tooltip: { trigger: 'axis', valueFormatter: value => `${number(value, digits)} ${unit}` },
    xAxis: { type: 'category', data: trendRows.map(row => time(row.ts)), axisLabel: { formatter: value => value.replace(' ', '\n'), hideOverlap: true, color: '#adc1d1' } },
    yAxis: { type: 'value', name: unit, nameTextStyle: { color: '#adc1d1' }, axisLabel: { color: '#adc1d1' },
      splitLine: { lineStyle: { color: '#304354' } } },
    series: [{ name: label, type: 'line', showSymbol: false, data: trendRows.map(row => row[metric.value]),
      lineStyle: { color: '#55c5ec', width: 3 }, areaStyle: { color: '#286a8a' } }]
  })
}
async function open(target) {
  const version = ++loadVersion
  chartObserver?.disconnect()
  chart?.dispose()
  chart = null
  page.value = target
  error.value = ''
  try {
    if (target === 'alarms') events.value = await (await request('/api/events')).json()
    if (target === 'settings') settings.value = await (await request('/api/settings')).json()
    if (target === 'trend') {
      trendRows = []
      const since = Date.now() - 300000
      const [rows, api] = await Promise.all([
        request(`/api/samples?trend=1&from=${since}`).then(response => response.json()),
        chartApi ?? import('./chart.js')
      ])
      await nextTick()
      if (version !== loadVersion || !chartElement.value) return
      chartApi = api
      const byTime = new Map([...rows, ...trendRows].map(row => [row.ts, row]))
      trendRows = [...byTime.values()].sort((a, b) => a.ts - b.ts).slice(state.value.linked ? -600 : -150)
      chart = api.init(chartElement.value)
      chartObserver = new ResizeObserver(() => chart?.resize())
      chartObserver.observe(chartElement.value)
      drawChart()
    }
  } catch (problem) {
    if (version === loadVersion) error.value = problem.message
  }
}
onMounted(() => {
  connect()
})
onUnmounted(() => {
  disposed = true
  clearTimeout(retry)
  socket?.close()
  chartObserver?.disconnect()
  chart?.dispose()
})
</script>

<template>
  <div class="hmi">
    <header>
      <h1>NaOH {{ operation }}｜{{ directionTitle }}</h1>
      <div class="header-status">
        <span v-if="state.relayTest" class="simulation">實體繼電器 · 模擬流量</span>
        <span v-else-if="state.simulation" class="simulation">{{ state.linked ? 'RS485 演練' : '模擬模式' }}</span>
        <span :class="['status', healthy ? 'ok' : 'warning']">
          {{ healthy ? '系統正常' : connected && state.linked && !state.meterOk ? '流量計斷訊' : connected ? '系統異常' : '連線中斷' }}
        </span>
        <PanelClock />
        <button class="logout" type="button" @click="emit('change-direction')">返回首頁</button>
        <button class="logout" type="button" @click="emit('logout')">{{ username }} 登出</button>
      </div>
    </header>
    <div class="warning" v-if="completed && !currentBatch">請返回{{ state.batch.direction==='inbound'?'進料':'卸料' }}頁重設已達標批次。</div>
    <div class="warning" v-if="state.dual?.busy">雙向輸送使用中，單向控制已鎖定。請返回首頁進入雙向頁。</div>

    <main v-if="page === 'home'" class="dashboard">
      <div class="metrics">
        <article v-for="[key, label, unit, digits] in metrics" :key="key">
          <DensityInput v-if="key==='density'" :field="density" />
          <template v-else>
          <span>{{ state.linked && key === 'total' ? '正向累積' : label }}</span>
          <strong>{{ number(connected ? state[key] : null, digits) }}</strong>
          <small>{{ unit }}</small>
          </template>
        </article>
      </div>
      <div class="diagram">
        <svg viewBox="0 0 800 245" role="img" aria-labelledby="diagram-title">
          <title id="diagram-title">NaOH 液鹼 {{ directionTitle }}</title>
          <defs>
            <clipPath id="tank-interior"><rect x="614" y="64" width="135" height="138" rx="10"/></clipPath>
            <clipPath id="truck-interior"><rect x="48" y="80" width="121" height="67" rx="22"/></clipPath>
          </defs>
          <g :transform="outbound ? 'translate(800 0) scale(-1 1)' : undefined">
            <path class="pipe" d="M167 132H679"/>
            <path :class="['arrows', { flowing: running && !otherDirectionRunning && state.flow > 0 }]"
              :d="outbound ? 'M220 121l-15 11 15 11 M373 121l-15 11 15 11 M545 121l-15 11 15 11' : 'M205 121l15 11-15 11 M358 121l15 11-15 11 M530 121l15 11-15 11'"/>
            <rect class="equipment" x="46" y="78" width="125" height="71" rx="24"/>
            <g clip-path="url(#truck-interior)">
              <rect class="tank-fill truck-fill" x="48" y="80" width="121" height="67"
                :style="{ transform: `translateY(${(1 - truckProgress) * 100}%)` }"/>
            </g>
            <path class="equipment" d="M46 105H25l-12 19v27h33z"/>
            <circle class="equipment" cx="41" cy="158" r="12"/>
            <circle class="equipment" cx="141" cy="158" r="12"/>
            <g :class="['pump', { running: running && !otherDirectionRunning }]">
              <circle cx="282" cy="132" r="37"/>
              <path :d="outbound ? 'M296 111l-37 21 37 21z' : 'M268 111l37 21-37 21z'"/>
            </g>
            <rect class="equipment" x="411" y="97" width="100" height="70" rx="9"/>
            <rect class="equipment" x="612" y="62" width="139" height="142" rx="12"/>
            <g clip-path="url(#tank-interior)">
              <rect class="tank-fill" x="614" y="64" width="135" height="138"
                :style="{ transform: `translateY(${(1 - tankProgress) * 100}%)` }"/>
            </g>
          </g>
          <text :x="diagramX(107)" y="46">運輸車</text>
          <text :x="diagramX(109)" y="121" class="meter">NaOH</text>
          <text :x="diagramX(282)" y="197" :class="['pump', { running: running && !otherDirectionRunning }]">{{ pumpLabel }}</text>
          <text :x="diagramX(461)" y="130" class="meter">{{ number(connected && !otherDirectionRunning ? state.flow : null, 2) }}</text>
          <text :x="diagramX(461)" y="152" class="tank-caption">L/min</text>
          <text :x="diagramX(461)" y="197">流量計</text>
          <text :x="diagramX(681)" y="45">儲存槽</text>
          <text :x="diagramX(681)" y="124" class="meter">{{ number(connected ? currentBatch?.liters ?? 0 : null, 0) }} L</text>
          <text :x="diagramX(681)" y="154" class="tank-caption">{{ outbound ? '本次已卸量' : '本次累積量' }}</text>
          <text v-if="outbound && currentBatch && !currentBatch.jog && connected" :x="diagramX(681)" y="180" class="tank-caption">
            待卸 {{ number(remainingVolume, 0) }} L
          </text>
        </svg>
      </div>
    </main>

    <main v-else class="page">
      <h2>{{ tabs.find(([key]) => key === page)[1] }}{{ page === 'manual' ? '控制' : '' }}</h2>
      <template v-if="page === 'manual'">
        <DensityInput :field="density" />
        <div class="manual-state">
          <strong>{{ pumpLabel }}</strong>
          <span>{{ operation }}狀態　{{ connected ? (otherDirectionRunning ? '另一方向輸送中' : batchLabel) : '連線中斷' }}</span>
          <span v-if="!state.simulation">水泵轉速與接觸器回授尚未接入</span>
        </div>
      </template>
      <template v-if="page === 'trend'">
        <div class="filters">
          <label>最近 5 分鐘
            <select v-model="metric" @change="drawChart">
              <option v-for="[key, label] in metrics" :key="key" :value="key">{{ label }}</option>
            </select>
          </label>
        </div>
        <div ref="chartElement" class="chart"></div>
      </template>
      <History v-if="page==='history'" :version="state.completedVersion" :failure="state.completedError" @session-ended="emit('session-ended')" />
      <template v-if="page === 'alarms'">
        <div class="filters"><button @click="open('alarms')">重新整理</button></div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>時間</th><th>類別</th><th>事件</th></tr></thead>
            <tbody>
              <tr v-for="event in events" :key="event.id">
                <td>{{ time(event.ts) }}</td><td :class="{ warning: event.level === 'alarm' }">{{ event.level === 'alarm' ? '警報' : '操作' }}</td><td>{{ event.message }}</td>
              </tr>
              <tr v-if="!events.length"><td colspan="3">查無事件</td></tr>
            </tbody>
          </table>
        </div>
      </template>
      <SettingsTabs v-if="page==='settings'" @session-ended="emit('session-ended')">
        <OperatingMode v-if="settings" @saved="settings.selected=$event" :settings="settings" @session-ended="emit('session-ended')" />
      </SettingsTabs>
    </main>

    <p v-if="state.relayTest" class="error">RS485 空載測試 · Q1 GPIO17 進料 / Q2 GPIO27 卸料 · 禁接馬達
      <button v-if="page !== 'home' && page !== 'manual'" class="stop" @click="control('stop')">兩路停止</button>
    </p>
    <p v-if="connected && !directionAllowed" class="error" role="status">此方向尚未設定實機管路</p>
    <p v-if="error" role="alert" class="error">{{ error }}</p>
    <form v-if="(page === 'home' || page === 'manual') && state.simulation && !state.linked" class="rate-controls" @submit.prevent="control('set-rate')">
      <label>模擬即時流量（58.333～583.333 L/min）
        <input v-model.number="rate" type="number" min="58.333" max="583.333" step="any" inputmode="decimal" required>
      </label>
      <button type="submit" :disabled="busy || !connected">套用流量</button>
    </form>
    <label v-if="page==='home' || page==='manual'" class="batch-confirm">
      <input v-model="confirmed" type="checkbox" required :disabled="running || completed || busy">
      <RequiredText :value="confirmed">確認進入系統控制</RequiredText>
    </label>
    <form v-if="page === 'home' || page === 'manual'" class="controls batch-controls" @submit.prevent="control(paused ? 'resume' : 'start')">
      <PartnerPicker inline :directory="props.direction==='outbound'?'recipients':'suppliers'"
        :label="props.direction==='outbound'?'取料商':'供料商'" v-model="partner"
        :locked="batchLocked || busy" @session-ended="emit('session-ended')"/>
      <label><RequiredText :value="validTarget(targetInput,!!state.linked)?targetInput:null">{{ outbound ? '卸入運輸車' : '卸入儲存槽' }}目標量（L）</RequiredText>
        <input v-model.number="targetInput" type="number" inputmode="decimal" min="1" :step="state.linked ? 1 : 'any'" required
          placeholder="輸入 L" :disabled="busy || batchLocked">
      </label>
      <div class="batch-summary" aria-live="polite">
        <strong>{{ connected ? (otherDirectionRunning ? '另一方向輸送中' : batchLabel) : '連線中斷' }}</strong>
        <span v-if="connected && currentBatch">{{ number(currentBatch.liters, 0) }}<template v-if="!currentBatch.jog"> / {{ number(currentBatch.target, 0) }}</template> L</span>
      </div>
      <button class="start" type="submit" :disabled="completed || !!missing || busy || running || state.dual?.busy || !connected || !state.meterOk || !state.gpioOk || !directionAllowed">{{ paused ? '繼續' : '啟動' }}{{ operation }}</button>
      <button class="stop" type="button" :disabled="busy || !connected || !state.gpioOk" @click="control('stop')">{{ state.dual?.busy ? "兩路停止" : "停止" }}</button>
      <button class="reset" type="button" :disabled="busy || !connected || state.pump !== false || !currentBatch" @click="control('reset')">重設</button>
    </form>
    <PanelNav :page="page" @select="open" />
  </div>
</template>
