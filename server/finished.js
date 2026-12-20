// Only retain the stopped, completed single batch. Never restore output commands.
export function finishedBatch(db){
  db.exec('CREATE TABLE IF NOT EXISTS finished_single (id INTEGER PRIMARY KEY CHECK(id=1), data TEXT NOT NULL)')
  const get=db.prepare('SELECT data FROM finished_single WHERE id=1')
  const put=db.prepare('INSERT INTO finished_single(id,data) VALUES(1,?)')
  const clear=db.prepare('DELETE FROM finished_single WHERE id=1')
  function snapshot({status,jog,direction,target,liters,partner}){
    if(status!=='complete' || jog!==false || !['inbound','outbound'].includes(direction) ||
       !Number.isFinite(target) || target<=0 || !Number.isFinite(liters) || !partner?.id)
      throw Error('達標批次資料異常')
    return {status,jog,direction,target,liters,partner:{id:partner.id,name:partner.name}}
  }
  return {
    read(){const row=get.get(); return row?snapshot(JSON.parse(row.data)):null},
    save(batch){put.run(JSON.stringify(snapshot(batch)))},
    reset(){clear.run()}
  }
}
