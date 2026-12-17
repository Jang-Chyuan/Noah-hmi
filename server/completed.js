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
  const insert = db.prepare(`INSERT INTO completed_batches
    (direction,station,before_l,started,liters,reached,after_l,partner_id,partner_name) VALUES (?,?,?,?,?,?,?,?,?)`)
  const select = db.prepare(`SELECT * FROM completed_batches WHERE reached BETWEEN ? AND ?
    AND (? = 'all' OR direction = ?) ORDER BY reached DESC, id DESC LIMIT ?`)
  function save({direction,station,before,started,after,reached,partner}) {
    const liters = after - before
    if (!Number.isFinite(liters) || liters <= 0) throw Error('批次累積讀值異常')
    insert.run(direction, station, before, started, liters, reached, after, partner?.id ?? null, partner?.name ?? null)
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
      sheet.addRow(['方向','站號','廠商','開始前累計 (L)','開始時間','本次輸送量 (L)','達標時間','達標後累計 (L)'])
      for (const r of rows) sheet.addRow([r.direction==='inbound'?'進料':'卸料',r.station || '模擬',r.partner_name || '未選擇',
        r.before_l,time(r.started),r.liters,time(r.reached),r.after_l])
      sheet.columns.forEach((col,i)=>{col.width=[10,10,28,20,24,20,24,20][i]})
      return deliver(req,res,'NaOH-completed',Buffer.from(await workbook.xlsx.writeBuffer()))
    }
    app.get('/api/completed',report)
    app.post('/api/completed',report)
  }
  return {save,mount}
}
