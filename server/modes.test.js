import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {selectedMode,saveMode} from './modes.js'
import {realPair,decodePairMeter} from './real-pair.js'
import {createDual} from './dual.js'

test('mode selection is restricted, idle only and separate from active outputs', t=>{
  const dir=mkdtempSync(tmpdir()+'/noah-mode-')
  t.after(()=>rmSync(dir,{recursive:true}))
  const path=dir+'/mode'
  const state={gpioOk:true,pump:false,dual:{busy:false,lanes:[]}}
  assert.equal(selectedMode(path),'q485-relay')
  for(const invalid of ['simulation','hardware','q485',null]) assert.throws(()=>saveMode(path,invalid,state))
  saveMode(path,'production',state)
  assert.equal(selectedMode(path),'production')
  for(const block of [{pump:true},{gpioOk:false},{dual:{busy:true}},{batch:{status:'stopped'}},
    {dual:{lanes:[{running:false,limit:null,done:1,target:2}]}}]){
    assert.throws(()=>saveMode(path,'q485-relay',{...state,...block}))
  }
  assert.equal(selectedMode(path),'production')
  saveMode(path,'q485-relay',state)
  assert.equal(selectedMode(path),'q485-relay')
})
function registers(){
  const b=Buffer.alloc(40)
  b.writeFloatBE(12,0); b.writeFloatBE(850,12)
  b.writeUInt32BE(123,16); b.writeUInt32BE(456,20)
  b.writeUInt16BE(1,32); b.writeUInt16BE(2,34); b.writeUInt16BE(1,36)
  return b
}
test('physical FC04 02 then 03, rejects alarms, wrong units, bad data and reconnects',async()=>{
  let id,fail=true,opens=0
  const calls=[]
  const pair=realPair('mock',()=>({
    setTimeout(){},setID(i){id=i},async connectRTUBuffered(){this.isOpen=true;opens++},
    async readInputRegisters(a,n){
      calls.push([id,a,n])
      if(fail && id===3) throw Error('timeout')
      return {buffer:registers()}
    },close(){this.isOpen=false}
  }))
  await assert.rejects(pair.sample(),/ID 03/)
  fail=false
  const r=await pair.sample()
  assert.equal(opens,2)
  assert.deepEqual(calls.slice(-2),[[2,100,20],[3,100,20]])
  assert.deepEqual(r.pair.readings[0],{flow:12,ec:850,liters:123456})
  for(const offset of [32,34,36,38,22]){
    const b=registers();b.writeUInt16BE(1000,offset)
    assert.throws(()=>decodePairMeter(b))
  }
  assert.throws(()=>decodePairMeter(Buffer.alloc(39)))
})
test('physical feedback, overshoot stops, no simulator IPC, fault stops both and no auto restart',async()=>{
  const state={production:true,pump:false,gpioOk:true,stations:[1,3]}
  const out=[],batches=[]
  const d=createDual(state,async(on,name)=>out.push(on?name:'off'),()=>{},()=>assert.fail('simulator'),b=>batches.push(b))
  const sample=(liters,flow=0)=>d.sample({received:Date.now(),panel:'physical',pair:{readings:[{station:1,flow,liters},{station:3,flow:0,liters:50}]}})
  const client={readyState:1,lastSeen:performance.now()}
  const start=(index,unloaded=true)=>d.control({index,action:'start',target:10,unloaded},client)
  await sample(100)
  await assert.rejects(start(0,false))
  await start(0)
  await sample(104,12)
  await sample(111,10)
  assert.equal(out.at(-1),'off')
  assert.equal(batches[0].after,111)
  await sample(111)
  assert.equal(state.dual.busy,false)
  await d.control({action:'reset',index:0},client)
  await start(1)
  await start(0)
  assert.equal(out.at(-1),'dual11')
  await d.fault('timeout')
  assert.equal(out.at(-1),'off')
  await sample(111)
  assert.equal(out.at(-1),'off')
  assert.equal(batches.length,1)
})
