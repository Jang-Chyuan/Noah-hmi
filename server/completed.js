import { deliver } from './delivery.js'
import ExcelJS from 'exceljs'
import { time } from '../src/time.js'

export function completedBatches(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS completed_batches (
    id INTEGER PRIMARY KEY, direction TEXT NOT NULL, station INTEGER NOT NULL,
    before_l REAL NOT NULL, started INTEGER NOT NULL, liters REAL NOT NULL,
    reached INTEGER NOT NULL, after_l REAL NOT NULL, partner_id INTEGER, partner_name TEXT
  );
  CREATE INDEX IF NOT EXISTS completed_by_time ON completed_batches(reached DESC, id DESC)`)
  // Only infer legacy values from matching time intervals with consistent samples.
  const fields=db.prepare('PRAGMA table_xinfo(completed_batches)').all().map(f=>f.name)
  if(!fields.includes('density') || !fields.includes('weight_kg')){
    db.exec('BEGIN IMMEDIATE')
    try{
      if(!fields.includes('density')){
        db.exec('ALTER TABLE completed_batches ADD COLUMN density REAL')
        if(db.prepare('PRAGMA table_info(samples)').all().some(f=>f.name==='density')){
          db.exec(`UPDATE completed_batches AS b SET density=(
            SELECT CASE WHEN count(*)>=2 AND count(density)=count(*)
              AND min(density)>0 AND min(density)=max(density) THEN min(density) END
            FROM samples WHERE ts BETWEEN b.started AND b.reached
          )`)
        }
      }
      if(!fields.includes('weight_kg'))
        db.exec('ALTER TABLE completed_batches ADD COLUMN weight_kg REAL GENERATED ALWAYS AS (round(density * liters,3)) VIRTUAL')
      db.exec('COMMIT')
    }catch(error){
      db.exec('ROLLBACK')
      throw error
    }
  }
  const insert = db.prepare(`INSERT INTO completed_batches
    (direction,station,before_l,started,liters,reached,after_l,partner_id,partner_name,density) VALUES (?,?,?,?,?,?,?,?,?,?)`)
  const select = db.prepare(`SELECT * FROM completed_batches WHERE reached BETWEEN ? AND ?
    AND (? = 'all' OR direction = ?) ORDER BY reached DESC, id DESC LIMIT ?`)
  function save({direction,station,before,started,after,reached,partner,density}) {
    const liters = after - before
    if (!Number.isFinite(liters) || liters <= 0) throw Error('批次累積讀值異常')
    insert.run(direction, station, before, started, liters, reached, after, partner?.id ?? null, partner?.name ?? null, density ?? null)
  }
  function mount(app) {
    async function report(req,res) {
      const from = Number(req.query.from ?? 0), to = Number(req.query.to ?? Date.now())
      const direction = req.query.direction ?? 'all'
      if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || to < from ||
          !['all','inbound','outbound'].includes(direction)) return res.status(400).json({error:'查詢條件無效'})
      const excel = req.method==='POST' || req.query.excel === '1'
      const rows = select.all(from,to,direction,direction,excel ? 10001 : 500)
      if (!excel) return res.json(rows)
      if (rows.length > 10000) return res.status(400).json({error:'超過 10,000 筆，請縮小日期範圍'})
      const workbook = new ExcelJS.Workbook()
      const sheet = workbook.addWorksheet('達標批次')
      sheet.addRow(['方向','站號','廠商','開始前累計 (L)','開始時間','本次輸送量 (L)','流體密度 (kg/L)','重量 (kg)','達標時間','達標後累計 (L)'])
      for (const r of rows) sheet.addRow([r.direction==='inbound'?'進料':'卸料',r.station || '模擬',r.partner_name || '未選擇',
        r.before_l,time(r.started),r.liters,r.density,r.weight_kg,time(r.reached),r.after_l])
      sheet.columns.forEach((col,i)=>{col.width=[10,10,28,20,24,20,20,16,24,20][i]})
      sheet.getColumn(7).numFmt="0.000"
      return deliver(req,res,'NaOH-completed',Buffer.from(await workbook.xlsx.writeBuffer()))
    }
    app.get('/api/completed',report)
    app.post('/api/completed',report)
  }
  return {save,mount}
}
