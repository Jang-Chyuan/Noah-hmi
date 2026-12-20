const $=s=>document.querySelector(s)
const clock=new Intl.DateTimeFormat('zh-TW',{timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'})
const fmt=(n,d=0)=>Number.isFinite(n)?n.toLocaleString('en-US',{minimumFractionDigits:d,maximumFractionDigits:3}):'—'
function element(tag,text){
  const el=document.createElement(tag)
  el.textContent=text
  return el
}
for(const title of ['運輸車 → 儲存槽','儲存槽 → 運輸車']){
  const card=document.createElement('article')
  card.innerHTML='<div><h2></h2><b></b></div><p></p><strong></strong> L/min<footer><span></span><span></span></footer>'
  card.querySelector('h2').textContent=title
  $('#lanes').append(card)
}
function draw(sample,last){
  const single=previousMode && Number.isFinite(sample?.flow2) && sample?.flow3==null && sample?.run3==null
  const ready=sample && (single?[2]:[2,3]).every(id=>Number.isFinite(sample['flow'+id]) && sample['run'+id]!=null)
  $('#status').className=ready?'':'warn'
  $('#status').textContent=(ready?'更新於 ':sample?'部分資料異常 ':last?'資料逾時 · 最後更新 ':'監控連線中斷')+(last?clock.format(last):'')
  document.querySelectorAll('article').forEach((card,i)=>{
    const id=i+2,run=sample?.['run'+id]
    card.querySelector('b').textContent=single && i===1?'卸料未指定':run==null?'指令未知':run?'運轉指令':'停止指令'
    card.querySelector('p').textContent=(previousMode?(i?'卸料表':'進料 ID 1'):'ID 0'+id)+'　/　GPIO'+(i?27:17)+'　瞬時流量'
    card.querySelector('strong').textContent=fmt(sample?.['flow'+id],3)
    card.querySelector('span').textContent='總表 '+fmt(sample?.['meter'+id])+' L'
    card.querySelector('span:last-child').textContent='流體密度設定值 '+fmt(sample?.density,3)+' kg/L'
  })
}
async function read(url){
  const r=await fetch(url,{signal:AbortSignal.timeout(3500),cache:'no-store'})
  if(!r.ok) throw Error(r.status===400?await r.text():'讀取失敗')
  return r.json()
}
let previousMode
async function poll(){
  try{
    const {sample,last,alarms,production}=await read('/live')
    if(previousMode!==undefined && previousMode!==production) query()
    previousMode=production
    $('#mode').textContent=production?'Pi 5　/　PORT 2 實體流量計　/　正式運轉':'Pi 5　/　PORT 4　/　RS485 繼電器測試（空載）'
    draw(sample,last)
    $('#alarms').replaceChildren(...alarms.map(a=>{
      const row=element('div','')
      row.append(element('time',clock.format(a.ts)),a.message)
      return row
    }))
    if(!alarms.length) $('#alarms').textContent='尚無警報紀錄'
  }catch{draw(null);$('#alarms').textContent='暫無資料'}
  setTimeout(poll,1500)
}
document.addEventListener('visibilitychange',()=>{if(document.hidden) draw(null)})
let search=0
async function query(){
  const current=++search
  const params=new URLSearchParams(new FormData($('#filter')))
  $('#export').hidden=true
  $('tbody').replaceChildren()
  $('#note').textContent='查詢中…'
  try{
    const rows=await read('/batches?'+params)
    if(current!==search)return
    for(const row of rows){
      const tr=element('tr','')
      row.forEach((v,i)=>tr.append(element('td',[3,5,6,7,9].includes(i)?fmt(v,i===6?3:0):v)))
      $('tbody').append(tr)
    }
    $('#note').textContent=rows.length?'依達標時間由新至舊 · '+rows.length+' 筆':'查無達標批次'
    $('#export').href='/batches.xlsx?'+params
    $('#export').hidden=!rows.length
  }catch(e){if(current===search)$('#note').textContent=e.message}
}
$('#filter').onsubmit=e=>{e.preventDefault();query()}
$('#filter').oninput=()=>{search++;$('#export').hidden=true;$('#note').textContent='條件已變更，請重新查詢'}
draw(null)
poll()
query()
