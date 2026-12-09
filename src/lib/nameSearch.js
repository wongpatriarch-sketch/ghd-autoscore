// 编辑距离：增、删、改一个字或交换相邻两个字，各算一次。按 Unicode 字符比较，兼容生僻字。
function editDistance (left, right) {
  const a = Array.from(left)
  const b = Array.from(right)
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i)
  let older
  for (let i = 1; i <= a.length; i++) {
    const row = [i]
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(previous[j] + 1, row[j - 1] + 1, previous[j - 1] + Number(a[i - 1] !== b[j - 1]))
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        row[j] = Math.min(row[j], older[j - 2] + 1)
      }
    }
    older = previous
    previous = row
  }
  return previous[b.length]
}

export function rankRoster (rawName, roster) {
  const chars = new Set(rawName)
  return roster.map(name => ({
    name,
    distance: editDistance(rawName, name),
    shared: [...new Set(name)].filter(c => chars.has(c)).length
  })).sort((a, b) => a.distance - b.distance || b.shared - a.shared)
}
