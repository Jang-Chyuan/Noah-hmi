<script setup>
import SettingsTabs from './SettingsTabs.vue'
import { ref, watch, onUnmounted, nextTick } from 'vue'
import { tabs } from './PanelNav.vue'
import History from './History.vue'
import { time } from './time.js'

const props = defineProps({ page:String, state:Object })
const emit = defineEmits(['session-ended'])
const rows = ref([]), settings = ref(null)
const error = ref(''), plot = ref(null), metric = ref('flow')
const fields = { flow:'瞬時流量 L/min', meter:'流量計總累積 L', ec:'導電率 µS/cm' }
let chart, observer, version = 0, trend = []

function draw() {
  if (!chart) return
  chart.setOption({
    color:['#52e2bd','#74caff'], tooltip:{trigger:'axis'},
    grid:{left:15, right:25, top:18, bottom:10, containLabel:true},
    xAxis:{type:'category', data:trend.map(r => time(r.ts)), axisLabel:{formatter:v=>v.replace(' ','\n'),color:'#adc1d1',hideOverlap:true}},
    yAxis:{type:'value',axisLabel:{color:'#adc1d1'},splitLine:{lineStyle:{color:'#314659'}}},
    series:[2,3].map(i => ({type:'line',name:i===2?'進料 ID 02':'卸料 ID 03',
      showSymbol:false,data:trend.map(r=>r[metric.value+i])}))
  })
}
watch(()=>props.state.ts, ts=>{
  const d=props.state.dual
  if(!chart || !d || !ts || trend.at(-1)?.ts>=ts) return
  const row={ts}
  for(const l of d.lanes) for(const k of Object.keys(fields))
    row[k+l.station]=d.ready?l[k]:null
  trend.push(row)
  while(trend[0]?.ts<ts-300000) trend.shift()
  draw()
})

async function request(path) {
  const r = await fetch('/api/'+path)
  if(r.status===401) emit('session-ended')
  if(!r.ok) throw Error((await r.json().catch(()=>null))?.error || '查詢失敗')
  return r
}
async function load() {
  if (props.page==='history') return
  const id=++version
  const page=props.page
  error.value=''
  try {
    let path='events'
    if(page==='settings') path='settings'
    if(page==='trend') path='samples?dual=1&trend=1&from='+(Date.now()-300000)
    const r=await request(path)
    const data=await r.json()
    if(id!==version) return
    if(page==='settings') settings.value=data
    else if(page==='trend') {
      const api=await import('./chart.js')
      await nextTick()
      if(id!==version || !plot.value) return
      trend=data.reverse()
      chart=api.init(plot.value)
      observer=new ResizeObserver(()=>chart?.resize())
      observer.observe(plot.value)
      draw()
    } else rows.value=data
  } catch(e) { if(id===version) error.value=e.message }
}
function dispose() {
  version++
  observer?.disconnect()
  chart?.dispose()
  chart=null
}
watch(()=>props.page,()=>{ dispose(); rows.value=[]; load() },{immediate:true})
onUnmounted(dispose)
</script>

<template>
  <section class="page">
    <h2>{{ tabs.find(t=>t[0]===page)[1] }} · {{ page==='alarms'?'系統事件':'雙向輸送' }}</h2>
    <p v-if="error" role="alert" class="error">{{ error }}</p>
    <template v-if="page==='trend'">
      <div class="filters">
        <label>最近 5 分鐘<select v-model="metric" @change="draw"><option v-for="(v,k) in fields" :key="k" :value="k">{{ v }}</option></select></label>
        <span style="color:#52e2bd">● 進料 ID 02</span><span style="color:#74caff">● 卸料 ID 03</span>
      </div>
      <div class="chart" ref="plot"></div>
    </template>
    <History v-if="page==='history'" dual :version="state.completedVersion" :failure="state.completedError" @session-ended="emit('session-ended')" />
    <template v-if="page==='alarms'">
      <div class="filters"><button @click="load()">重新整理</button></div>
      <div class="table-wrap"><table><thead><tr><th>時間</th><th>類別</th><th>事件</th></tr></thead>
        <tbody><tr v-for="r in rows" :key="r.id"><td>{{ time(r.ts) }}</td><td :class="{warning:r.level==='alarm'}">{{ r.level==='alarm'?'警報':'操作' }}</td><td>{{ r.message }}</td></tr></tbody>
      </table></div>
    </template>
    <SettingsTabs v-if="page==='settings'" @session-ended="emit('session-ended')">
      <dl v-if="settings" class="settings">
        <dt>模式</dt><dd>{{ state.relayTest?'實體繼電器空載測試':'RS485 聯動，GPIO 停用' }}</dd>
        <dt>進料</dt><dd>ID 02 · Q1 / GPIO17</dd>
        <dt>卸料</dt><dd>ID 03 · Q2 / GPIO27</dd>
        <dt>RS485</dt><dd>{{ settings.serial.path }} · {{ settings.serial.baudRate }} 8N1</dd>
        <dt>讀取</dt><dd>FC04 · 100–119 · 每 {{ settings.period }} ms 取樣</dd>
        <dt>流量與導電率</dt><dd>請在 Q 系列雙路模擬視窗設定</dd>
      </dl>
    </SettingsTabs>
  </section>
</template>
<style scoped>
.page { overflow:auto }
td:first-child { white-space:nowrap }
</style>
