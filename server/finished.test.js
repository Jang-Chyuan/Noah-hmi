import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {finishedBatch} from './finished.js'

test('only a completed single batch is restored until explicit reset',t=>{
  const db=new DatabaseSync(':memory:')
  t.after(()=>db.close())
  for(const direction of ['inbound','outbound']){
    const store=finishedBatch(db)
    const batch={direction,status:'complete',jog:false,target:50,liters:50.1,partner:{id:1,name:'A'}}
    for(const status of ['running','fault','stopped']) assert.throws(()=>store.save({...batch,status}))
    assert.equal(store.read(),null)
    store.save(batch)
    const next=finishedBatch(db)
    assert.deepEqual(next.read(),batch)
    assert.throws(()=>next.save({...batch,target:100}))
    next.reset()
    assert.equal(store.read(),null)
  }
})
