import {kfdProfile, readKfd} from './kfd9000.js'
import ModbusRTU from 'modbus-serial'
import {readFileSync, writeFileSync, renameSync} from 'node:fs'
import {setTimeout as delay} from 'node:timers/promises'

export const port2 = '/dev/serial/by-id/usb-FTDI_USB__-__Serial_Converter_FT8LB8Z8-if01-port0'
const formats = [9600,19200,4800,38400,2400,115200,57600].flatMap(baudRate =>
  [['none',1],['even',1],['odd',1],['none',2]].map(([parity,stopBits]) =>
    ({baudRate,parity,stopBits,dataBits:8})))
const same = (a,b) => Object.keys(a).every(k => a[k] === b?.[k])
const common=formats.filter(f=>[9600,19200].includes(f.baudRate) &&
  f.stopBits===1 && ['none','even'].includes(f.parity))

function* candidates(saved,full,second) {
  if(second){
    yield {stage:4,format:formats[0],first:2,last:247,total:246}
    return
  }
  if (full) {
    // Retest common IDs too in case wiring was corrected during the pause.
    for (const [first,last] of [[1,10],[11,247]]) {
      for (const format of formats) yield {stage:3,format,first,last,total:formats.length*247}
    }
    return
  }
  const previous=formats.find(f=>same(f,saved))
  if (previous) yield {stage:1,format:previous,first:saved.slaveId,last:saved.slaveId,total:1}
  for (const format of common) yield {stage:2,format,first:1,last:10,total:common.length*10}
}

function timeout(format,bytes) {
  return Math.ceil(bytes*11000/format.baudRate)+90
}

async function identify(client,format,cancelled) {
  client.setTimeout(timeout(format,57))
  try {
    await readKfd(client)
    await delay(25)
    if(cancelled()) return
    return await readKfd(client)
  } catch { return null }
}

async function probe(client,fc,address) {
  try {
    const reply = fc===4 ? await client.readInputRegisters(address,2)
                         : await client.readHoldingRegisters(address,2)
    return reply.buffer.length===4 ? 'ok' : 'invalid'
  } catch(e) {
    return e.modbusCode ? 'exception' : 'invalid'
  }
}

export async function detect(saved,progress,cancelled,build=()=>new ModbusRTU(),full=false,second=false) {
  let checked=0, exception=false
  for (const {stage,format,first,last,total} of candidates(saved,full,second)) {
    if (cancelled()) return
    const client=build()
    let failed=false
    client.on('error',()=>{failed=true})

    try {
      await client.connectRTUBuffered(port2,{...format,lock:true})
      for (let slaveId=first;slaveId<=last;slaveId++) {
        const params={...format,slaveId}
        progress({...params,stage,checked:stage===1 ? 1 : ++checked,total})
        client.setID(slaveId)
        if (cancelled()) return
        await delay(Math.max(5,Math.ceil(44000/format.baudRate)))
        if (await identify(client,format,cancelled)) return {...params,...kfdProfile}
        if(second) continue
        client.setTimeout(timeout(format,17))
        // Try both read functions even when the first request times out.
        const retry=stage===1
        for (const fc of retry && saved.fc===3 ? [3,4] : [4,3]) {
          for (const address of retry && saved.address===0 ? [0,100] : [100,0]) {
            if (cancelled()) return
            if (failed || !client.isOpen) throw Error('PORT 2 已斷線')
            await delay(Math.max(5,Math.ceil(44000/format.baudRate)))
            const result=await probe(client,fc,address)
            if (result==='invalid') break
            if (result==='exception') { exception=true; continue }
            await delay(25)
            if (cancelled()) return
            if (await probe(client,fc,address)==='ok') return {...params,fc,address}
          }
        }
      }
    } finally {
      if (client.isOpen) await new Promise(resolve=>client.close(resolve))
    }
  }
  if (second) throw Error('找不到第二台相容實表，請確認站號不同、9600 8N1 及接線')
  if (!full) return null
  throw Error(exception?'收到 Modbus 例外回覆，請核對流量計暫存器表':'未偵測到設備，請檢查電源、A/B 接線與 Modbus RTU 模式')
}

export function detector(file,scan=detect,build=()=>new ModbusRTU()) {
  let saved=null
  try {
    const p=JSON.parse(readFileSync(file,'utf8'))
    if (formats.some(f=>same(f,p)) && Number.isInteger(p.slaveId) && p.slaveId>=1 && p.slaveId<=247 &&
        ((!p.model && [3,4].includes(p.fc) && [0,100].includes(p.address)) || same(kfdProfile,p))) saved=p
  } catch(e) { if(e.code!=='ENOENT') console.warn('PORT 2 設定讀取失敗',e.message) }
  let status='idle',current=null,message='',cancel=false
  let pending=null,candidate=null
  const state=()=>({status,current,message,saved,candidate,staged:true,kfd:true})
  function save(profile){
    const next={...profile,verifiedAt:Date.now()}
    writeFileSync(file+'.tmp',JSON.stringify(next)+'\n',{mode:0o600})
    renameSync(file+'.tmp',file)
    saved=next
  }
  async function sample(){
    const format=formats.find(f=>same(f,saved)) || formats[0]
    const slaveId=saved?.slaveId ?? 1
    const client=build()
    client.on('error',()=>{})
    try {
      await client.connectRTUBuffered(port2,{...format,lock:true})
      client.setID(slaveId)
      client.setTimeout(timeout(format,57)+200)
      const value=await readKfd(client)
      if(!same(kfdProfile,saved)){
        await delay(25)
        const confirmed=await readKfd(client)
        save({...format,slaveId,...kfdProfile})
        return confirmed
      }
      return value
    } finally {
      if(client.isOpen) await new Promise(resolve=>client.close(resolve))
    }
  }
  async function live(){
    if(status==='running' || status==='awaiting') return state()
    if(!pending) pending=sample().finally(()=>{pending=null})
    try {
      const reading=await pending
      if(status==='running') return state()
      return {...state(),reading:{...reading,ts:Date.now()}}
    } catch(e) {
      return {...state(),offline:e.message?.startsWith('KFD9000') || e.message?.startsWith('無法確認') ?
        e.message : 'PORT 2 未取得有效讀值，請檢查接線、站號與通訊格式'}
    }
  }
  function stop(){
    cancel=true
    if(status==='awaiting') status='cancelled'
  }
  async function start(full=false,second=false){
    if(full && status!=='awaiting') throw Error('請先執行快速搜尋')
    if(status==='running') throw Error('PORT 2 偵測中')
    candidate=null
    status='running'
    current=null
    cancel=false
    message=''
    try {
      if(pending) await pending.catch(()=>{})
      if(cancel) return
      const profile=await scan(saved,p=>{current=p},()=>cancel,build,full,second)
      if(cancel) return
      if(profile===null){
        status='awaiting'
        return
      }
      if(second){
        candidate=profile.slaveId
        status='found'
        return
      }
      save(profile)
      status='success'
    } catch(e) {
      status='failed'
      message=/cannot open|lock port/i.test(e.message)
        ? '無法開啟 PORT 2，請確認轉換器、權限及是否有其他程式占用'
        : e.message
    } finally {
      if(cancel) status='cancelled'
    }
  }
  return {state,start,stop,live}
}
