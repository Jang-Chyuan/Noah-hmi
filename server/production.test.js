import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {productionMeter} from './production.js'
import {createDual} from './dual.js'
import {port2} from './port2.js'

const {serial}=JSON.parse(readFileSync(new URL('../config.production.json',import.meta.url)))
function setup(outboundId=7){
  const frame=Buffer.alloc(44)
  frame.writeUInt16BE(5,32)
  frame.writeUInt16BE(1,34)
  let reads=0,online=true,id
  const second=Buffer.from(frame)
  const meter=productionMeter({...serial,outboundId,outboundCounter:'reverse'},()=>({
    on(){},setTimeout(){},
    async connectRTUBuffered(path,opts){
      assert.equal(path,port2)
      assert.equal(opts.lock,true)
      this.isOpen=true
    },
    setID(station){id=station},
    async readInputRegisters(a,n){
      reads++
      assert.deepEqual([a,n],[4112,22])
      if(!online) throw Error('timeout')
      return {buffer:id===1?frame:second}
    },
    close(done){this.isOpen=false;done()}
  }))
  const outputs=[],completed=[]
  const state={production:true,pump:false,gpioOk:true,stations:[1,outboundId]}
  const controller={readyState:1,lastSeen:performance.now()}
  const dual=createDual(state,async(on,cmd)=>outputs.push(on?cmd:'off'),()=>{},
    ()=>assert.fail('simulator write'),batch=>completed.push(batch))
  async function tick(flow=0,forward=.125,reverse=.25,unload=0){
    frame.writeFloatBE(flow,0)
    frame.writeFloatBE(forward,20)
    second.writeFloatBE(reverse,28)
    second.writeFloatBE(unload,0)
    try {await dual.sample(await meter.sample())}
    catch(e){await dual.fault(e.message)}
  }
  const start=index=>dual.control({index,action:'start',target:10,unloaded:true},controller)
  return {meter,frame,outputs,completed,state,dual,controller,tick,start,reads:()=>reads,disconnect:()=>{online=false}}
}

test('Only PORT 2 ID 1 is accepted and the settings view never opens another master',async()=>{
  for(const bad of [{path:port2.replace('if01','if00')},{slaveId:2},{address:100},{fc:3},{count:2}])
    assert.throws(()=>productionMeter({...serial,...bad}))
  const t=setup()
  await t.tick()
  assert.equal(t.meter.live().reading.forward,.125)
  assert.equal(t.reads(),2)
  assert.deepEqual(t.state.dual.lanes.map(l=>[l.station,l.meter]),[[1,125],[7,250]])
})
test('Simultaneous independent meters stop at their own targets, without simulator writes',async()=>{
  const t=setup()
  await t.tick()
  await t.start(0)
  await t.start(1)
  await t.tick(12,.129687,.251,-6)
  assert.equal(t.state.dual.lanes[0].done,4.687)
  assert.equal(t.state.dual.lanes[1].flow,100)
  await t.tick(8,.135,.255,-6)
  assert.equal(t.state.dual.lanes[1].running,true)
  await t.tick(0,.135,.2605,-8)
  assert.deepEqual(t.outputs,['dual10','dual11','hold','dual01','off'])
  assert.deepEqual(t.completed.map(b=>[b.direction,b.station,b.before,b.after]),[
    ['inbound',1,125,135],['outbound',7,250,260.5]])
})
test('No second address cannot enable GPIO27 or use ID 1 twice',async()=>{
  assert.throws(()=>setup(1))
  const t=setup(null)
  await t.tick()
  await assert.rejects(t.start(1),/GPIO27/)
  await t.start(0)
  await assert.rejects(t.start(1),/GPIO27/)
  assert.deepEqual(t.outputs,['dual10'])
})
test('Alarm, wrong direction, counter errors, bad unit and disconnect stop the active relay',async()=>{
  for(const fail of [
    t=>t.tick(-2),t=>t.tick(2,.12),t=>t.tick(36,.126),
    t=>{t.disconnect();return t.tick()},
    ...[32,36,38,40,42].map(offset=>t=>{t.frame.writeUInt16BE(1,offset);return t.tick()})
  ]){
    const t=setup()
    await t.tick()
    await t.start(0)
    await fail(t)
    assert.equal(t.state.dual.ready,false)
    assert.deepEqual(t.outputs,['dual10','off'])
    await assert.rejects(t.start(1))
    assert.equal(t.completed.length,0)
  }
})
test('Alarm on idle meter blocks start, remains visible and recovery never energizes',async()=>{
  const t=setup()
  t.frame.writeUInt16BE(1,40)
  await t.tick()
  await assert.rejects(t.start(0))
  assert.match(t.state.dual.error,/空管/)
  assert.equal(t.meter.live().reading.alarms[2],1)
  t.frame.writeUInt16BE(0,40)
  await t.tick()
  assert.equal(t.state.dual.ready,true)
  assert.deepEqual(t.outputs,[])
})
test('Stalled counter and loss of HMI heartbeat both stop relay',async()=>{
  for(const disconnect of [true,false]){
    const t=setup()
    await t.tick()
    await t.start(1)
    if(disconnect) t.controller.readyState=3
    else t.state.dual.lanes[1].lastProgress-=3000
    await t.tick(0,.125,.25,-12)
    assert.deepEqual(t.outputs,['dual01','off'])
  }
})
test('loss of data while both lanes are active shuts both off and invalidates the cached value',async()=>{
  const t=setup()
  await t.tick()
  await t.start(0)
  await t.start(1)
  t.disconnect()
  await t.tick()
  assert.deepEqual(t.outputs,['dual10','dual11','off'])
  assert.equal(t.meter.live().reading,undefined)
  assert.ok(t.state.dual.lanes.every(l=>!l.running && l.limit===null))
})
