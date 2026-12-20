<script setup>
import OperatingMode from './OperatingMode.vue'
import SettingsTabs from './SettingsTabs.vue'
import { ref, watch, onUnmounted, nextTick } from 'vue'
import { tabs } from './PanelNav.vue'
import History from './History.vue'
import { time } from './time.js'

const props = defineProps({ page:String, state:Object })
const emit = defineEmits(['session-ended'])
const rows = ref([]), settings = ref(null)
const error = ref(''), plot = ref(null), metric = ref('flow')
const fields = { flow:'瞬時流量 L/min', meter:'流量計總累積 L', density:'流體密度設定值 kg/L' }
let chart, observer, version = 0, trend = []

function label(i){
  if(props.state.production) return i===2?'進料 ID 1':props.state.stations[1]?'卸料 ID '+props.state.stations[1]:'卸料未指定'
  return i===2?'進料 ID 02':'卸料 ID 03'
}
function draw() {
  if (!chart) return
  chart.setOption({
    color:['#52e2bd','#74caff'], tooltip:{trigger:'axis'},
    grid:{left:15, right:25, top:18, bottom:10, containLabel:true},
    xAxis:{type:'category', data:trend.map(r => time(r.ts)), axisLabel:{formatter:v=>v.replace(' ','\n'),color:'#adc1d1',hideOverlap:true}},
    yAxis:{type:'value',axisLabel:{color:'#adc1d1'},splitLine:{lineStyle:{color:'#314659'}}},
    series:metric.value==='density'?[{type:'line',name:fields.density,step:'end',showSymbol:false,data:trend.map(r=>r.density)}]:[2,3].map(i => ({type:'line',name:label(i),
      showSymbol:false,data:trend.map(r=>r[metric.value+i])}))
  },{replaceMerge:['series']})
}
watch(()=>props.state.ts, ts=>{
  const d=props.state.dual
  if(!chart || !d || !ts || trend.at(-1)?.ts>=ts) return
  const row={ts,density:props.state.density}
  for(const [i,l] of d.lanes.entries()) for(const k of ['flow','meter'])
    row[k+(i+2)]=d.ready && l.station!==null?l[k]:null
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
        <span v-if="metric==='density'">進料、卸料共用設定值</span>
        <template v-else><span style="color:#52e2bd">● {{ label(2) }}</span><span style="color:#74caff">● {{ label(3) }}</span></template>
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
      <OperatingMode v-if="settings" @saved="settings.selected=$event" :settings="settings" @session-ended="emit('session-ended')" />
    </SettingsTabs>
  </section>
</template>
<style scoped>
.page { overflow:auto }
td:first-child { white-space:nowrap }
</style>
