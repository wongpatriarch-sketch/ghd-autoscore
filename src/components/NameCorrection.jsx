import React, { useMemo, useState } from 'react'
import { rankRoster } from '../lib/nameSearch.js'

export default function NameCorrection ({ name, source, roster, value, onChange }) {
  const [query, setQuery] = useState('')
  const ranked = useMemo(() => rankRoster(name, roster), [name, roster])
  const term = query.trim()
  const matches = ranked.filter(item => item.name.includes(term))
  const suggestions = matches.filter(item => term || item.shared > 0).slice(0, 3)
  return (
    <fieldset className="space-y-2 rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3">
      <legend className="px-1 font-medium text-amber-200">{name}</legend>
      <p className="text-xs text-zinc-400">来源：{source}</p>
      <input type="search" className="input" aria-label={`为${name}搜索队员`} placeholder="输入姓名或其中几个字" value={query} onChange={e => setQuery(e.target.value)} />
      {suggestions.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
          {term ? '搜索结果' : '相似姓名'}
          {suggestions.map(item => (
            <button key={item.name} className="btn-ghost !px-2 !py-1 !text-xs" onClick={() => onChange(item.name)}>{item.name}</button>
          ))}
        </div>
      )}
      {term && !matches.length && <p className="text-xs text-amber-300">没有匹配的队员，请换几个字搜索。</p>}
      <select className="input" aria-label={`${name}的修正结果`} value={value} onChange={e => onChange(e.target.value)}>
        <option value="">忽略该人员</option>
        {value && !matches.some(item => item.name === value) && <option value={value}>修正为：{value}</option>}
        {matches.map(item => <option key={item.name} value={item.name}>修正为：{item.name}</option>)}
      </select>
    </fieldset>
  )
}
