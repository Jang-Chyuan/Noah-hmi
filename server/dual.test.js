import test from 'node:test'
import assert from 'node:assert/strict'
import {createDual} from './dual.js'

test('dual unloaded run, pause, resume, target, loss, ownership',async () => {
  const state={relayTest:true,pump:false,gpioOk:true}
  let gpio, cmd
  const client={readyState:1,lastSeen:performance.now()}
  const d=createDual(state,async(on,name)=>{if(!on) gpio='off';else if(name!=='hold') gpio=name},()=>{},v=>cmd=v)
  const sample=(a,b,f,g)=>d.sample({panel:'x',received:Date.now(),pair:{token:cmd?.token,
    readings:[{liters:a,flow:f},{liters:b,flow:g}]}})
  const start=(index,user=client,unloaded=true)=>d.control({action:'start',index,target:10,unloaded},user)
  await sample(100,50,0,0)
  await assert.rejects(start(0,client,false))
  await start(0)
  await assert.rejects(start(1,{...client}))
  await start(1)
  assert.equal(gpio,'dual11')
  assert.deepEqual(cmd.runs,[{limit:110},{limit:60}])
  await sample(102,52,12.6,11.5)
  assert.deepEqual(state.dual.lanes.map(l=>l.flow),[210,11500/60])
  await sample(102,52,9,14)
  assert.equal(gpio,'dual11')
  await d.halt(0)
  assert.equal(gpio,'dual01')
  await sample(103,54,0,10)
  assert.equal(state.dual.lanes[0].done,3)
  await start(0)
  assert.equal(cmd.runs[0].limit,110)
  await sample(106,60,10,0)
  assert.equal(gpio,'dual10')
  await sample(110,60,0,0)
  await sample(110,60,0,0)
  assert.equal(gpio,'off')
  assert.equal(state.dual.busy,false)
  await d.control({action:'reset',index:0},client)
  assert.equal(state.dual.lanes[0].total,10)
  await start(0)
  await sample(110,60,0,0)
  assert.equal(gpio,"off")
  await sample(110,60,0,0)
  await start(0)
  await d.sample(null)
  assert.equal(gpio,'off')
  assert.equal(state.dual.ready,false)
})

test('standalone Q signals are readable and cannot start their relay',async () => {
  const state={relayTest:true,pump:false,gpioOk:true}
  const d=createDual(state,()=>assert.fail('unexpected GPIO'),()=>{},()=>{})
  await d.sample({panel:'p',received:Date.now(),pair:{readings:[
    {liters:15,flow:12,local:true},{liters:5,flow:0,local:true}]}})
  assert.equal(state.dual.ready,true)
  for(const [index,l] of state.dual.lanes.entries()){
    assert.equal(l.running,false)
    assert.equal(l.total,0)
    await assert.rejects(d.control({action:'start',index,rate:12,target:10,unloaded:true},
      {readyState:1,lastSeen:performance.now()}),/獨立模擬/)
  }
})

test('only uninterrupted lanes commit once, using the two meter readings', async () => {
  const state = {pump:false,gpioOk:true}
  const rows = []
  let cmd
  const d=createDual(state,async()=>{},()=>{},data=>cmd=data,row=>rows.push(row))
  const owner={readyState:1,lastSeen:performance.now()}
  const control=(action,index)=>d.control({action,index,target:5},owner)
  const sample=(a,b,f=0,g=0)=>d.sample({panel:'p',received:Date.now(),pair:{token:cmd?.token,
    readings:[{liters:a,flow:f},{liters:b,flow:g}]}})
  await sample(100,200)
  await control('start',0)
  await control('start',1)
  await sample(101,201,12,8)
  await d.halt(0)
  await sample(102,203,0,8)
  await control('start',0)
  await sample(105,205)
  await sample(105,205)
  assert.equal(rows.length,1)
  assert.equal(rows[0].direction,'outbound')
  assert.equal(rows[0].station,3)
  assert.equal(rows[0].before,200)
  assert.equal(rows[0].after,205)
  assert.ok(rows[0].reached>=rows[0].started)
  await control('reset',0)
  await control('start',0)
  await sample(110,205)
  await sample(110,205)
  assert.equal(rows.length,2)
  assert.equal(rows[1].before,105)
  assert.equal(rows[1].after,110)
  await control('reset',0)
  await control('start',0)
  await d.halt('all')
  await sample(115,205)
  assert.equal(rows.length,2)
  await control('reset',0)
  await control('start',0)
  await d.sample(null)
  assert.equal(rows.length,2)
})

test('dual SQLite snapshots both partners and simultaneous completions',async()=>{
  const {DatabaseSync}=await import('node:sqlite')
  const {completedBatches}=await import('./completed.js')
  const db=new DatabaseSync(':memory:')
  const history=completedBatches(db)
  let command
  const d=createDual({density:0.9,pump:false,gpioOk:true},async()=>{},()=>{},v=>command=v,history.save)
  const owner={readyState:1,lastSeen:performance.now()}
  const sample=(a,b)=>d.sample({panel:'p',received:Date.now(),pair:{token:command?.token,
    readings:[{liters:a,flow:0},{liters:b,flow:0}]}})
  await sample(4268,2548)
  await d.control({action:'start',index:0,target:1000},owner,{id:1,name:'甲供料商'})
  await d.control({action:'start',index:1,target:500},owner,{id:1,name:'乙取料商'})
  await sample(5268,3048)
  await sample(5268,3048)
  const rows=db.prepare('SELECT * FROM completed_batches ORDER BY station').all()
  assert.deepEqual(rows.map(r=>[r.density,r.weight_kg]),[[0.9,900],[0.9,450]])
  assert.deepEqual(rows.map(r=>[r.direction,r.partner_name,r.before_l,r.liters,r.after_l]),[
    ['inbound','甲供料商',4268,1000,5268],['outbound','乙取料商',2548,500,3048]])
  db.close()
})
