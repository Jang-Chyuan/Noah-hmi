import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import ExcelJS from 'exceljs'
import {completedBatches} from './completed.js'

test('completed density migration and weight export preserve unknown values',async t=>{
  const db=new DatabaseSync(':memory:')
  t.after(()=>db.close())
  db.exec(`CREATE TABLE completed_batches(id INTEGER PRIMARY KEY,direction,station,before_l,started,liters,reached,after_l,partner_id,partner_name);
    CREATE TABLE samples(ts INTEGER PRIMARY KEY,density REAL);
    INSERT INTO samples VALUES (1,.9),(2,.9),(3,1),(4,null);
    INSERT INTO completed_batches VALUES(1,'outbound',3,402,1,80,2,482,1,'B'),
      (2,'inbound',2,0,2,50,3,50,1,'A'),(3,'inbound',2,50,3,50,4,100,1,'A');`)
  completedBatches(db)
  const h=completedBatches(db)
  h.save({direction:'inbound',station:1,before:100,started:5,after:110.125,reached:6,density:1.235})
  const rows=db.prepare('SELECT density,weight_kg FROM completed_batches ORDER BY id').all()
  assert.deepEqual(rows.map(r=>[r.density,r.weight_kg]),[[.9,72],[null,null],[null,null],[1.235,12.504]])
  let report
  h.mount({get:(path,fn)=>report=fn,post(){}})
  const bytes=await report({method:'GET',query:{excel:'1'}},{attachment:()=>({send:b=>b})})
  const book=new ExcelJS.Workbook()
  await book.xlsx.load(bytes)
  const sheet=book.worksheets[0]
  assert.deepEqual(['G5','H5','H4','H2'].map(k=>sheet.getCell(k).value),[.9,72,null,12.504])
})
