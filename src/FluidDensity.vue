<script setup>
import {ref} from 'vue'
const props=defineProps({value:Number})
const emit=defineEmits(['saved','session-ended'])
const draft=ref(props.value ?? ''), busy=ref(false), message=ref('')
async function save(density){
  if(busy.value) return
  busy.value=true
  message.value=''
  try{
    const res=await fetch('/api/settings/density',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({density})})
    if(res.status===401) return emit('session-ended')
    const data=await res.json()
    if(!res.ok) throw Error(data.error)
    draft.value=data.density ?? ''
    emit('saved',data.density)
    message.value=data.density==null?'已清除':'已儲存'
  }catch(e){message.value=e.message}
  finally{busy.value=false}
}
</script>
<template>
  <form class="density-form" @submit.prevent="save(draft)">
    <label>流體密度 <input v-model.number="draft" type="number" inputmode="decimal" min="0.001" step="0.001" required placeholder="未設定" :disabled="busy" @input="message=''"> kg/L</label>
    <button type="submit" class="auto" :disabled="busy || draft===value || draft===''">儲存密度</button>
    <button type="button" :disabled="busy || value==null" @click="save(null)">清除設定</button>
    <span role="status">{{ message }}</span>
    <small>手動設定，進料與卸料共用。各運作模式分開儲存，啟動前必填，達標停機仍按公升計算。</small>
  </form>
</template>
<style scoped>
.density-form{display:flex;align-items:center;flex-wrap:wrap;gap:10px;padding:14px;margin-bottom:14px;border:1px solid #436579;border-radius:10px;background:#102b39}
.density-form input{width:140px;height:44px;margin:0 6px;padding:6px 10px;color:#eefaff;background:#101c27;border:1px solid #6399af;border-radius:6px;font:inherit}
small{flex-basis:100%;color:#b5ccda}
</style>
