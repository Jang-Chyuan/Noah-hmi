import {test} from 'node:test'
import assert from 'node:assert/strict'
import {batchRequirement} from '../src/partner.js'
import {createDual} from './dual.js'

test('each direction requires a confirmation, matching directory selection and valid quantity',()=>{
  for(const outbound of [true,false]){
    for(const check of [undefined,false,'true',1]) assert.match(batchRequirement(check,1,100,outbound),/勾選/)
    for(const id of [null,0,undefined,'1',-1]) assert.match(batchRequirement(true,id,100,outbound),outbound?/取料商/:/供料商/)
    for(const n of [null,'',undefined,0,-1,1.2,1e7,Infinity,NaN]) assert.match(batchRequirement(true,1,n,outbound),/目標/)
    assert.equal(batchRequirement(true,1,10,outbound),'')
    assert.equal(batchRequirement(true,1,1.2,outbound,false),'')
  }
})

test('pause locks partner and target, stop and reset never require new inputs',async()=>{
  const state={relayTest:true,pump:false,gpioOk:true}
  let cmd
  const d=createDual(state,async()=>{},()=>{},msg=>cmd=msg)
  const client={readyState:1,lastSeen:performance.now()}
  const sample=()=>d.sample({received:Date.now(),panel:'test',pair:{token:cmd?.token,readings:[{flow:0,liters:10},{flow:0,liters:15}]}})
  const run=(id,target=20)=>d.control({index:0,action:'start',target,unloaded:true},client,{id,name:'供料商'})
  await sample()
  await run(1)
  await d.control({action:'stop',index:'all'},client)
  await sample()
  await assert.rejects(run(2),/廠商/)
  await assert.rejects(run(1,30),/目標/)
  await d.control({action:'reset',index:0},client)
  assert.equal(state.dual.lanes[0].partner,null)
  await run(2)
  assert.equal(state.dual.lanes[0].partner.id,2)
})
