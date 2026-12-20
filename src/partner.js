// Start requirements shared by both HMI screens and HTTP handlers.
export function validTarget(value,whole=true) {
  return Number.isFinite(value) && value>=1 &&
    (!whole || (Number.isSafeInteger(value) && value<=9999000))
}

export function batchRequirement(confirmed,partnerId,target,outbound,whole=true) {
  if(confirmed!==true) return '請先勾選控制確認'
  if(!Number.isSafeInteger(partnerId) || partnerId<1) return outbound?'請選擇取料商':'請選擇供料商'
  if(!validTarget(target,whole)) return whole?'請輸入 1–9,999,000 L 的整數目標量':'請輸入至少 1 L 的目標量'
  return ''
}
