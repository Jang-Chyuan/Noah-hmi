<script setup>
import {ref,computed,onMounted,onUnmounted} from 'vue'
defineProps({production:Boolean,outboundId:Number,relayTest:Boolean})
const outbound=ref(false),counter=ref('')
const emit=defineEmits(['session-ended','assigned'])
const scan=ref({}),busy=ref(false),error=ref('')
const format=p=>`站號 ${p.slaveId}　${p.baudRate} bps　8${p.parity[0].toUpperCase()}${p.stopBits}`
const stages=['','驗證上次設定','快速搜尋','完整掃描','搜尋卸料表']
const reading=computed(()=>scan.value.reading)
const alarmNames=['上限','下限','空管 FGP','系統']
let timer,controller,disposed=false
async function refresh(action){
  clearTimeout(timer)
  if(action==='second') counter.value=''
  controller?.abort()
  const request=controller=new AbortController()
  const timeout=setTimeout(()=>request.abort(),3000)
  busy.value=action!=='live'
  if(busy.value) scan.value={...scan.value,reading:null}
  try {
    const response=await fetch('/api/settings/port2',{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,outbound:outbound.value,id:scan.value.candidate,counter:counter.value}),
      signal:request.signal,cache:'no-store'
    })
    if(request!==controller) return
    if(response.status===401) return emit('session-ended')
    if(response.status===404) throw Error('請於停機後重新啟動 HMI 服務以使用偵測功能')
    const data=await response.json()
    if(request!==controller) return
    if(!response.ok) throw Error(data.error)
    if(!data.kfd) throw Error('請於停機後重新啟動 HMI 服務以啟用實表監看')
    if(data.assigned) emit('assigned',data.assigned)
    scan.value=data
    error.value=''
  } catch(e){
    if(request!==controller) return
    scan.value={...scan.value,reading:null}
    error.value=request.signal.aborted?'監看逾時，正在重試':e.message
  }
  finally{
    clearTimeout(timeout)
    if(request!==controller) return
    busy.value=false
    if(!disposed) timer=setTimeout(()=>refresh('live'),error.value?2500:scan.value.status==='running'?500:900)
  }
}
onMounted(()=>refresh('live'))
onUnmounted(()=>{disposed=true;controller?.abort();clearTimeout(timer)})
</script>
<template>
  <section class="meter">
    <div class="bar">
      <b>PORT 2 · 實表監看</b>
      <strong v-if="reading">● KFD9000 相容 · 已連線</strong>
      <span v-else-if="scan.offline" role="alert">未連線或格式不符</span>
      <strong v-if="production">正式運轉 · 專用輪詢</strong>
      <button v-else-if="scan.status==='running'" :disabled="busy" @click="refresh('stop')">取消偵測</button>
      <button v-else :disabled="busy || !scan.staged" @click="refresh('start')">{{ scan.status==='awaiting'?'重新快速搜尋':'自動偵測 485 通訊參數' }}</button>
    </div>
    <div class="bar" v-if="production && outboundId">
      <button class="secondary" :disabled="!outbound" @click="outbound=false;refresh('live')">進料 ID 1</button>
      <button class="secondary" :disabled="outbound" @click="outbound=true;refresh('live')">卸料 ID {{ outboundId }}</button>
    </div>
    <template v-if="reading">
      <div class="measurements">
        <div>瞬時流量<b>{{ reading.flow.toFixed(3) }} m³/h</b>{{ (reading.flow*1000/60).toFixed(2) }} L/min</div>
        <div v-for="key in ['forward','reverse']" :key="key">{{ key==='forward'?'正向':'反向' }}累積
          <b>{{ (reading[key]*1000).toFixed(3) }} L</b>{{ reading[key].toFixed(6) }} m³</div>
      </div>
      <p>流速 {{ reading.speed.toFixed(3) }} m/s　流量百分比 {{ reading.percent.toFixed(2) }}%　電導比 {{ reading.ratio.toFixed(3) }}</p>
      <div class="bar">
        <span v-for="(name,i) in alarmNames" :key="name" :class="{alarm:reading.alarms[i]}">
          {{ name }} · {{ reading.alarms[i]?'警報':'正常' }}
        </span>
        <small>更新 {{ new Date(reading.ts).toLocaleTimeString('zh-TW',{hour12:false}) }}</small>
      </div>
    </template>
    <p v-else-if="scan.offline && !error" role="alert">{{ scan.offline }}，自動重試中</p>
    <div v-if="relayTest && scan.status!=='running'" class="bar">
      <button class="secondary" :disabled="busy" @click="refresh('second')">搜尋第二台流量計</button>
      <span>{{ outboundId?'已指定卸料 ID '+outboundId:'正式模式卸料表未指定 · GPIO27 停用' }}</span>
    </div>
    <div class="bar" v-if="scan.status==='found' && scan.candidate!==outboundId">
      <span>已找到 ID {{ scan.candidate }}，請核對卸料表及流向</span>
      <select v-model="counter" aria-label="卸料使用的累積方向">
        <option value="">請選擇累積方向</option>
        <option value="forward">正向累積（正流量）</option>
        <option value="reverse">反向累積（負流量）</option>
      </select>
      <button :disabled="busy || !counter" @click="refresh('assign')">確認指定給卸料 GPIO27</button>
    </div>
    <div role="status">
      <template v-if="scan.status==='running'">

        <template v-if="scan.current">
          <strong><template v-if="scan.current.stage!==4">第 {{ scan.current.stage }} 階段 · </template>{{ stages[scan.current.stage] }}</strong>
          {{ format(scan.current) }}
          <progress :value="scan.current.checked" :max="scan.current.total"/>
          {{ scan.current.checked }} / {{ scan.current.total }}
        </template>
      </template>
      <template v-if="scan.status==='awaiting'">
        <p>快速搜尋未找到流量計。請檢查電源與 A/B 接線，是否繼續完整掃描？</p>
        <div class="bar">
          <button :disabled="busy" @click="refresh('full')">開始完整掃描（約 40 分鐘）</button>
          <button class="secondary" :disabled="busy" @click="refresh('stop')">暫不掃描</button>
        </div>
      </template>
      <strong v-if="scan.status==='success' && !scan.offline && !error">{{ stages[scan.current?.stage] }}成功，已儲存</strong>
      <span v-if="scan.status==='cancelled'">已取消，設定未變更</span>
      <p v-if="scan.saved"><template v-if="scan.saved.verifiedAt">上次辨識　{{ new Date(scan.saved.verifiedAt).toLocaleString('zh-TW') }}<br></template>
        <strong>{{ format(scan.saved) }}</strong>　Modbus RTU · FC0{{ scan.saved.fc }} · 位址 {{ scan.saved.address }} 起 {{ scan.saved.count || 2 }} 筆</p>
    </div>
    <p v-if="error || scan.status==='failed'" role="alert">{{ error || scan.message }}</p>
    <span v-if="production">各表分別供對應繼電器控制使用，正式運轉期間停用掃描。</span>
    <span v-else>每秒唯讀，未連動輸送控制。流量與累積量待通液核對。</span>
  </section>
</template>
<style scoped>
.meter{padding:14px;margin-bottom:16px;border:1px solid #43657b;border-radius:10px;background:#102a39;line-height:1.6}
.bar{display:flex;align-items:center;gap:16px;flex-wrap:wrap;margin-bottom:8px}
b{font-size:18px;color:white}
button{background:#096c65;border:1px solid #5ce1c5;color:white;border-radius:8px;padding:10px 16px;font-size:16px}
.measurements{display:grid;grid-template-columns:repeat(auto-fit,minmax(155px,1fr));gap:8px}
.measurements div{padding:8px 12px;border-radius:8px;background:#091e2b;font-variant-numeric:tabular-nums}
.measurements b{display:block;color:#81f0db;font-size:20px}
.bar .alarm{background:#652d21;color:#ffdfbc;border-radius:5px;padding:3px 8px;font-weight:bold}
.bar small{margin-left:auto}
.secondary{background:transparent;border-color:#7999a8}
progress{accent-color:#5ce1c5;margin:0 10px}
strong{color:#76f1d4}
p{margin:6px 0}
[role=alert]{color:#ffad91;overflow-wrap:anywhere}
</style>
