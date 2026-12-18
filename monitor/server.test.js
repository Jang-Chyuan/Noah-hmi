import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync,rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import ExcelJS from 'exceljs'
import { openMonitor } from './server.js'
import { WebSocket } from 'ws'

test('standalone monitor',async t=>{
  const dir=mkdtempSync(tmpdir()+'/monitor-')
  const path=dir+'/sample.sqlite'
  const db=new DatabaseSync(path)
  db.exec(`CREATE TABLE dual_samples(ts,flow2,meter2,ec2,run2,flow3,meter3,ec3,run3);
    INSERT INTO dual_samples VALUES(1,10,20,850,1,0,50,850,0);
    CREATE TABLE events(id,ts,level,message);
    INSERT INTO events VALUES(1,1,'info','hidden'),(2,2,'alarm','alarm');
    CREATE TABLE completed_batches(id,direction,station,partner_name,before_l,started,liters,reached,after_l);
    INSERT INTO completed_batches VALUES(1,'inbound',2,'A',20,1,100,2,120),(2,'outbound',3,'B',30,2,300,3,330)`)
  const login='user@example.org'
  const server=openMonitor(path,login).listen(0,'127.0.0.1')
  t.after(()=>{server.close();db.close();rmSync(dir,{recursive:true})})
  await once(server,'listening')
  const url='http://127.0.0.1:'+server.address().port
  const headers={'Tailscale-User-Login':login}
  const get=(p,options={})=>fetch(url+p,{headers,...options})
  for(const p of ['/','/live','/batches','/batches.xlsx']){
    assert.equal((await fetch(url+p)).status,403)
    assert.equal((await get(p,{headers:{'Tailscale-User-Login':'wrong'}})).status,403)
  }
  for(const path of ['/api/state','/api/login','/api/dual/start','/api/stop','/data/admin.json','/ws']){
    assert.equal((await get(path)).status,404)
    for(const method of ['POST','PUT','DELETE','PATCH']) assert.equal((await get(path,{method})).status,405)
  }
  const ws=new WebSocket(url.replace('http:','ws:')+'/ws',{headers})
  assert.match((await once(ws,'error'))[0].message,/403/)
  assert.equal((await (await get('/live')).json()).sample,null)
  db.prepare('UPDATE dual_samples SET ts=?').run(Date.now())
  const live=await (await get('/live')).json()
  assert.equal(live.sample.flow2,10)
  assert.equal(live.alarms.length,1)
  assert.equal((await get('/batches?from=2026/02/30')).status,400)
  assert.equal((await (await get('/batches')).json())[0][2],'B')
  const book=new ExcelJS.Workbook()
  await book.xlsx.load(await (await get('/batches.xlsx?direction=inbound&from=1970/01/01')).arrayBuffer())
  assert.equal(book.worksheets[0].rowCount,2)
  assert.equal(book.worksheets[0].getCell('C2').value,'A')
})
