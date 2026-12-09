import React, { useMemo, useState } from 'react'
import { Modal, Badge } from '../components/ui.jsx'
import NameCorrection from '../components/NameCorrection.jsx'
import { parseNames, makeBatchId } from '../lib/utils.js'
import { countCards, validateEventForm, computeEventScores } from '../lib/eventForm.js'
import { api } from '../lib/api.js'

const HOURS_OPTIONS = [0.5, 1.0, 1.5, 2.0, 2.5, 3.0, 3.5, 4.0]
let cardSeq = 1
const newCard = () => ({ id: cardSeq++, hours: 1.0, coaches: '', participants: '', partialGroups: [] })

export default function EventScoring ({ cfg, excel, reloadExcel, recordAfterWrite, notifyWritten, showAlert }) {
  const [activityName, setActivityName] = useState('')
  const [headCoaches, setHeadCoaches] = useState('')
  const [trainings, setTrainings] = useState([])
  const [rehearsals, setRehearsals] = useState([newCard()])
  const [formal, setFormal] = useState({ hours: 1.0, participants: '', stageCrew: '' })

  const [unknownModal, setUnknownModal] = useState(null)
  const [resolutions, setResolutions] = useState({})
  const [preview, setPreview] = useState(null) // { rows, scores }
  const [busy, setBusy] = useState(false)
  const [formError, setFormError] = useState('')

  const roster = useMemo(() => [...new Set((excel?.members || []).map(m => m.name))], [excel])
  const rosterSet = useMemo(() => new Set(roster), [roster])
  const dupSet = useMemo(() => new Set(excel?.duplicateNames || []), [excel])

  const setTraining = (id, patch) => setTrainings(ts => ts.map(t => t.id === id ? { ...t, ...patch } : t))
  const setRehearsal = (id, patch) => setRehearsals(rs => rs.map(r => r.id === id ? { ...r, ...patch } : r))

  // 真正起了作用的卡片数：填了教官的才算。底部操作栏和历史记录里显示的是这个数，
  // 彩排环节那张删不掉的空卡片不算一次彩排
  const trainingCount = countCards(trainings)
  const rehearsalCount = countCards(rehearsals)

  // 汇总本次表单涉及的所有人名（含来源标签）
  const collectAllNames = () => {
    const items = [] // { name, source }
    const push = (text, source) => parseNames(text).forEach(n => items.push({ name: n, source }))
    push(headCoaches, '主教官')
    for (const [cards, kind] of [[trainings, '训练'], [rehearsals, '彩排']]) {
      cards.forEach((card, i) => {
        const session = `${kind}${i + 1}`
        push(card.coaches, session + '教官')
        push(card.participants, session + '参训')
        card.partialGroups.forEach(group => push(group.participants, `${session}部分参训（${group.hours} 小时）`))
      })
    }
    push(formal.participants, '正式参加')
    push(formal.stageCrew, '正式场务')
    return items
  }

  // 表单校验和计分规则都写在 lib/eventForm.js 里（规则说明、计分方式见该文件）
  const form = () => ({ activityName, headCoaches, trainings, rehearsals, formal })

  const validate = () => {
    setFormError('')
    return validateEventForm({ ...form(), excel })
  }

  const openPreview = () => {
    const result = computeEventScores({ ...form(), rosterSet, dupSet }, resolutions)
    if (result.error) { setFormError(result.error); return }
    setFormError('')
    setUnknownModal(null)
    setPreview(result)
  }

  const onGeneratePreview = () => {
    const err = validate()
    if (err) { setFormError(err); return }
    const items = collectAllNames()
    const unknown = [...new Set(items.map(i => i.name).filter(n => !rosterSet.has(n)))]
    if (unknown.length) {
      setUnknownModal({
        names: unknown,
        sources: unknown.map(n => items.filter(i => i.name === n).map(i => i.source).join(' / '))
      })
      return
    }
    openPreview()
  }

  const onCommit = async () => {
    // 没有任何人得分时（名单里的人全被忽略了）按钮是灰的；这里再拦一道，这种空活动不交给主进程
    if (!preview || !preview.rows.length) return
    const name = activityName.trim()
    setBusy(true)
    // 第一步：主进程写入 Excel（写入前自动备份，写完后把全表 F 列汇总重算一遍）
    const res = await api.commitEvent(cfg.excelPath, { activityName: name, scores: preview.scores })
    if (!res.ok) {
      setBusy(false)
      showAlert(res.error || '写入失败')
      return
    }
    const record = {
      batchId: makeBatchId(),
      timestamp: new Date().toISOString(),
      type: 'event_create',
      objectKey: `event::${name}`,
      label: name,
      details: preview.scores,
      meta: {
        source: '活动积分结算引擎',
        headCoaches: parseNames(headCoaches),
        trainingCount,
        rehearsalCount,
        formalHours: formal.hours,
        memberCount: Object.keys(preview.scores).length
      }
    }
    // 新列占用的那一列，新建前如果已经带着列宽、边框等格式，主进程会把它的原样返回；
    // 存进历史记录，之后"撤销新建"时带回去，表格才能恢复成新建前的样子
    if (res.data.prevColumn) record.prevColumn = res.data.prevColumn
    // 第二步：把这一笔登记到项目历史；万一登记失败，App 会用刚才的备份把 Excel 回滚
    const saved = await recordAfterWrite(res, c => { c.history.push(record); return c })
    setBusy(false)
    if (!saved) return
    await reloadExcel()
    notifyWritten(res, `已追加活动列「${name}」（主表第 ${res.data.column} 列），全表汇总分已重新计算`)
    setPreview(null)
    setResolutions({})
    setActivityName(''); setHeadCoaches('')
    setTrainings([]); setRehearsals([newCard()])
    setFormal({ hours: 1.0, participants: '', stageCrew: '' })
  }

  return (
    <div className="max-w-5xl mx-auto space-y-5 pb-24">
      {/* 全局表头信息 */}
      <section className="card p-6">
        <h2 className="text-sm font-semibold text-zinc-200 mb-4">全局表头信息</h2>
        <div className="grid grid-cols-2 gap-5">
          <div>
            <label className="label">活动名称 *（将作为 Excel 新建列的表头）</label>
            <input className="input" placeholder="如：国庆出旗" value={activityName} onChange={e => setActivityName(e.target.value)} />
          </div>
          <div>
            <label className="label">主教官 *（1~5 位，用逗号/顿号/空格分隔，每人 +2.0 分）</label>
            <input className="input" placeholder="如：张三，李四" value={headCoaches} onChange={e => setHeadCoaches(e.target.value)} />
            <div className="text-[11px] text-zinc-500 mt-1.5">
              已识别 {parseNames(headCoaches).length} 位：{parseNames(headCoaches).join('、') || '—'}
            </div>
          </div>
        </div>
      </section>

      {/* 训练卡片 */}
      <CardSection
        title="训练环节"
        hint="按训练时长计分：1 小时 = 1.0 分。教官必填，参训可以留空（例如对外带训）。没有训练的话，把卡片全部删掉即可。"
        count={trainings.length}
        onAdd={() => setTrainings(t => [...t, newCard()])}
      >
        {trainings.map((t, i) => (
          <ScoreCard
            key={t.id}
            unitLabel={`第 ${i + 1} 次训练`}
            card={t}
            update={patch => setTraining(t.id, patch)}
            onRemove={() => setTrainings(ts => ts.filter(x => x.id !== t.id))}
          />
        ))}
        {trainings.length === 0 && <div className="text-xs text-zinc-600 py-3 text-center">暂无训练卡片，点击右上角 ＋ 新增</div>}
      </CardSection>

      {/* 彩排卡片 */}
      <CardSection
        title="彩排环节"
        hint="按彩排时长计分：1 小时 = 1.0 分。教官必填，参训可以留空（例如对外带训）。没有彩排的话，这一张卡片留空即可。"
        count={rehearsals.length}
        onAdd={() => setRehearsals(r => [...r, newCard()])}
      >
        {rehearsals.map((r, i) => (
          <ScoreCard
            key={r.id}
            unitLabel={`第 ${i + 1} 次彩排`}
            card={r}
            update={patch => setRehearsal(r.id, patch)}
            onRemove={rehearsals.length > 1 ? () => setRehearsals(rs => rs.filter(x => x.id !== r.id)) : null}
          />
        ))}
      </CardSection>

      {/* 正式活动卡片（单例） */}
      <CardSection title="正式出旗环节（单例，不可增删）" hint="参加人员按活动时长计分；场务人员固定 +0.5 分（与时长无关）。">
        <div className="card p-5 space-y-4">
          <div className="flex items-center gap-4">
            <span className="text-xs font-semibold text-zinc-300">正式活动</span>
            <HoursSelect value={formal.hours} onChange={v => setFormal(f => ({ ...f, hours: v }))} label="活动时长" />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="label">参加 *（长文本人名串）</label>
              <textarea className="input min-h-[72px] resize-y" placeholder="支持逗号、顿号、空格、换行分隔" value={formal.participants} onChange={e => setFormal(f => ({ ...f, participants: e.target.value }))} />
              <NameChips names={parseNames(formal.participants)} rosterSet={rosterSet} />
            </div>
            <div>
              <label className="label">场务（可为空，每人固定 +0.5 分）</label>
              <textarea className="input min-h-[72px] resize-y" placeholder="支持逗号、顿号、空格、换行分隔" value={formal.stageCrew} onChange={e => setFormal(f => ({ ...f, stageCrew: e.target.value }))} />
              <NameChips names={parseNames(formal.stageCrew)} rosterSet={rosterSet} />
            </div>
          </div>
        </div>
      </CardSection>

      {/* 底部操作栏 */}
      <div className="fixed bottom-0 left-60 right-0 px-8 py-4 bg-surface-900/85 backdrop-blur-xl border-t border-white/[0.06] z-30">
        <div className="max-w-5xl mx-auto flex items-center justify-between">
          <div className="text-xs text-zinc-500">
            训练 {trainingCount} 张 · 彩排 {rehearsalCount} 张 · 正式 1 张
          </div>
          {formError && !unknownModal && <span role="alert" className="mx-3 flex-1 text-right text-xs text-amber-300">{formError}</span>}
          <button className="btn-primary shrink-0 px-6" onClick={onGeneratePreview} disabled={busy}>生成预览</button>
        </div>
      </div>

      {/* 未知名预警（黄色） */}
      {unknownModal && (
        <Modal open onClose={() => setUnknownModal(null)} title="名单校验预警" width="max-w-xl">
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-300 mb-4">
            检测到以下人名未在名单库中，请选择【忽略该人员】或【修正为人名库中的队员】。
          </div>
          <div className="space-y-3">
            {unknownModal.names.map((n, i) => (
              <NameCorrection key={n} name={n} source={unknownModal.sources[i]} roster={roster}
                value={Object.hasOwn(resolutions, n) ? resolutions[n] : ''}
                onChange={value => { setResolutions(m => ({ ...m, [n]: value })); setFormError('') }}
              />
            ))}
          </div>
          {formError && <p role="alert" className="mt-3 text-xs text-amber-300">{formError}</p>}
          <div className="mt-5 flex justify-end gap-3">
            <button className="btn-ghost" onClick={() => setUnknownModal(null)}>返回修改</button>
            <button className="btn-primary" onClick={openPreview}>确认并继续</button>
          </div>
        </Modal>
      )}

      {/* 预览确认 */}
      {preview && (
        <Modal open onClose={busy ? undefined : () => setPreview(null)} title={`结算预览 · ${activityName.trim()}`} width="max-w-3xl" dismissable={!busy}>
          {preview.rows.length === 0
            // 没有任何人得分（名单里的名字全选了「忽略」）：不显示空表格，直接说明原因；「确认写入」按钮是灰的
            ? (
              <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-300 leading-relaxed">
                ⚠ 共 0 人得分：名单里的名字都选了「忽略」，没有任何队员得分，这一笔不会写入主表。请点「返回修改」检查名单。
              </div>
              )
            : (
              <>
                <div className="text-xs text-zinc-500 mb-3">
                  共 {preview.rows.length} 人。确认后会在主表最右侧追加「{activityName.trim()}」列（第 7 列的空白分隔列不会被占用），并把全表 F 列汇总重新计算一遍；写入前会自动备份原表格。
                </div>
                <div className="rounded-xl border border-white/[0.08] overflow-hidden max-h-[46vh] overflow-y-auto">
                  <table className="w-full border-collapse">
                    <thead className="sticky top-0 bg-surface-800">
                      <tr className="border-b border-white/[0.08]">
                        <th className="th">姓名</th>
                        <th className="th text-right">主教官</th>
                        <th className="th text-right">训练</th>
                        <th className="th text-right">彩排</th>
                        <th className="th text-right">正式</th>
                        <th className="th text-right">场务</th>
                        <th className="th text-right">合计</th>
                      </tr>
                    </thead>
                    <tbody>
                      {preview.rows.map(r => (
                        <tr key={r.name} className="border-b border-white/[0.04]">
                          <td className="td">
                            {r.name}
                            {r.duplicate && <span className="ml-2"><Badge tone="amber">同名待核对</Badge></span>}
                          </td>
                          <td className="td text-right font-mono text-zinc-400">{r.head || '—'}</td>
                          {['training', 'rehearsal'].map(key => (
                            <td key={key} className="td text-right font-mono text-zinc-400">
                              {r[key] || '—'}
                              {r.partialAttendance?.filter(p => p.key === key).map(p => (
                                <div key={p.session} className="text-[11px] text-zinc-400">{p.session} · {p.hours} 小时</div>
                              ))}
                            </td>
                          ))}
                          <td className="td text-right font-mono text-zinc-400">{r.formal || '—'}</td>
                          <td className="td text-right font-mono text-zinc-400">{r.stage || '—'}</td>
                          <td className="td text-right font-mono font-bold text-zinc-50">+{r.total}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
              )}
          <div className="mt-5 flex justify-end gap-3">
            <button className="btn-ghost" onClick={() => setPreview(null)} disabled={busy}>返回修改</button>
            <button className="btn-primary" onClick={onCommit} disabled={busy || !preview.rows.length}>{busy ? '写入中…' : '确认写入 Excel'}</button>
          </div>
        </Modal>
      )}
    </div>
  )
}

function CardSection ({ title, hint, count, onAdd, children }) {
  return (
    <section>
      <div className="flex items-center justify-between mb-3">
        <div>
          <h2 className="text-sm font-semibold text-zinc-200">{title}{count !== undefined && <span className="ml-2 text-zinc-500 font-normal">（{count} 张）</span>}</h2>
          {hint && <div className="text-[11px] text-zinc-500 mt-0.5">{hint}</div>}
        </div>
        {onAdd && (
          <button onClick={onAdd} className="btn-ghost !px-3 !py-1.5 text-base leading-none" title="新增卡片">＋</button>
        )}
      </div>
      <div className="space-y-4">{children}</div>
    </section>
  )
}

function ScoreCard ({ unitLabel, card, update, onRemove }) {
  const { hours, coaches, participants, partialGroups } = card
  const shorter = HOURS_OPTIONS.filter(h => h < hours)
  const updateGroup = (id, patch) => update({ partialGroups: partialGroups.map(g => g.id === id ? { ...g, ...patch } : g) })
  return (
    <div className="card p-5 relative group">
      <div className="flex items-center justify-between mb-4">
        <span className="text-xs font-semibold text-zinc-300">{unitLabel}</span>
        <div className="flex items-center gap-3">
          <HoursSelect value={hours} onChange={v => update({ hours: v })} />
          {onRemove && (
            <button onClick={onRemove} className="w-7 h-7 rounded-lg border border-white/10 bg-white/[0.05] text-zinc-400 hover:text-red-400 hover:border-red-500/40 transition text-sm leading-none" title="删除本卡片">－</button>
          )}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-4">
        <div>
          <label className="label">教官 *（必填）</label>
          <textarea className="input min-h-[64px] resize-y" placeholder="人名串，支持逗号、顿号、空格、换行分隔" value={coaches} onChange={e => update({ coaches: e.target.value })} />
        </div>
        <div>
          <label className="label">全程参训（可以留空）</label>
          <textarea className="input min-h-[64px] resize-y" placeholder="没有参训队员就留空，例如对外带训" value={participants} onChange={e => update({ participants: e.target.value })} />
        </div>
      </div>
      <div className="mt-3 space-y-3">
        {partialGroups.map((group, i) => (
          <div key={group.id} className="rounded-xl border border-white/10 p-3">
            <div className="mb-2 flex flex-wrap items-center gap-3">
              <span className="text-xs text-zinc-300">部分参训 {i + 1}</span>
              <HoursSelect label="实际时长" value={group.hours} options={shorter} onChange={v => updateGroup(group.id, { hours: v })} />
              <button className="btn-ghost ml-auto !py-1 text-xs" onClick={() => update({ partialGroups: partialGroups.filter(g => g.id !== group.id) })}>移除这组</button>
            </div>
            {!shorter.includes(group.hours) && <p className="mb-2 text-xs text-amber-300">原选 {group.hours} 小时，请核对本场时长，改选或移除这组。</p>}
            <textarea className="input resize-y" rows={2} aria-label={`${unitLabel}部分参训第 ${i + 1} 组名单`} placeholder="填写参加这一时长的队员" value={group.participants} onChange={e => updateGroup(group.id, { participants: e.target.value })} />
          </div>
        ))}
        <button className="btn-ghost !py-1.5 text-xs" disabled={!shorter.length}
          title={shorter.length ? '按实际参加时长填写名单' : '本场已是最短的 0.5 小时'}
          onClick={() => update({ partialGroups: [...partialGroups, { id: cardSeq++, hours: 0.5, participants: '' }] })}
        >＋ 部分参训</button>
      </div>
    </div>
  )
}

function HoursSelect ({ value, onChange, label = '时长', options = HOURS_OPTIONS }) {
  return (
    <label className="flex items-center gap-2 text-xs text-zinc-400">
      {label}
      <select className="input !w-24 !py-1.5" value={options.includes(value) ? value : ''} onChange={e => onChange(parseFloat(e.target.value))}>
        {!options.includes(value) && <option value="" disabled>请核对</option>}
        {options.map(h => <option key={h} value={h}>{h.toFixed(1)} 小时</option>)}
      </select>
    </label>
  )
}

function NameChips ({ names, rosterSet }) {
  if (!names.length) return null
  return (
    <div className="flex flex-wrap gap-1.5 mt-2">
      {names.map(n => (
        <span key={n} className={`text-[10px] px-1.5 py-0.5 rounded border ${rosterSet.has(n) ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-300' : 'border-amber-500/30 bg-amber-500/10 text-amber-300'}`}>
          {n}{rosterSet.has(n) ? '' : ' ?'}
        </span>
      ))}
    </div>
  )
}
