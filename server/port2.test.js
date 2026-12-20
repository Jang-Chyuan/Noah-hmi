import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {detector,detect,port2} from './port2.js'

const profile={baudRate:9600,parity:'none',stopBits:1,dataBits:8,slaveId:1,fc:3,address:100}
const reply={buffer:Buffer.alloc(4)}
function fake(){
  return {
    on(){},setTimeout(){},
    async connectRTUBuffered(path,opts){
      assert.equal(path,port2)
      assert.ok(path.endsWith('-if01-port0'))
      assert.equal(opts.lock,true)
      this.isOpen=true
    },
    setID(id){this.id=id},
    async readInputRegisters(){throw Object.assign(Error('illegal address'),{modbusCode:2})},
    async readHoldingRegisters(addr,count){
      this.reads=(this.reads||0)+1
      return addr===100 && count===2 ? reply : {buffer:Buffer.alloc(0)}
    },
    close(done){this.isOpen=false;done()}
  }
}
test('PORT 2 falls back to FC03 and requires two replies',async()=>{
  const client=fake()
  const found=await detect(null,()=>{},()=>false,()=>client)
  assert.deepEqual(found,profile)
  assert.equal(client.reads,2)
  assert.equal(client.isOpen,false)
})
test('bad confirmation rejected, cached station first, cancellation releases port',async()=>{
  const client=fake(),seen=[]
  let reads=0
  client.readHoldingRegisters=async()=>{ if(++reads===1) return reply; throw Error('CRC') }
  const found=await detect({...profile,slaveId:247},p=>seen.push(p.slaveId),()=>seen.length>1,()=>client)
  assert.equal(found,undefined)
  assert.deepEqual(seen,[247,1])
  assert.equal(client.isOpen,false)
})
test('cancel, conflict and failed retry preserve verified settings across restarts',async t=>{
  const dir=mkdtempSync(tmpdir()+'/port2-')
  t.after(()=>rmSync(dir,{recursive:true}))
  const file=dir+'/settings'
  const job=detector(file,async()=>profile)
  await job.start()
  const saved=job.state().saved
  assert.equal(saved.fc,3)
  const attempt=job.start()
  const conflict=assert.rejects(job.start(),/偵測中/)
  job.stop()
  await conflict
  await attempt
  assert.equal(job.state().status,'cancelled')
  const retry=detector(file,async()=>{throw Error('offline')})
  await retry.start()
  assert.equal(retry.state().status,'failed')
  assert.deepEqual(detector(file).state().saved,saved)
})

test('quick search stops at 40 combinations and releases PORT 2 until explicit confirmation',async t=>{
  const dir=mkdtempSync(tmpdir()+'/port2-')
  t.after(()=>rmSync(dir,{recursive:true}))
  const client=fake(), seen=[]
  client.readInputRegisters=client.readHoldingRegisters=async()=>({buffer:Buffer.alloc(0)})
  const job=detector(dir+'/settings',(saved,progress,cancelled,_,full)=>
    detect(saved,p=>{seen.push(p);progress(p)},cancelled,()=>client,full))
  await assert.rejects(job.start(true),/快速搜尋/)
  await job.start()
  assert.equal(job.state().status,'awaiting')
  assert.equal(client.isOpen,false)
  assert.equal(seen.length,40)
  assert.equal(new Set(seen.map(p=>[p.slaveId,p.baudRate,p.parity].join())).size,40)
  assert.ok(seen.every((p,i)=>p.stage===2 && p.checked===i+1 && p.total===40))
  client.readInputRegisters=async()=>reply
  await job.start(true)
  assert.equal(job.state().status,'success')
  assert.equal(job.state().current.stage,3)
  assert.equal(job.state().current.total,6916)
  assert.equal(job.state().current.checked,1)
  assert.equal(client.isOpen,false)
})

test('declining full scan ends the prompt without starting a new request',async()=>{
  let calls=0
  const job=detector(tmpdir()+'/port2-unused-'+process.pid,async()=>{calls++;return null})
  await job.start()
  job.stop()
  assert.equal(job.state().status,'cancelled')
  await assert.rejects(job.start(true),/快速搜尋/)
  assert.equal(calls,1)
})

import {decodeKfd,kfdProfile} from './kfd9000.js'
const sample=Buffer.from('00000000000000000000000000000000000000003b9997640000000000000000000500010000000100010000','hex')
test('KFD9000 field sample, signed flow, totals and invalid register blocks',()=>{
  const data=decodeKfd(sample)
  assert.deepEqual(data.alarms,[0,1,1,0])
  assert.equal((data.forward*1000).toFixed(3),'4.687')
  const block=Buffer.from(sample)
  block.writeFloatBE(-3.75,0)
  block.writeUInt32BE(100000,16)
  block.writeFloatBE(0.125,20)
  block.writeUInt32BE(8,24)
  block.writeFloatBE(0.5,28)
  const v=decodeKfd(block)
  assert.deepEqual([v.flow,v.forward,v.reverse],[-3.75,100000.125,8.5])
  for(const bad of [Buffer.alloc(44),sample.subarray(2)]) assert.throws(()=>decodeKfd(bad))
  for(const [i,n] of [[0,NaN],[20,1],[28,-1]]){
    const bad=Buffer.from(sample)
    bad.writeFloatBE(n,i)
    assert.throws(()=>decodeKfd(bad))
  }
  block.writeUInt16BE(2,40)
  assert.throws(()=>decodeKfd(block))
})
test('KFD9000 automatic upgrade, shared live reads, offline and recovery',async t=>{
  const dir=mkdtempSync(tmpdir()+'/kfd-')
  t.after(()=>rmSync(dir,{recursive:true}))
  const file=dir+'/p'
  await detector(file,async()=>profile).start()
  let calls=0,offline=false
  const client=fake()
  client.readInputRegisters=async(a,n)=>{
    calls++
    assert.deepEqual([client.id,a,n],[1,4112,22])
    if(offline) throw Error('CRC')
    return {buffer:sample}
  }
  const job=detector(file,detect,()=>client)
  const [a,b]=await Promise.all([job.live(),job.live()])
  assert.equal(calls,2)
  assert.equal(a.reading.forward,b.reading.forward)
  assert.equal(detector(file).state().saved.model,'KFD9000')
  offline=true
  const bad=await job.live()
  assert.ok(bad.offline && !bad.reading && !client.isOpen)
  offline=false
  assert.ok((await job.live()).reading)
  const scan=job.start()
  assert.equal((await job.live()).status,'running')
  await scan
  assert.equal(job.state().saved.address,kfdProfile.address)
  assert.equal(calls,6)
  assert.equal(client.isOpen,false)
})

test('second meter search skips ID 1 and never replaces the primary profile',async t=>{
  const dir=mkdtempSync(tmpdir()+'/port2-pair-')
  t.after(()=>rmSync(dir,{recursive:true}))
  const file=dir+'/profile'
  const client=fake(),ids=[]
  client.readInputRegisters=async(a,n)=>{
    assert.equal(a,4112)
    assert.equal(n,22)
    ids.push(client.id)
    if(client.id===2) throw Error('timeout')
    return {buffer:sample}
  }
  const job=detector(file,detect,()=>client)
  await job.start()
  await job.start(false,true)
  assert.deepEqual(ids,[1,1,2,3,3])
  assert.equal(job.state().candidate,3)
  assert.equal(job.state().saved.slaveId,1)
  assert.equal(detector(file).state().saved.slaveId,1)
})
