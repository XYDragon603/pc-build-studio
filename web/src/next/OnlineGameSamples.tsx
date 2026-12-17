import { useState } from 'react';

export function FrameSamples({ rows, conditions, sourceUrl }: {
  rows: { model: string; average: number; low: number }[]; conditions: string; sourceUrl: string;
}) {
  const [byLow, setByLow] = useState(false);
  const sorted = [...rows].sort((a,b) => byLow ? b.low - a.low : b.average - a.average);
  return <details className="nx-ask-help">
    <summary>查看同组 {rows.length} 款显卡的平均帧和 P1 低帧</summary>
    <p>{conditions} <a href={sourceUrl} target="_blank" rel="noreferrer">查看原始评测</a></p>
    <button className="nx-btn nx-btn-outline" type="button" onClick={() => setByLow(!byLow)}>
      {byLow ? '改按平均帧排序' : '改按 P1 低帧排序'}
    </button>
    <div className="nx-upgrade-scroll">
      <table className="nx-samples">
        <thead><tr><th>显卡</th><th aria-sort={byLow ? 'none' : 'descending'}>平均 FPS</th>
          <th aria-sort={byLow ? 'descending' : 'none'}>P1 低帧</th></tr></thead>
        <tbody>{sorted.map(row => <tr key={row.model}><td>{row.model}</td><td>{row.average}</td><td>{row.low}</td></tr>)}</tbody>
      </table>
    </div>
    <p>约 1% 的帧率样本低于 P1。此处排序仅改变表格顺序，配单仍按平均帧评估。</p>
  </details>;
}

// 单机样本只供查阅，不能混入多卡比较或推断其他整机的帧率。
const samples = [
  { game: '三角洲行动', mode: '全面战场 · 高画质', avg: 134, low: 98 },
  { game: 'CS2', mode: '高画质', avg: 297, low: 137 },
  { game: '永劫无间', mode: '火罗国单排 · 全高原生', avg: 120, low: 55 },
  { game: '永劫无间', mode: 'DLSS 质量 · 2× 帧生成', avg: 154, low: 76 },
  { game: '永劫无间', mode: 'DLSS 质量 · 3× 帧生成', avg: 183, low: 62 },
  { game: '永劫无间', mode: 'DLSS 质量 · 4× 帧生成', avg: 202, low: 52 },
];

// 同一篇评测，未披露地图和版本号。保留原文 1% Low 口径，隔离于 P1 排名。
const comparison = [
  ['永劫无间', '1080p 高', 136, 93, 185, 103],
  ['永劫无间', '2K 极致', 103, 70, 105, 62],
  ['CS2', '1080p 高', 266, 180, 327, 212],
  ['CS2', '2K 高', 188, 125, 239, 155],
] as const;

export function OnlineGameComparison() {
  return <details className="nx-ask-help">
    <summary>网游双卡对照 · 永劫无间、CS2</summary>
    <p>每格依次为平均 FPS / 1% Low。只比较同一行的两张卡。</p>
    <table className="nx-samples">
      <thead><tr><th>游戏与画质</th><th>RTX 4060</th><th>RTX 5060 OC</th></tr></thead>
      <tbody>{comparison.map(([game,quality,a,lowA,b,lowB]) => <tr key={game+quality}>
        <td>{game} · {quality}</td><td>{a} / {lowA}</td><td>{b} / {lowB}</td>
      </tr>)}</tbody>
    </table>
    <p>《永劫无间》2K 极致下，5060 OC 平均帧高 2 FPS，低帧反而低 8 FPS。
      <a href="https://finance.sina.cn/tech/2025-06-04/detail-ineyximy4266615.d.html?vt=4" target="_blank" rel="noreferrer">IT之家 2025-06-04 评测</a>
      未注明测试路线及游戏版本号，仅供参考，不参与自动排名。</p>
  </details>;
}

export function OnlineGameSamples() {
  return <details className="nx-ask-help">
    <summary>2K 网游实测 · 三角洲行动、永劫无间、CS2</summary>
    <p>锐龙 5 9600X 搭配技嘉 RTX 5060 Ti AERO OC 8GB，驱动 591.86，Windows 25H2。仅供这一套配置参考，不参与跨卡排名。</p>
    <table className="nx-samples">
      <thead><tr><th>游戏与设置</th><th>平均 FPS</th><th>1% Low</th></tr></thead>
      <tbody>{samples.map(s => <tr key={s.game + s.mode}><td>{s.game} · {s.mode}</td><td>{s.avg}</td><td>{s.low}</td></tr>)}</tbody>
    </table>
    <p>1% Low 反映低帧表现。帧生成提高显示帧率，不能直接等同于原生渲染的操作响应。数据来自 <a href="https://www.ithome.com/0/925/047.htm" target="_blank" rel="noreferrer">IT 之家 2026-03-02 评测</a>。</p>
  </details>;
}
