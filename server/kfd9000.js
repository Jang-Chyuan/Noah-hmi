// Port 2 only. Reference: L_MAG_B V104 FC04 measurement layout.
// This identifies compatible readings, not a unique hardware model.
export const kfdProfile={model:'KFD9000',fc:4,address:4112,count:22}
export function decodeKfd(b) {
  if (!Buffer.isBuffer(b) || b.length!==44) throw Error('KFD9000 回覆長度不符')
  const flow=b.readFloatBE(0), speed=b.readFloatBE(4), percent=b.readFloatBE(8), ratio=b.readFloatBE(12)
  const forward=b.readFloatBE(20), reverse=b.readFloatBE(28)
  const alarms=[36,38,40,42].map(i=>b.readUInt16BE(i))
  if (b.readUInt16BE(32)!==5 || b.readUInt16BE(34)!==1)
    throw Error('無法確認 KFD9000 單位，須為 m³/h、m³')
  if (![flow,speed,percent,ratio,forward,reverse].every(Number.isFinite) ||
      forward<0 || forward>=1 || reverse<0 || reverse>=1 || alarms.some(n=>n>1))
    throw Error('KFD9000 量測或警報格式不符')
  return {flow,speed,percent,ratio,forward:b.readUInt32BE(16)+forward,
    reverse:b.readUInt32BE(24)+reverse,alarms}
}

export async function readKfd(client) {
  const {buffer}=await client.readInputRegisters(kfdProfile.address,kfdProfile.count)
  return decodeKfd(buffer)
}
