<script setup>
import ExportExcel from './ExportExcel.vue'
import { ref, watch, onMounted } from 'vue'
import DateField from './DateField.vue'
import { time, dateRange } from './time.js'
const props=defineProps({dual:Boolean, version:Number, failure:String})
const emit=defineEmits(['session-ended'])
const mode=ref('completed'), direction=ref('all'), from=ref(''), to=ref('')
const rows=ref([]), error=ref('')
let generation=0
const amount=n=>n==null?'—':n.toLocaleString('zh-TW',{maximumFractionDigits:3})

async function query() {
  const id=++generation
  error.value=''
  try {
    const params=dateRange(from.value,to.value)
    const completed=mode.value==='completed'
    if(completed) {
      params.set('direction',direction.value)
    } else if(props.dual) params.set('dual','1')
    const path=completed?'completed':'samples'
    const r=await fetch('/api/'+path+'?'+params)
    if(r.status===401) return emit('session-ended')
    if(!r.ok) throw Error((await r.json().catch(()=>null))?.error || '查詢失敗')
    const data=await r.json()
    if(id===generation) rows.value=data
  } catch(e) { if(id===generation) error.value=e.message }
}
watch([mode,direction],()=>{rows.value=[]; query()})
watch(()=>props.version,()=>{if(mode.value==='completed') query()})
onMounted(()=>query())
</script>
<template>
  <div class="history-bar">
    <div class="choices" role="group" aria-label="紀錄類型">
      <button :aria-pressed="mode==='completed'" @click="mode='completed'">達標批次</button>
      <button :aria-pressed="mode==='samples'" @click="mode='samples'">即時取樣</button>
    </div>
    <div class="choices directions" v-if="mode==='completed'" role="group" aria-label="輸送方向">
      <button v-for="(name,key) in {all:'全部',inbound:'進料',outbound:'卸料'}" :key="key"
        :aria-pressed="direction===key" @click="direction=key">{{ name }}</button>
    </div>
  </div>
  <div class="filters">
    <DateField v-model="from" label="起日"/><DateField v-model="to" label="迄日"/>
    <button @click="query()">查詢</button><ExportExcel :mode="mode" :direction="direction" :from="from" :to="to" :dual="dual" @session-ended="emit('session-ended')"/>
  </div>
  <div v-if="error || failure" class="error" role="alert">{{ error || failure }}</div>
  <small v-if="mode==='completed'">依達標時間由新到舊排列，顯示最近 500 筆。中途停止或續跑的批次不列入。重量 = 流體密度 × 本次量。</small>
  <div class="table-wrap">
    <table v-if="mode==='completed'">
      <thead><tr><th>方向 / 站號</th><th>廠商</th><th>開始前累計 L</th><th>開始時間</th><th>本次量 L</th><th>流體密度 kg/L</th><th>重量 kg</th><th aria-sort="descending">達標時間 ↓</th><th>達標後累計 L</th></tr></thead>
      <tbody>
        <tr v-for="r in rows" :key="r.id">
          <td>{{ r.direction==='inbound'?'進料':'卸料' }} · {{ r.station?'ID '+String(r.station).padStart(2,'0'):'模擬' }}</td>
          <td class="partner-name">{{ r.partner_name || '未選擇' }}</td>
          <td>{{ amount(r.before_l) }}</td><td>{{ time(r.started) }}</td>
          <td class="ok">{{ amount(r.liters) }}</td>
          <td>{{ r.density?.toFixed(3) ?? '—' }}</td><td class="ok">{{ amount(r.weight_kg) }}</td><td>{{ time(r.reached) }}</td><td>{{ amount(r.after_l) }}</td>
        </tr>
        <tr v-if="!rows.length"><td colspan="9">查無達標批次</td></tr>
      </tbody>
    </table>
    <table v-else>
      <thead><tr><th>時間（最新 500 筆）</th>
        <template v-if="dual"><th>進料 L/min</th><th>進料總表 L</th><th>卸料 L/min</th><th>卸料總表 L</th><th>流體密度設定值 kg/L</th></template>
        <template v-else><th>L/min</th><th>L</th><th>流體密度設定值 kg/L</th><th>水泵輸出</th></template>
      </tr></thead>
      <tbody>
        <tr v-for="r in rows" :key="r.ts"><td>{{ time(r.ts) }}</td>
          <template v-if="dual"><template v-for="i in [2,3]" :key="i"><td>{{ r['flow'+i]?.toFixed(3) ?? '—' }}</td><td>{{ amount(r['meter'+i]) }}</td></template><td>{{ amount(r.density) }}</td></template>
          <template v-else><td>{{ r.flow?.toFixed(2) ?? '—' }}</td><td>{{ amount(r.total) }}</td><td>{{ amount(r.density) }}</td><td>{{ r.pump==null?'未知':r.pump?'啟動':'停止' }}</td></template>
        </tr>
        <tr v-if="!rows.length"><td :colspan="dual?6:5">查無紀錄</td></tr>
      </tbody>
    </table>
  </div>
</template>
<style scoped>
.history-bar,.choices {display:flex;align-items:center;gap:6px}
.history-bar {margin-bottom:9px;gap:18px;flex-wrap:wrap}
.choices button {background:#223848;color:#c2d8e8;border:1px solid #3e5668;border-radius:7px;padding:4px 18px;font-weight:600}
.choices button[aria-pressed=true] {color:#fff;background:#176455;border-color:#51dcb9}
.directions {border-left:1px solid #476072;padding-left:18px}
.directions button[aria-pressed=true] {background:#265b80;border-color:#79caff}
@media(max-height:600px),(max-width:650px){
 .history-bar {gap:7px;margin-bottom:5px}
 .directions {padding-left:6px}
 .choices button {min-height:36px;font-size:14px;padding:3px 10px}
}
small {color:var(--muted);margin-bottom:6px}
.partner-name {max-width:18em;overflow-wrap:anywhere}
td,th {font-variant-numeric:tabular-nums}
@media(max-width:900px){
 .filters {gap:5px;font-size:13px}
 .filters button,select {padding:4px 6px}
 td,th {font-size:13px;padding:6px}
}
</style>
