import {validDensity,densityLocked} from '../src/density.js'
// Legacy EC columns stay untouched. A NULL value means no density was supplied.
export function densitySamples(db) {
  for(const table of ['samples','dual_samples']){
    const fields=db.prepare('PRAGMA table_info('+table+')').all()
    if(!fields.some(f=>f.name==='density'))
      db.exec('ALTER TABLE '+table+' ADD COLUMN density REAL')
  }
  return {
    single:db.prepare('INSERT INTO samples(ts,flow,total,pump,density) VALUES (?,?,?,?,?)'),
    dual:db.prepare('INSERT INTO dual_samples(ts,flow2,meter2,run2,flow3,meter3,run3,density) VALUES (?,?,?,?,?,?,?,?)')
  }
}

// The operator setting belongs to the current operating mode.
export function densitySetting(db) {
  db.exec('CREATE TABLE IF NOT EXISTS fluid_settings (id INTEGER PRIMARY KEY CHECK(id=1), kg_per_l REAL)')
  const get=db.prepare('SELECT kg_per_l FROM fluid_settings WHERE id=1')
  const put=db.prepare('INSERT OR REPLACE INTO fluid_settings(id,kg_per_l) VALUES(1,?)')
  return {
    read:()=>get.get()?.kg_per_l ?? null,
    write(value){
      if(value!==null && !validDensity(value))
        throw Error('請輸入大於零的流體密度，最多三位小數')
      put.run(value)
      return value
    }
  }
}

// Called after stop/reset checks. Keep a shared value needed by another batch.
export function resetBatch(db,state,config,finished,lane=null){
  const remaining=lane
    ? {...state, dual:{...state.dual,lanes:state.dual.lanes.filter(l=>l!==lane)}}
    : {...state,batch:null}
  const clear=!densityLocked(remaining)
  db.exec('BEGIN IMMEDIATE')
  try{
    if(!lane) finished.reset()
    if(clear) config.write(null)
    db.exec('COMMIT')
  }catch(error){
    db.exec('ROLLBACK')
    throw error
  }
  if(!lane) state.batch=null
  if(clear){
    state.density=null
    state.densityReset=(state.densityReset ?? 0)+1
  }
}
