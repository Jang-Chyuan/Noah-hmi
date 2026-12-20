import ModbusRTU from 'modbus-serial'

// Q V1.5 FC04 100..119, big endian. The RTU transport validates the CRC.
export function decodePairMeter(b) {
  if (!Buffer.isBuffer(b) || b.length!==40) throw Error('回覆長度錯誤')
  if (b.readUInt16BE(38)) throw Error('流量計警報 '+b.readUInt16BE(38))
  if (b.readUInt16BE(32)!==1 || b.readUInt16BE(34)!==2 || b.readUInt16BE(36)!==1)
    throw Error('請設定 m³/h 及 m³ 累積單位')
  const flow=b.readFloatBE(0),ec=b.readFloatBE(12)
  const fraction=b.readUInt32BE(20)
  if (![flow,ec,b.readFloatBE(4),b.readFloatBE(8)].every(Number.isFinite) ||
      flow<0 || flow>35 || ec<0 || fraction>999 || b.readUInt32BE(28)>999)
    throw Error('量測超出範圍')
  return {flow,ec,liters:b.readUInt32BE(16)*1000+fraction}
}
export function realPair(path, build=()=>new ModbusRTU()) {
  let client
  function close(){
    const old=client
    client=null
    if(old?.isOpen) old.close(()=>{})
  }
  async function sample(){
    const received=Date.now()
    const readings=[]
    for(const id of [2,3]){
      try {
        if(!client?.isOpen) {
          client=build()
          client.setTimeout(350)
          await client.connectRTUBuffered(path,{baudRate:9600,parity:'none',dataBits:8,stopBits:1,lock:true})
          client.on?.('error',()=>{})
        }
        client.setID(id)
        const {buffer}=await client.readInputRegisters(100,20)
        readings.push(decodePairMeter(buffer))
      } catch(e) {
        close()
        throw Error('ID 0'+id+' '+e.message)
      }
    }
    if(Date.now()-received>1000 || Date.now()<received) throw Error('雙表讀值逾時')
    return {panel:'physical',received,pair:{readings},flow:null,total:null,conductivity:null}
  }
  return {sample,close}
}
