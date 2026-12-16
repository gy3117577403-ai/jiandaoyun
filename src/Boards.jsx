import React, { useEffect, useState } from 'react';
import {
  BarChart3,
  CalendarDays,
  ChartNoAxesCombined,
  Download,
  Filter,
  Info,
  RefreshCw,
  TriangleAlert,
} from 'lucide-react';
import { boardLabels, metricDescription } from '../shared/boards.js';
import { api, Issues, fmtDate, Dialog } from './ui.jsx';

const money = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 8 }),
  exact = (n) => money.format(Number(n) || 0);
const short = new Intl.NumberFormat('zh-CN', { notation: 'compact', maximumFractionDigits: 1 });
const colors = ['#6258b4', '#418a83', '#ac733f', '#547ba8', '#b35971', '#728950', '#767184'];
const monetary = new Set(['offer', 'deal', 'total']);
function NoData() {
  return (
    <div className="plot-empty">
      <BarChart3 size={23} strokeWidth={1.3} />
      <span>当前范围内暂无报价数据</span>
    </div>
  );
}
function DataTable({ c }) {
  if (!c.rows.length) return <NoData />;
  return (
    <div className="board-table-scroll">
      <table className="board-table">
        <thead>
          <tr>
            {c.columns.map((k) => (
              <th key={k}>{boardLabels[k]}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {c.rows.map((r, i) => (
            <tr key={i}>
              {c.columns.map((k) => (
                <td key={k}>
                  {r[k] === '' ? '—' : monetary.has(k) && r[k] !== '受限' ? exact(r[k]) : r[k]}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
function Bars({ groups }) {
  const max = Math.max(1, ...groups.map((g) => Math.abs(Number(g.value))));
  return (
    <div className="bar-plot">
      {groups.map((g, i) => (
        <div className="bar-entry" key={g.label + '|' + g.series}>
          <div>
            <span>{g.label}</span>
            <b title={g.value + ' 元'}>{exact(g.value)}</b>
          </div>
          <div className="bar-track">
            <i
              style={{
                width: (Math.abs(g.value) / max) * 100 + '%',
                background: Number(g.value) < 0 ? '#b35971' : colors[i % colors.length],
              }}
            />
          </div>
        </div>
      ))}
    </div>
  );
}
function Line({ groups }) {
  const w = 510,
    h = 152,
    x0 = 54,
    x1 = w - 23,
    y0 = 18,
    y1 = h - 29;
  const hi = Math.max(0, ...groups.map((g) => Number(g.value))),
    lo = Math.min(0, ...groups.map((g) => Number(g.value))),
    range = hi - lo || 1;
  const x = (i) =>
      groups.length === 1 ? (x0 + x1) / 2 : x0 + (i * (x1 - x0)) / (groups.length - 1),
    y = (v) => y1 - ((v - lo) / range) * (y1 - y0);
  const points = groups.map((g, i) => x(i) + ',' + y(Number(g.value))).join(' ');
  return (
    <svg
      className="line-plot"
      role="img"
      aria-label="按更新时间月份的金额趋势"
      viewBox={'0 0 ' + w + ' ' + h}
    >
      {[0, 0.5, 1].map((f) => {
        const v = lo + range * f;
        return (
          <g key={f}>
            <line x1={x0} x2={x1} y1={y(v)} y2={y(v)} stroke="#e7e8ef" strokeDasharray="3 3" />
            <text x={x0 - 7} y={y(v) + 4} textAnchor="end">
              {short.format(v)}
            </text>
          </g>
        );
      })}
      <polyline
        points={points}
        fill="none"
        stroke={colors[0]}
        strokeWidth="2.5"
        strokeLinejoin="round"
      />
      {groups.map((g, i) => (
        <g key={g.label}>
          <circle cx={x(i)} cy={y(Number(g.value))} r="4" fill={colors[0]}>
            <title>{g.label + '　' + g.value + ' 元'}</title>
          </circle>
          {(groups.length <= 6 || i === 0 || i === groups.length - 1 || i % 3 === 0) && (
            <text x={x(i)} y={h - 6} textAnchor="middle">
              {g.label}
            </text>
          )}
        </g>
      ))}
    </svg>
  );
}
function Donut({ groups }) {
  const total = groups.reduce((n, g) => n + Number(g.value), 0);
  if (total <= 0 || groups.some((g) => Number(g.value) < 0)) return <Bars groups={groups} />;
  let pos = 0;
  const stops = groups
    .map((g, i) => {
      const from = pos;
      pos += (Number(g.value) / total) * 100;
      return colors[i % colors.length] + ' ' + from + '% ' + pos + '%';
    })
    .join(',');
  return (
    <div className="donut-plot">
      <div aria-hidden className="donut" style={{ background: 'conic-gradient(' + stops + ')' }} />
      <ul>
        {groups.map((g, i) => (
          <li key={g.label}>
            <i style={{ background: colors[i % colors.length] }} />
            <span>{g.label}</span>
            <b title={g.value + ' 元'}>{exact(g.value)}</b>
          </li>
        ))}
      </ul>
    </div>
  );
}
function Card({ c }) {
  const desc = metricDescription(c);
  return (
    <article className={'board-card component-' + c.kind} aria-label={c.title}>
      <header>
        <h2>{c.title}</h2>
        {c.kind !== 'issue' && (
          <span className="board-unit">{c.kind === 'detail' ? c.count + ' 条' : '元'}</span>
        )}
      </header>
      {c.kind === 'issue' ? (
        <div className="source-issue">
          <TriangleAlert size={17} />
          <div>
            <strong>源筛选已失效</strong>
            <p>{c.reason}</p>
            <div className="source-controls">
              {['报价编号', '客户简称'].map((label) => (
                <label key={label}>
                  {label}{' '}
                  <input disabled aria-label={label + '（仅自助管理）'} placeholder="随组件停用" />
                </label>
              ))}
            </div>
          </div>
        </div>
      ) : (
        <>
          {c.kind === 'detail' ? (
            <DataTable c={c} />
          ) : c.groups?.length ? (
            c.kind === 'line' ? (
              <Line groups={c.groups} />
            ) : c.kind === 'pie' ? (
              <Donut groups={c.groups} />
            ) : (
              <Bars groups={c.groups} />
            )
          ) : (
            <NoData />
          )}
          {c.series && c.groups?.length > 0 && (
            <small className="series-caption">
              {[...new Set(c.groups.map((g) => g.series))].join('、')}
            </small>
          )}
          <details className="metric-help">
            <summary>
              <Info size={13} />
              统计口径
            </summary>
            <p>{desc}</p>
            {c.groups?.length > 0 && (
              <ul>
                {c.groups.map((g) => (
                  <li key={g.label + '|' + g.series}>
                    {[g.series, g.label].filter(Boolean).join(' · ')}　{g.value} 元
                  </li>
                ))}
              </ul>
            )}
          </details>
        </>
      )}
    </article>
  );
}
function Reconciliation({ onClose }) {
  const [data, setData] = useState(null),
    [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    api('/quote-reconciliation')
      .then((d) => live && setData(d))
      .catch((e) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, []);
  return (
    <Dialog
      wide
      title="报价样单对账"
      onClose={onClose}
      footer={
        <button className="btn" onClick={onClose}>
          关闭
        </button>
      }
    >
      {error && <Issues items={[error]} />}
      {!data && !error && <p>正在计算样单…</p>}
      {data && (
        <div className="reconcile-view">
          <p>使用 2026 年 12 月的三张合成样单，在内存中按当前看板公式重算。金额单位为元。</p>
          <div className="board-table-scroll">
            <table className="board-table">
              <thead>
                <tr>
                  {['样单', '提交日期', '更新日期', '结案', '报价', '成交'].map((s) => (
                    <th key={s}>{s}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.rows.map((r) => (
                  <tr key={r.quoteNo}>
                    <td>{r.quoteNo}</td>
                    <td>{r.submitted.slice(0, 10)}</td>
                    <td>{r.updated.slice(0, 10)}</td>
                    <td>{{ won: '中标', lost: '丢标' }[r.result] || '未结案'}</td>
                    <td>{r.offer}</td>
                    <td>{r.deal || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <h3>核对结果</h3>
          <div className="board-table-scroll">
            <table className="board-table">
              <thead>
                <tr>
                  {['指标', '样单预期', '看板实算', '差额'].map((s) => (
                    <th key={s}>{s}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.checks.map((r) => (
                  <tr key={r.id}>
                    <td>{r.title}</td>
                    <td>{r.expected}</td>
                    <td>{r.actual}</td>
                    <td>{r.difference}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p>
            原配置的月中标金额卡汇总当月更新单据的成交价格，乙单的 5
            元计入其中。中标明细按结案结果筛选，仅列甲单的 72 元。
          </p>
        </div>
      )}
    </Dialog>
  );
}
const filterNames = { customer: '客户全称', owner: '所属业务员', projectType: '项目类型' };
export default function Boards({ page, actor, navigate }) {
  const id = page === 'analysis' ? 'analysis' : 'monthly';
  const [filters, setFilters] = useState({ customer: '', owner: '', projectType: '' }),
    [revision, setRevision] = useState(0),
    [checking, setChecking] = useState(false),
    [view, setView] = useState(null),
    [error, setError] = useState(''),
    [loading, setLoading] = useState(true);
  const args = new URLSearchParams(Object.entries(filters).filter(([, v]) => v)).toString();
  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError('');
    api('/boards/' + id + (args ? '?' + args : ''))
      .then((res) => {
        if (alive) setView(res);
      })
      .catch((e) => {
        if (alive) {
          setView(null);
          setError(e.message);
        }
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [id, args, actor, revision]);
  const title = id === 'monthly' ? '报价管理看板' : '中失标分析看板';
  return (
    <main className="boards-page">
      <header className="boards-head">
        <div>
          <div className="board-period">
            <CalendarDays size={14} />
            {id === 'monthly' ? '本月与在办项目' : '过去一年'}
          </div>
          <h1>{title}</h1>
        </div>
        <div className="actions">
          <button className="btn" disabled={!view} onClick={() => setChecking(true)}>
            样单对账
          </button>
          <button className="btn" disabled={loading} onClick={() => setRevision((x) => x + 1)}>
            <RefreshCw size={15} />
            刷新
          </button>
        </div>
      </header>
      {checking && <Reconciliation onClose={() => setChecking(false)} />}
      <nav className="board-nav" aria-label="切换看板">
        {[
          ['monthly', '报价管理看板', BarChart3],
          ['analysis', '中失标分析看板', ChartNoAxesCombined],
        ].map(([k, t, I]) => (
          <button
            key={k}
            aria-current={id === k ? 'page' : undefined}
            onClick={() => navigate('boards/' + k)}
          >
            <I size={16} />
            {t}
          </button>
        ))}
      </nav>
      <div className="board-filters">
        <Filter size={16} />
        {Object.entries(filterNames).map(([k, l]) => (
          <label key={k}>
            {l}
            <select
              aria-label={'筛选' + l}
              value={filters[k]}
              onChange={(e) => setFilters({ ...filters, [k]: e.target.value })}
            >
              <option value="">全部</option>
              {(view?.options[k] || []).map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
        ))}
        {args && (
          <button
            className="text-btn"
            onClick={() => setFilters({ customer: '', owner: '', projectType: '' })}
          >
            清除筛选
          </button>
        )}
        <span className="scope">{view?.scope}</span>
      </div>
      <Issues items={error ? [error] : []} />
      {loading ? (
        <div className="board-loading" role="status">
          正在统计报价…
        </div>
      ) : (
        view && (
          <>
            <section className="metric-grid" aria-label="金额指标">
              {view.cards
                .filter((c) => c.kind === 'metric')
                .map((c, i) => (
                  <article className={'metric-tile metric-' + i} key={c.id}>
                    <div>
                      <h2>{c.title}</h2>
                      {c.export && (
                        <a
                          title={'导出' + c.title}
                          aria-label={'导出' + c.title}
                          href={'/api/boards/' + id + '/export/' + c.id + (args ? '?' + args : '')}
                        >
                          <Download size={15} />
                        </a>
                      )}
                    </div>
                    <p title={c.value + ' 元'}>
                      <small>¥</small>
                      {exact(c.value)}
                    </p>
                    <details className="metric-help">
                      <summary>
                        <Info size={13} />
                        统计口径
                      </summary>
                      <p>
                        {metricDescription(c)}
                        {c.ignoreFilters?.length
                          ? ' 此指标不随' +
                            c.ignoreFilters.map((k) => filterNames[k]).join('、') +
                            '筛选。'
                          : ''}
                      </p>
                    </details>
                  </article>
                ))}
            </section>
            {view.comparison && <section className="ql-compare" aria-label="中标成交对照">
              <div>
                <h2>{view.comparison.title}</h2>
                <p>按更新时间，仅计已结案的中标单{view.comparison.ignoreFilters?.includes('customer') ? '，沿用原指标的客户筛选例外' : ''}。</p>
              </div>
              <div><small>中标成交 · {view.comparison.count} 单</small>
                <strong>¥{exact(view.comparison.value)}</strong></div>
              <div><small>原看板金额</small><b>¥{exact(view.comparison.original)}</b></div>
              <div><small>原金额减中标成交</small><b>¥{exact(view.comparison.difference)}</b></div>
              {view.comparison.export && <a className="text-btn" href={'/api/boards/' + id + '/export/won-closed' + (args ? '?' + args : '')}>
                <Download size={15}/>导出对照</a>}
            </section>}
            <section className="board-grid">
              {view.cards
                .filter((c) => c.kind !== 'metric')
                .map((c) => (
                  <Card key={c.id} c={c} />
                ))}
            </section>
            <p className="board-audit">
              退回备案统计待核。当前授权范围内有 {view.returned}{' '}
              条已提交后退回备案的报价，本站暂时排除这些记录，再次提交后恢复计入。
            </p>
            <footer className="board-stamp">统计时间　{fmtDate(view.at)}</footer>
          </>
        )
      )}
    </main>
  );
}
