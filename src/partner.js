export const partnerKey = (username, directory) => 'dual.' + username + '.' + directory
export function partnerId(username, outbound) {
  const key = partnerKey(username, outbound ? 'recipients' : 'suppliers')
  return Number(sessionStorage.getItem(key)) || null
}
