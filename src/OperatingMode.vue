<script setup>
import FluidDensity from './FluidDensity.vue'
import Port2 from './Port2.vue'
import {ref} from 'vue'
const props=defineProps({settings:Object})
const emit=defineEmits(['session-ended','saved'])
const options=[
  {id:'q485-relay',name:'RS485 繼電器測試',source:'PORT 4 · 模擬 ID 02、03',output:'空載啟用'},
  {id:'production',name:'正式運轉',source:'PORT 2 · 實體流量計 ID 1',output:'繼電器控制'}
]
const current=options.find(o=>o.id===props.settings.mode)
const saved=ref(props.settings.selected)
const choice=ref(saved.value)
const busy=ref(false),error=ref(''),notice=ref('')
async function save(){
  busy.value=true
  error.value=notice.value=''
  try{
    const response=await fetch('/api/settings/mode',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({mode:choice.value})})
    if(response.status===401) return emit('session-ended')
    const data=await response.json()
    if(!response.ok) throw Error(data.error)
    saved.value=data.selected
    emit('saved',data.selected)
    notice.value='已儲存。現行輸出未變更。'
  }catch(e){error.value=e.message}
  finally{busy.value=false}
}
</script>
<template>
  <section class="mode">
    <FluidDensity :value="settings.density" @saved="settings.density=$event" @session-ended="emit('session-ended')" />
    <Port2 :relay-test="settings.mode==='q485-relay'" :outbound-id="settings.outboundId" @assigned="settings.outboundId=$event" :production="settings.mode==='production'" v-if="settings.mode!=='hardware'" @session-ended="emit('session-ended')" />
    <h2>運作模式 <small>目前運作 · {{ current?.name || '尚未套用' }}</small></h2>
    <div class="choices">
      <label v-for="o in options" :key="o.id" :class="{selected:choice===o.id}">
        <input v-model="choice" type="radio" name="mode" :value="o.id" :disabled="busy" @change="notice=error=''">
        <span><b>{{ o.name }}</b><br>{{ o.source }}</span><strong>{{ o.output }}</strong>
      </label>
    </div>
    <p v-if="choice==='production'" class="warning">進料使用 ID 1，另指定獨立卸料表後可同時輸送。啟動前請關閉模擬器，確認各表流向、急停及現場保護。</p>
    <p v-else>僅限繼電器接點空載，PORT 1 連接 PORT 4。請勿連接馬達。</p>
    <div class="actions">
      <button class="auto" :disabled="busy || saved===choice" @click="save">儲存下次啟動模式</button>
      <span>已設定 · {{ options.find(o=>o.id===saved)?.name }}　{{ notice }}</span>
    </div>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <p>停機後透過 start-hmi.sh 重新啟動服務才會套用。重新整理網頁不會切換模式。</p>
    <p v-if="choice==='production'">PORT 2　9600 8N1　FC04 · 4112–4133　｜　進料 ID 1 / GPIO17　卸料 {{ settings.outboundId ? 'ID '+settings.outboundId+' / GPIO27':'未指定 · GPIO27 停用' }}</p>
    <p v-else>PORT 1　9600 8N1　FC04 · 100–119　｜　進料 ID 02 / GPIO17　卸料 ID 03 / GPIO27　高電位吸合</p>
  </section>
</template>
<style scoped>
.mode{overflow:auto;padding:8px;color:var(--muted);font-size:15px}
h2{font-size:18px;color:white;margin:4px 0 14px}
small{margin-left:16px;color:#65dcc7}
.choices{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,310px),1fr));gap:12px}
label,.actions{display:flex;gap:12px;align-items:center}
label{padding:15px 12px;cursor:pointer;border:1px solid #496275;border-radius:10px;line-height:1.8}
input{width:21px;height:21px;accent-color:#5ce1c5}
b{font-size:17px;color:white}
strong{margin-left:auto;font-size:14px;white-space:nowrap}
.selected{border-color:#52ddc0;background:#17383e;color:#96f4de}
.actions{flex-wrap:wrap}
button{border:1px solid #4383a6;border-radius:7px;padding:8px 14px;color:white}
</style>
