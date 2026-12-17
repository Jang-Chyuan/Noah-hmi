const formatter = new Intl.DateTimeFormat('zh-TW', {
  timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
})

export function time(value) {
  return formatter.format(value).replace(/\s+/g, ' ')
}

function isoDay(text) {
  if (!text) return ''
  const day = text.replaceAll('/', '-')
  const date = new Date(day + 'T00:00:00Z')
  if (!/^\d{4}\/\d{2}\/\d{2}$/.test(text) || !Number.isFinite(date.getTime()) ||
      date.toISOString().slice(0,10) !== day) throw Error('請輸入有效日期（yyyy/mm/dd）')
  return day
}
export function dateRange(from, to) {
  const start = isoDay(from)
  const end = isoDay(to)
  if (start && end && start > end) throw Error('起日不可晚於迄日')
  const params = new URLSearchParams()
  if (from) params.set('from', String(Date.parse(`${start}T00:00:00+08:00`)))
  if (to) params.set('to', String(Date.parse(`${end}T23:59:59.999+08:00`)))
  return params
}
