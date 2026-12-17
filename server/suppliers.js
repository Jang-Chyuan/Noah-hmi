import { DatabaseSync } from 'node:sqlite'
import { chmodSync } from 'node:fs'
import { dirname, join } from 'node:path'

// All modes keep both contact directories alongside their separate sample databases.
export function installSuppliers(app, databasePath) {
  const file = join(dirname(databasePath), 'suppliers.sqlite')
  const db = new DatabaseSync(file)
  chmodSync(file, 0o600)
  installDirectory(app, db, 'suppliers', '供料商')
  installDirectory(app, db, 'recipients', '取料商')
  return db
}

// Only the fixed table names above are used in SQL. All user values are bound.
function installDirectory(app, db, table, label) {
  db.exec(`CREATE TABLE IF NOT EXISTS ${table} (
    id INTEGER PRIMARY KEY, name TEXT NOT NULL, phone TEXT NOT NULL,
    address TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1,
    UNIQUE(name, phone, address)
  )`)
  const list = db.prepare(`SELECT * FROM ${table} ORDER BY name COLLATE NOCASE, id`)
  const insert = db.prepare(`INSERT INTO ${table}(name,phone,address) VALUES (?,?,?) RETURNING *`)
  const update = db.prepare(`UPDATE ${table} SET name=?,phone=?,address=?,revision=revision+1
    WHERE id=? AND revision=? RETURNING *`)

  app.get(`/api/${table}`, (_, res) => res.json(list.all()))
  app.post(`/api/${table}`, (req, res) => {
    const data = req.body ?? {}
    const fields = ['name','phone','address'].map(key =>
      typeof data[key] === 'string' ? data[key].trim() : '')
    if (fields.some((value,i) => !value || value.length > [120,50,300][i]) || !/\d/.test(fields[1])) {
      return res.status(400).json({error:`請填寫${label}名稱、電話及地址，電話需包含數字。`})
    }
    const creating = data.id === undefined
    if (!creating && (!Number.isSafeInteger(data.id) || !Number.isSafeInteger(data.revision))) {
      return res.status(400).json({error:`${label}資料有誤，請重新整理。`})
    }
    try {
      const row = creating ? insert.get(...fields) : update.get(...fields, data.id, data.revision)
      if (!row) return res.status(409).json({error:'資料已被更新，請重新整理後再編輯。'})
      res.status(creating ? 201 : 200).json(row)
    } catch (error) {
      if (error.errcode === 2067) return res.status(409).json({error:`已經有完全相同的${label}資料。`})
      res.status(500).json({error:`${label}資料儲存失敗，請檢查資料庫。`})
    }
  })
}
