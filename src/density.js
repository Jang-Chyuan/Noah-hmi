export function validDensity(n){
  return Number.isFinite(n) && n>0 && Number(n.toFixed(3))===n
}

export function densityRequirement(value,saved){
  if(!validDensity(value)) return '請輸入大於零的流體密度，最多三位小數'
  return value===saved?'':'流體密度尚未儲存或已變更，請確認'
}

export function densityLocked(state){
  return !!(state.pump || ['running','stopped'].includes(state.batch?.status) ||
    state.dual?.busy || state.dual?.lanes.some(l=>l.running || l.limit!=null || (l.partner && l.done<l.target)))
}
