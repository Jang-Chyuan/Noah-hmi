import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { densitySamples, densitySetting, resetBatch } from './density.js'

test('old conductivity is never used as density and migration is repeatable', t=>{
  const db=new DatabaseSync(':memory:')
  t.after(()=>db.close())
  db.exec(`
    CREATE TABLE samples(ts INTEGER PRIMARY KEY,flow REAL,total REAL,conductivity REAL,pump INTEGER);
    CREATE TABLE dual_samples(ts INTEGER PRIMARY KEY,flow2 REAL,meter2 REAL,ec2 REAL,run2 INTEGER,
      flow3 REAL,meter3 REAL,ec3 REAL,run3 INTEGER);
    INSERT INTO samples VALUES(1,2,3,850,0);
    INSERT INTO dual_samples VALUES(1,2,3,850,0,5,6,900,1);
  `)
  densitySamples(db)
  const insert=densitySamples(db)
  insert.single.run(2,2,3,0,1.235)
  insert.dual.run(2,2,3,0,5,6,1,1.235)
  for(const table of ['samples','dual_samples']){
    const rows=db.prepare('SELECT * FROM '+table+' ORDER BY ts').all()
    assert.deepEqual(rows.map(r=>r.density),[null,1.235])
    assert.equal(rows[0][table==='samples'?'conductivity':'ec2'],850)
  }
})

test('manual density persists and rejects invalid values until explicitly cleared', t=>{
  const db=new DatabaseSync(':memory:')
  t.after(()=>db.close())
  const config=densitySetting(db)
  assert.equal(config.read(),null)
  config.write(1.235)
  for(const bad of [0,-1,NaN,Infinity,'1.2',1.2345,undefined]) assert.throws(()=>config.write(bad))
  assert.equal(densitySetting(db).read(),1.235)
  config.write(null)
  assert.equal(config.read(),null)
})

import {densityRequirement,densityLocked} from '../src/density.js'

test('start and resume require a valid density matching the saved value',()=>{
  for(const value of [null,undefined,'',0,-1,0.0001,'1',NaN,Infinity])
    assert.ok(densityRequirement(value,value))
  assert.ok(densityRequirement(1,null))
  assert.ok(densityRequirement(1,1.2))
  assert.equal(densityRequirement(0.997,0.997),'')
})

test('lock shared density until the last active or paused batch ends',()=>{
  for(const status of ['running','stopped']) assert.ok(densityLocked({batch:{status}}))
  const state={dual:{lanes:[{}, {partner:{id:1},done:0,target:20}]}}
  assert.ok(densityLocked(state))
  state.dual.lanes[1].done=20
  assert.equal(densityLocked(state),false)
})

test('reset clears saved density unless another lane needs it',t=>{
  const db=new DatabaseSync(':memory:')
  t.after(()=>db.close())
  const config=densitySetting(db)
  const a={partner:{id:1},done:10,target:10}
  const b={partner:{id:2},done:2,target:10,running:true}
  const state={density:config.write(1.2),dual:{lanes:[a,b]}}
  resetBatch(db,state,config,null,a)
  assert.equal(state.density,1.2)
  b.running=false
  resetBatch(db,state,config,null,a)
  assert.equal(config.read(),1.2)
  resetBatch(db,state,config,null,b)
  assert.equal(state.density,null)
  assert.equal(config.read(),null)
})
