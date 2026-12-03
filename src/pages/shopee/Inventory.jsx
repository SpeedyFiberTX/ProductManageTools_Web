import { useMemo, useRef, useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { useApi } from '../../lib/api';
import SimplePagination from '../../component/SimplePagination';

// 蝦皮庫存 API 與 PChome 庫存 API 在同一個服務（Ecommerce-Sync），共用同一個 base
const API_BASE = import.meta.env.VITE_PCHOME_API_BASE;

const STATUS_META = {
  updated: { label: '將更新', className: 'bg-indigo-50 text-indigo-700 border-indigo-200' },
  unchanged: { label: '數量相同', className: 'bg-slate-50 text-slate-500 border-slate-200' },
  disabled: { label: '不同步', className: 'bg-slate-100 text-slate-600 border-slate-300' },
  no_sku: { label: '未對應 SKU', className: 'bg-amber-50 text-amber-700 border-amber-200' },
  not_in_ecount: { label: 'ECOUNT 查無', className: 'bg-orange-50 text-orange-700 border-orange-200' },
  no_pchome_id: { label: '未選 PChome 商品', className: 'bg-amber-50 text-amber-700 border-amber-200' },
  not_in_pchome: { label: 'PChome 查無', className: 'bg-orange-50 text-orange-700 border-orange-200' },
  pchome_unavailable: { label: 'PChome 讀取失敗', className: 'bg-red-50 text-red-700 border-red-200' },
  no_mapping: { label: '尚未建立對應', className: 'bg-red-50 text-red-700 border-red-200' },
};

// 對不到來源（庫存維持原值）的狀態
const UNMATCHED_STATUSES = ['no_sku', 'not_in_ecount', 'no_pchome_id', 'not_in_pchome', 'pchome_unavailable', 'no_mapping'];
const isPchomeItem = (it) => it.stock_source === 'pchome';

const PAGE_SIZE = 50;

// 最終要寫入的數量：手動修改優先，其次是系統計算值；null 代表維持原值
const finalStock = (item, edits) =>
  item.key in edits ? edits[item.key] : item.new_stock;

const willChange = (item, edits) => {
  const next = finalStock(item, edits);
  return next !== null && next !== undefined && next !== item.stock;
};

const fmt = (v) => (v === null || v === undefined ? '—' : Number(v).toLocaleString());

export default function ShopeeInventory() {
  const { fetch: apiFetch } = useApi();
  const fileInputRef = useRef(null);

  const [file, setFile] = useState(null);
  const [loading, setLoading] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null); // preview 回應
  const [edits, setEdits] = useState({}); // { [key]: qty } 手動修改
  const [editingKey, setEditingKey] = useState(null);
  const [editValue, setEditValue] = useState('');

  const [searchText, setSearchText] = useState('');
  const [statusFilter, setStatusFilter] = useState('will_change');
  const [currentPage, setCurrentPage] = useState(1);

  const items = useMemo(() => result?.items ?? [], [result]);

  // 回應非 2xx 時取出後端的錯誤說明（FastAPI 放在 detail）
  const readError = async (resp) => {
    const text = await resp.text();
    try {
      const data = JSON.parse(text);
      return data?.detail || data?.message || resp.statusText;
    } catch {
      return text || resp.statusText;
    }
  };

  const buildForm = (extra = {}) => {
    const form = new FormData();
    form.append('file', file);
    Object.entries(extra).forEach(([k, v]) => form.append(k, v));
    return form;
  };

  // --- 上傳並預覽 ---
  const handlePreview = async () => {
    if (!file) return;
    setLoading(true);
    setError('');
    try {
      const resp = await apiFetch(`${API_BASE}/inventory/shopee/preview`, {
        method: 'POST',
        body: buildForm(),
        credentials: 'omit',
      });
      if (!resp.ok) throw new Error(await readError(resp));
      const data = await resp.json();
      setResult(data);
      setEdits({});
      setEditingKey(null);
      setCurrentPage(1);
      setStatusFilter('will_change');
    } catch (err) {
      console.error(err);
      setResult(null);
      setError(`計算失敗：${err?.message || '請稍後再試。'}`);
    } finally {
      setLoading(false);
    }
  };

  // --- 下載更新後的 Excel ---
  const handleDownload = async () => {
    if (!file || !result) return;
    setDownloading(true);
    setError('');
    try {
      const resp = await apiFetch(`${API_BASE}/inventory/shopee/export`, {
        method: 'POST',
        body: buildForm({ overrides: JSON.stringify(edits) }),
        credentials: 'omit',
      });
      if (!resp.ok) throw new Error(await readError(resp));
      const blob = await resp.blob();

      const base = (file.name || 'shopee').replace(/\.xlsx$/i, '');
      const d = new Date();
      const pad = (n) => String(n).padStart(2, '0');
      const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${base}_synced_${stamp}.xlsx`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      console.error(err);
      setError(`下載失敗：${err?.message || '請稍後再試。'}`);
    } finally {
      setDownloading(false);
    }
  };

  const onFileChange = (e) => {
    const f = e.target.files?.[0] || null;
    setFile(f);
    setResult(null);
    setEdits({});
    setError('');
  };

  // --- KPI ---
  const kpi = useMemo(() => {
    const count = (s) => items.filter((it) => it.status === s).length;
    return {
      total: items.length,
      change: items.filter((it) => willChange(it, edits)).length,
      unmatched: items.filter((it) => UNMATCHED_STATUSES.includes(it.status)).length,
      pchome: items.filter((it) => it.sync_enabled && isPchomeItem(it)).length,
      disabled: count('disabled'),
      shared: items.filter((it) => it.shared_count > 1).length,
    };
  }, [items, edits]);

  // --- 搜尋 / 篩選 ---
  const filtered = useMemo(() => {
    let data = items;
    if (statusFilter === 'will_change') {
      data = data.filter((it) => willChange(it, edits));
    } else if (statusFilter === 'unmatched') {
      data = data.filter((it) => UNMATCHED_STATUSES.includes(it.status));
    } else if (statusFilter === 'pchome') {
      data = data.filter((it) => it.sync_enabled && isPchomeItem(it));
    } else if (statusFilter === 'shared') {
      data = data.filter((it) => it.shared_count > 1);
    } else if (statusFilter === 'edited') {
      data = data.filter((it) => it.key in edits);
    } else if (statusFilter !== 'all') {
      data = data.filter((it) => it.status === statusFilter);
    }
    const q = searchText.trim().toLowerCase();
    if (q) {
      data = data.filter((it) =>
        [it.item_name, it.model_name, it.shopee_sku, it.ecount_sku, it.pchome_product_id, it.item_id, it.model_id]
          .some((v) => String(v || '').toLowerCase().includes(q))
      );
    }
    return data;
  }, [items, edits, statusFilter, searchText]);

  const totalPages = Math.ceil(filtered.length / PAGE_SIZE) || 1;
  const pageItems = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  useEffect(() => setCurrentPage(1), [statusFilter, searchText]);
  useEffect(() => {
    if (currentPage > totalPages) setCurrentPage(totalPages);
  }, [currentPage, totalPages]);

  // --- 手動修改 ---
  const startEdit = (it) => {
    setEditingKey(it.key);
    const current = finalStock(it, edits);
    setEditValue(String(current ?? it.stock ?? 0));
  };

  const confirmEdit = (it) => {
    const qty = Number(editValue);
    if (editValue === '' || !Number.isInteger(qty) || qty < 0) {
      alert('請輸入 0 或正整數的庫存數量。');
      return;
    }
    setEdits((prev) => {
      const next = { ...prev };
      // 與系統計算值相同 → 視為沒有手動修改
      if (qty === (it.new_stock ?? it.stock)) delete next[it.key];
      else next[it.key] = qty;
      return next;
    });
    setEditingKey(null);
  };

  const revertEdit = (key) =>
    setEdits((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });

  const editCount = Object.keys(edits).length;

  return (
    <div className="max-w-7xl mx-auto p-6 space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-800">蝦皮庫存更新</h1>
          <p className="text-slate-500 text-sm">
            上傳蝦皮「批次更新銷售資訊」Excel，依 ECOUNT（或指定的 PChome 商品）庫存更新庫存欄後下載，再到蝦皮賣家中心上傳。
          </p>
        </div>
        <Link
          to="/shopee/mapping"
          className="px-4 py-2 rounded-xl border border-slate-300 bg-white text-sm text-slate-600 hover:bg-slate-50 transition"
        >
          🔗 SKU 對應管理
        </Link>
      </div>

      {/* 上傳 */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center gap-3">
          <input
            ref={fileInputRef}
            type="file"
            accept=".xlsx"
            hidden
            onChange={onFileChange}
          />
          <button
            onClick={() => fileInputRef.current?.click()}
            disabled={loading || downloading}
            className="px-4 py-2 rounded-xl border border-slate-300 bg-white text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-50 transition"
          >
            📂 選擇檔案
          </button>
          <span className="text-sm text-slate-600 truncate">
            {file ? file.name : '尚未選擇檔案（mass_update_sales_info_*.xlsx）'}
          </span>
          <div className="sm:ml-auto flex gap-2">
            <button
              onClick={handlePreview}
              disabled={!file || loading || downloading}
              className="px-4 py-2 rounded-xl bg-indigo-600 text-white text-sm font-medium hover:bg-indigo-700 disabled:opacity-40 disabled:cursor-not-allowed transition"
            >
              {loading ? '計算中...' : result ? '重新計算' : '上傳並計算'}
            </button>
            <button
              onClick={handleDownload}
              disabled={!result || loading || downloading || kpi.change === 0}
              className="px-4 py-2 rounded-xl bg-emerald-600 text-white text-sm font-medium hover:bg-emerald-700 disabled:opacity-40 disabled:cursor-not-allowed transition"
            >
              {downloading ? '產生中...' : `⬇️ 下載更新後 Excel${result ? ` (${kpi.change})` : ''}`}
            </button>
          </div>
        </div>
        <p className="text-xs text-slate-500">
          1.只有「商品名稱含『現貨』且規格名稱不含『預購』」的規格會同步庫存（可在 SKU 對應管理人工切換）。
        </p>
        <p className="text-xs text-slate-500">
          2.庫存來源預設為 ECOUNT，可在 SKU 對應管理逐筆改為與 PChome 商品可賣量同步。不同步、未對應、來源查無的規格會保留蝦皮原本的庫存，不會被改成 0。
        </p>
        <p className="text-xs text-slate-500">
          3.表單中的新規格會在上傳時自動加入對應表。
        </p>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>
      )}

      {result && (
        <>
          <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600">
            對應表：新增 {result.mapping?.created ?? 0} 筆、更新 {result.mapping?.updated ?? 0} 筆
            ｜ ECOUNT SKU {Number(result.ecount_sku_count || 0).toLocaleString()} 筆
            {kpi.pchome > 0 && <>｜ PChome 同步 {kpi.pchome} 筆</>}
            {editCount > 0 && <>｜ 手動修改 {editCount} 筆</>}
          </div>

          {result.pchome_status && result.pchome_status !== 'ok' && (
            <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">
              ⚠️ PChome 庫存讀取失敗，設為 PChome 同步的規格本次維持原庫存：
              <span className="ml-1 font-mono text-xs break-all">{result.pchome_status}</span>
            </div>
          )}

          {kpi.unmatched > 0 && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
              有 {kpi.unmatched.toLocaleString()} 個規格對不到庫存來源（ECOUNT / PChome），庫存將維持原值。
              可到 <Link to="/shopee/mapping" className="underline font-medium">SKU 對應管理</Link> 補上後重新計算。
            </div>
          )}

          {/* KPI */}
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
            <KPICard title="規格數" value={kpi.total} color="text-blue-600" />
            <KPICard title="將變更庫存" value={kpi.change} color="text-indigo-600" />
            <KPICard title="未對應 / 查無" value={kpi.unmatched} color="text-amber-600" />
            <KPICard title="PChome 同步" value={kpi.pchome} color="text-sky-600" />
            <KPICard title="不同步" value={kpi.disabled} color="text-slate-600" />
            <KPICard title="共用庫存" value={kpi.shared} color="text-rose-600" />
          </div>

          {/* 表格 */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="p-6 border-b border-slate-100 flex flex-col sm:flex-row justify-between items-center gap-4">
              <div>
                <h3 className="font-bold text-slate-700">預覽</h3>
                <p className="text-xs text-slate-400 mt-1">
                  「共用」表示多個蝦皮規格對到同一個 ECOUNT SKU 或 PChome 商品，各自都會填入完整庫存，請留意超賣。
                </p>
              </div>
              <div className="flex w-full sm:w-auto flex-col lg:flex-row gap-3">
                <input
                  type="text"
                  placeholder="搜尋名稱 / 貨號 / SKU / ID..."
                  className="w-full sm:w-72 px-4 py-2 rounded-xl border border-slate-300 focus:ring-2 focus:ring-indigo-500 focus:border-transparent outline-none text-sm"
                  value={searchText}
                  onChange={(e) => setSearchText(e.target.value)}
                />
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="px-3 py-2 rounded-xl border border-slate-300 bg-white text-sm text-slate-600 outline-none focus:ring-2 focus:ring-indigo-500"
                >
                  <option value="will_change">將變更庫存</option>
                  <option value="all">全部</option>
                  <option value="unmatched">未對應 / 查無</option>
                  <option value="unchanged">數量相同</option>
                  <option value="pchome">PChome 同步</option>
                  <option value="disabled">不同步</option>
                  <option value="shared">共用庫存</option>
                  <option value="edited">手動修改</option>
                </select>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 text-slate-500 font-medium border-b border-slate-100">
                  <tr>
                    <th className="px-4 py-3">商品 / 規格</th>
                    <th className="px-4 py-3 whitespace-nowrap">蝦皮貨號</th>
                    <th className="px-4 py-3 whitespace-nowrap">庫存來源 / 對應</th>
                    <th className="px-4 py-3 text-right whitespace-nowrap">來源庫存</th>
                    <th className="px-4 py-3 text-right whitespace-nowrap">蝦皮原庫存</th>
                    <th className="px-4 py-3 text-right whitespace-nowrap">新庫存</th>
                    <th className="px-4 py-3 whitespace-nowrap">狀態</th>
                    <th className="px-4 py-3 text-center whitespace-nowrap">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {pageItems.map((it) => {
                    const meta = STATUS_META[it.status] || { label: it.status, className: '' };
                    const edited = it.key in edits;
                    const next = finalStock(it, edits);
                    const changed = willChange(it, edits);
                    const isEditing = editingKey === it.key;
                    return (
                      <tr key={it.key} className={edited ? 'bg-amber-50/60' : 'hover:bg-slate-50'}>
                        <td className="px-4 py-3 text-slate-700">
                          <div className="line-clamp-2">{it.item_name}</div>
                          <div className="text-xs text-slate-400 mt-0.5">
                            {it.model_name || '（單一規格）'} · {it.item_id}/{it.model_id}
                          </div>
                        </td>
                        <td className="px-4 py-3 font-mono text-xs text-slate-500">{it.shopee_sku || '—'}</td>
                        <td className="px-4 py-3 font-mono text-xs text-slate-700 whitespace-nowrap">
                          <span
                            className={`mr-1.5 px-1.5 py-0.5 rounded text-[10px] border font-sans ${
                              isPchomeItem(it)
                                ? 'bg-sky-50 text-sky-700 border-sky-200'
                                : 'bg-slate-50 text-slate-500 border-slate-200'
                            }`}
                          >
                            {isPchomeItem(it) ? 'PChome' : 'ECOUNT'}
                          </span>
                          {(isPchomeItem(it) ? it.pchome_product_id : it.ecount_sku) || '—'}
                          {it.shared_count > 1 && (
                            <span
                              title={`${it.shared_count} 個規格共用此${isPchomeItem(it) ? ' PChome 商品' : ' ECOUNT SKU'}的庫存`}
                              className="ml-1.5 px-1.5 py-0.5 rounded bg-rose-50 text-rose-600 border border-rose-200 text-[10px] cursor-help"
                            >
                              共用 {it.shared_count}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-slate-600">{fmt(it.source_qty)}</td>
                        <td className="px-4 py-3 text-right font-mono text-slate-500">{fmt(it.stock)}</td>
                        <td className="px-4 py-3 text-right font-mono font-semibold">
                          {isEditing ? (
                            <input
                              type="number"
                              min={0}
                              step={1}
                              autoFocus
                              value={editValue}
                              onChange={(e) => setEditValue(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') confirmEdit(it);
                                if (e.key === 'Escape') setEditingKey(null);
                              }}
                              className="w-20 px-2 py-1 text-right rounded-lg border border-indigo-300 outline-none focus:ring-2 focus:ring-indigo-500"
                            />
                          ) : next === null || next === undefined ? (
                            <span className="text-slate-400 font-normal">維持</span>
                          ) : (
                            <span className={changed ? (next <= 0 ? 'text-red-500' : 'text-emerald-600') : 'text-slate-500'}>
                              {fmt(next)}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <span className={`px-2 py-0.5 rounded-lg border text-xs ${meta.className}`}>{meta.label}</span>
                          {edited && (
                            <span className="ml-1 px-2 py-0.5 rounded-lg border text-xs bg-amber-50 text-amber-700 border-amber-200">
                              手動
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-center whitespace-nowrap">
                          {isEditing ? (
                            <div className="flex justify-center gap-2">
                              <button
                                onClick={() => confirmEdit(it)}
                                className="px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs hover:bg-indigo-700"
                              >
                                確認
                              </button>
                              <button
                                onClick={() => setEditingKey(null)}
                                className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-600 text-xs hover:bg-slate-50"
                              >
                                取消
                              </button>
                            </div>
                          ) : (
                            <div className="flex justify-center gap-2">
                              <button
                                onClick={() => startEdit(it)}
                                disabled={editingKey !== null}
                                className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-600 text-xs hover:bg-slate-50 disabled:opacity-40"
                              >
                                修改
                              </button>
                              {edited && (
                                <button
                                  onClick={() => revertEdit(it.key)}
                                  disabled={editingKey !== null}
                                  className="px-3 py-1.5 rounded-lg border border-amber-300 bg-white text-amber-700 text-xs hover:bg-amber-50 disabled:opacity-40"
                                >
                                  還原
                                </button>
                              )}
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                  {pageItems.length === 0 && (
                    <tr>
                      <td colSpan={8} className="px-6 py-12 text-center text-slate-400">無符合條件的資料</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            <SimplePagination
              currentPage={currentPage}
              totalPages={totalPages}
              totalCount={filtered.length}
              pageSize={PAGE_SIZE}
              onChange={setCurrentPage}
            />
          </div>
        </>
      )}
    </div>
  );
}

function KPICard({ title, value, color }) {
  return (
    <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm">
      <p className="text-slate-500 text-xs font-medium uppercase tracking-wide mb-1">{title}</p>
      <p className={`text-2xl font-bold ${color}`}>{Number(value || 0).toLocaleString()}</p>
    </div>
  );
}
