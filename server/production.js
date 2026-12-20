import ModbusRTU from 'modbus-serial'
import {port2} from './port2.js'
import {readKfd,kfdProfile} from './kfd9000.js'

const format={baudRate:9600,parity:'none',dataBits:8,stopBits:1}
const profile={path:port2,slaveId:1,...format,...kfdProfile}
const alarms=['上限','下限','空管 FGP','系統']

export function productionStations(serial){
  if(!Object.keys(profile).every(k=>serial?.[k]===profile[k]))
    throw Error('正式模式限 PORT 2 KFD9000 ID 1，9600 8N1，FC04 4112–4133')
  const id=serial.outboundId
  if(id!==null && (!Number.isInteger(id) || id<2 || id>247 ||
      !['forward','reverse'].includes(serial.outboundCounter))) throw Error('卸料須指定獨立實表站號與方向')
  return [1,id]
}

// One master polls each assigned station once, using that meter's own counter.
export function productionMeter(serial,build=()=>new ModbusRTU()){
  const stations=productionStations(serial)
  let client
  const cache=new Map()
  function close(){
    const old=client
    client=null
    cache.clear()
    if(old?.isOpen) old.close(()=>{})
  }
  async function sample(){
    const received=Date.now()
    const readings=[],errors=[]
    for(const [index,id] of stations.entries()){
      if(id===null){readings.push(null); continue}
      let raw
      try{
        if(!client?.isOpen){
          client=build()
          client.on('error',()=>{})
          client.setTimeout(350)
          await client.connectRTUBuffered(port2,{...format,lock:true})
        }
        client.setID(id)
        raw=await readKfd(client)
        if(Date.now()-received>1000 || Date.now()<received) throw Error('實表讀值逾時')
      }catch(e){
        close()
        throw Error('PORT 2 ID '+id+' '+e.message)
      }
      cache.set(id,{...raw,ts:received})
      const triggered=alarms.filter((_,i)=>raw.alarms[i])
      if(triggered.length) errors.push('ID '+id+' 警報 · '+triggered.join('、'))
      const reverse=index===1 && serial.outboundCounter==='reverse'
      const flow=reverse ? -raw.flow : raw.flow
      if(flow<0 || flow>35) errors.push('ID '+id+' 流向或量程異常')
      const liters=Math.round((reverse?raw.reverse:raw.forward)*1e6)/1000
      readings.push({station:id,liters,flow,ec:null})
    }
    if(errors.length) throw Error(errors.join(' / '))
    return {panel:'KFD9000',received,pair:{readings},flow:null,total:null,conductivity:null}
  }
  function live(id=1){
    const reading=cache.get(id)
    const ok=reading && Date.now()>=reading.ts && Date.now()-reading.ts<1300
    return {kfd:true,production:true,status:'idle',saved:{...profile,slaveId:id},
      ...(ok?{reading}:{offline:'等待 PORT 2 ID '+id+' 有效回覆'})}
  }
  return {sample,live,close}
}
