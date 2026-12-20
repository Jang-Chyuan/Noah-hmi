import {computed,reactive,ref,watch} from 'vue'
import {densityLocked,densityRequirement,validDensity} from './density.js'

// Both lane inputs edit the same setting. Ignore unrelated live meter updates.
export function useDensity(state,online,emit){
  const draft=ref(''),saving=ref(false),error=ref('')
  watch([()=>state.value.density,()=>state.value.densityReset],([value])=>{
    draft.value=value ?? ''
    error.value=''
  },{immediate:true})
  const locked=computed(()=>!online.value || densityLocked(state.value) || saving.value)
  const missing=computed(()=>saving.value?'正在儲存密度':densityRequirement(draft.value,state.value.density))
  async function save(){
    if(locked.value || !validDensity(draft.value) || draft.value===state.value.density) return
    saving.value=true
    error.value=''
    try{
      const res=await fetch('/api/settings/density',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({density:draft.value})})
      if(res.status===401) return emit('session-ended')
      if(!res.ok) throw Error((await res.json()).error)
    }catch(e){error.value=e.message}
    finally{saving.value=false}
  }
  return reactive({draft,locked,missing,save,error})
}
