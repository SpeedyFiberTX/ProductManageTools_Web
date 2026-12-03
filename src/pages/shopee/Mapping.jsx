import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useApi } from '../../lib/api';
import SimplePagination from '../../component/SimplePagination';

// 與 PChome 庫存同一個服務（Ecommerce-Sync）
const API_BASE = import.meta.env.VITE_PCHOME_API_BASE;
const PAGE_SIZE = 50;

const SOURCE_LABELS = { ecount: 'ECOUNT', pchome: 'PChome' };
const SHIPTYPE_LABELS = { Trans: '轉單', Consign: '寄倉' };

const has = (obj, key) => Boolean(key) && Object.prototype.hasOwnProperty.call(obj, key);

export default function ShopeeMapping() {
  const { getJson, fetch: apiFetch } = useApi();

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [items, setItems] = useState([]);
  const [ecount, setEcount] = useState({}); // ECOUNT SKU -> 數量
  const [ecountStatus, setEcountStatus] = useState(null);
  // PChome 上架商品（另一支 API 載入，較慢、失敗不影響其他功能）
  const [pchomeItems, setPchomeItems] = useState([]);
  const [pchomeStatus, setPchomeStatus] = useState(null);
  const [pchomeLoading, setPchomeLoading] = useState(false);
  const [savingId, setSavingId] = useState(null);

  // 編輯中的欄位：{ id, field: 'ecount' | 'pchome' }
  const [editing, setEditing] = useState(null);
  const [editValue, setEditValue] = useState('');

  const [searchText, setSearchText] = useState('');
  const [filter, setFilter] = useState('unmatched');
  const [currentPage, setCurrentPage] = useState(1);

  const ecountReady = ecountStatus === 'ok';
  const pchomeReady = pchomeStatus === 'ok';
  const pchomeById = useMemo(
    () => Object.fromEntries(pchomeItems.map((p) => [p.id, p])),
    [pchomeItems]
  );

  const isPchome = (m) => m.stock_source === 'pchome';
  // SKU 或同步設定任一被人工改過
  const isManual = (m) => m.ecount_sku_source === 'manual' || m.sync_enabled_source === 'manual';
  // 有同步、但依其庫存來源找不到對象 → 需要處理
  const isUnmatched = (m) => {
    if (!m.sync_enabled) return false;
    if (isPchome(m)) return !m.pchome_product_id || (pchomeReady && !has(pchomeById, m.pchome_product_id));
    return !m.ecount_sku || (ecountReady && !has(ecount, m.ecount_sku));
  };

  const fetchPchome = async () => {
    setPchomeLoading(true);
    try {
      const res = await getJson(`${API_BASE}/inventory/shopee/pchome-products?_=${Date.now()}`, {
        credentials: 'omit',
      });
      setPchomeItems(Array.isArray(res?.items) ? res.items : []);
      setPchomeStatus(res?.pchome_status ?? null);
    } catch (err) {
      console.error(err);
      setPchomeItems([]);
      setPchomeStatus(`讀取失敗：${err?.message || ''}`);
    } finally {
      setPchomeLoading(false);
    }
  };

  const fetchData = async () => {
    setLoading(true);
    setError('');
    fetchPchome();
    try {
      const res = await getJson(`${API_BASE}/inventory/shopee/mapping?_=${Date.now()}`, {
        credentials: 'omit',
      });
      setItems(Array.isArray(res?.items) ? res.items : []);
      setEcount(res?.ecount || {});
      setEcountStatus(res?.ecount_status ?? null);
      setEditing(null);
    } catch (err) {
      console.error(err);
      setItems([]);
      setError('資料載入失敗，請稍後再試。');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const update = async (m, body) => {
    setSavingId(m.id);
    try {
      const resp = await apiFetch(`${API_BASE}/inventory/shopee/mapping/${m.id}`, {
        method: 'PUT',
        body: JSON.stringify(body),
        credentials: 'omit',
      });
      const text = await resp.text();
      const data = text ? JSON.parse(text) : null;
      if (!resp.ok) throw new Error(data?.detail || resp.statusText);
      setItems((prev) => prev.map((it) => (it.id === m.id ? data : it)));
      return data;
    } catch (err) {
      console.error(err);
      alert(`儲存失敗：${err?.message || '請稍後再試。'}`);
      return null;
    } finally {
      setSavingId(null);
    }
  };

  const startEdit = (m, field) => {
    setEditing({ id: m.id, field });
    setEditValue((field === 'pchome' ? m.pchome_product_id : m.ecount_sku) || '');
  };

  const saveEdit = async (m) => {
    const value = editValue.trim();
    if (editing.field === 'pchome') {
      if (value === m.pchome_product_id) return setEditing(null);
      if (value && pchomeReady && !has(pchomeById, value)) {
        if (!confirm(`PChome 查無商品編號「${value}」，仍要儲存嗎？（更新庫存時此規格會維持原值）`)) return;
      }
      if (await update(m, { pchome_product_id: value })) setEditing(null);
      return;
    }
    if (value === m.ecount_sku) return setEditing(null);
    if (value && ecountReady && !has(ecount, value)) {
      if (!confirm(`ECOUNT 查無「${value}」，仍要儲存嗎？（更新庫存時此規格會維持原值）`)) return;
    }
    if (await update(m, { ecount_sku: value })) setEditing(null);
  };

  // 依蝦皮貨號 / ECOUNT SKU 找廠商料號相同的 PChome 商品，當作預設選項
  const suggestPchomeId = (m) => {
    const keys = [m.shopee_sku, m.ecount_sku].filter(Boolean);
    const hit = pchomeItems.find((p) => keys.includes(p.vendor_pid));
    return hit?.id || '';
  };

  const changeSource = async (m, source) => {
    if (source === m.stock_source) return;
    const body = { stock_source: source };
    if (source === 'pchome' && !m.pchome_product_id) {
      const suggested = suggestPchomeId(m);
      if (suggested) body.pchome_product_id = suggested;
    }
    if (source === 'pchome' && !m.sync_enabled) {
      if (!confirm('此規格目前設為不同步，改用 PChome 同步會一併開啟同步，確定嗎？')) return;
    }
    const saved = await update(m, body);
    // 沒有預設的 PChome 商品可帶入 → 直接打開輸入框讓使用者選
    if (saved && source === 'pchome' && !saved.pchome_product_id) startEdit(saved, 'pchome');
  };

  // --- KPI ---
  const kpi = useMemo(() => ({
    total: items.length,
    unmatched: items.filter(isUnmatched).length,
    pchome: items.filter((m) => m.sync_enabled && isPchome(m)).length,
    manual: items.filter(isManual).length,
    disabled: items.filter((m) => !m.sync_enabled).length,
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [items, ecount, ecountStatus, pchomeById, pchomeStatus]);

  const filtered = useMemo(() => {
    let data = items;
    if (filter === 'unmatched') data = data.filter(isUnmatched);
    else if (filter === 'pchome') data = data.filter(isPchome);
    else if (filter === 'manual') data = data.filter(isManual);
    else if (filter === 'disabled') data = data.filter((m) => !m.sync_enabled);
    const q = searchText.trim().toLowerCase();
    if (q) {
      data = data.filter((m) =>
        [m.item_name, m.model_name, m.shopee_sku, m.ecount_sku, m.pchome_product_id, m.item_id, m.model_id]
          .some((v) => String(v || '').toLowerCase().includes(q))
      );
    }
    return data;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, filter, searchText, ecount, ecountStatus, pchomeById, pchomeStatus]);

  const totalPages = Math.ceil(filtered.length / PAGE_SIZE) || 1;
  const pageItems = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  useEffect(() => setCurrentPage(1), [filter, searchText]);
  useEffect(() => {
    if (currentPage > totalPages) setCurrentPage(totalPages);
  }, [currentPage, totalPages]);

  // 自動完成清單（只在編輯中產生，避免一次渲染上千個 option）
  const q = editValue.trim().toLowerCase();
  const ecountOptions = editing?.field === 'ecount'
    ? Object.keys(ecount).filter((s) => s.toLowerCase().includes(q)).slice(0, 50)
    : [];
  const pchomeOptions = editing?.field === 'pchome'
    ? pchomeItems
        .filter((p) => [p.id, p.vendor_pid, p.name].some((v) => String(v || '').toLowerCase().includes(q)))
        .slice(0, 50)
    : [];

  return (
    <div className="max-w-7xl mx-auto p-6 space-y-6">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-800">蝦皮 SKU 對應管理</h1>
          <p className="text-slate-500 text-sm">
            蝦皮規格（商品ID + 商品選項ID）的庫存來源。預設依 ECOUNT SKU 同步，也可逐筆改成與 PChome 商品的可賣量同步。
            商品名稱含「現貨」且規格名稱不含「預購」的規格自動設為同步庫存。
          </p>
        </div>
        <div className="flex gap-2 shrink-0">
          <Link
            to="/shopee/inventory"
            className="px-4 py-2 rounded-xl border border-slate-300 bg-white text-sm text-slate-600 hover:bg-slate-50 transition"
          >
            ← 蝦皮庫存更新
          </Link>
          <button
            onClick={fetchData}
            disabled={loading}
            className="px-4 py-2 rounded-xl border border-slate-300 bg-white text-sm text-slate-600 hover:bg-slate-50 disabled:opacity-50 transition"
          >
            {loading ? '載入中...' : '🔄 重新整理'}
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>
      )}
      {!loading && ecountStatus && !ecountReady && (
        <div className="rounded-xl border border-orange-200 bg-orange-50 p-3 text-sm text-orange-800">
          ⚠️ ECOUNT 庫存讀取異常，無法檢查 SKU 是否存在：
          <span className="ml-1 font-mono text-xs break-all">{ecountStatus}</span>
        </div>
      )}
      {!pchomeLoading && pchomeStatus && !pchomeReady && (
        <div className="rounded-xl border border-orange-200 bg-orange-50 p-3 text-sm text-orange-800">
          ⚠️ PChome 商品讀取異常，無法選擇或檢查 PChome 商品編號：
          <span className="ml-1 font-mono text-xs break-all">{pchomeStatus}</span>
        </div>
      )}
      {!loading && items.length === 0 && !error && (
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-600">
          目前沒有任何對應。請先到 <Link to="/shopee/inventory" className="underline">蝦皮庫存更新</Link> 上傳一次蝦皮表單，系統會自動建立。
        </div>
      )}

      <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
        <KPICard title="規格數" value={kpi.total} color="text-blue-600" />
        <KPICard title="未對應 / 來源查無" value={kpi.unmatched} color="text-amber-600" />
        <KPICard title="PChome 同步" value={kpi.pchome} color="text-sky-600" />
        <KPICard title="人工設定" value={kpi.manual} color="text-indigo-600" />
        <KPICard title="不同步" value={kpi.disabled} color="text-slate-600" />
      </div>

      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="p-6 border-b border-slate-100 flex flex-col sm:flex-row justify-between items-center gap-4">
          <div>
            <h3 className="font-bold text-slate-700">對應清單</h3>
            <p className="text-xs text-slate-400 mt-1">
              人工設定的 SKU 與同步設定不會被之後的上傳覆蓋；「改回自動」會重新依蝦皮貨號帶入 SKU、依商品名稱判斷是否同步（不影響庫存來源）。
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
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              className="px-3 py-2 rounded-xl border border-slate-300 bg-white text-sm text-slate-600 outline-none focus:ring-2 focus:ring-indigo-500"
            >
              <option value="unmatched">未對應 / 來源查無</option>
              <option value="all">全部</option>
              <option value="pchome">PChome 同步</option>
              <option value="manual">人工設定</option>
              <option value="disabled">不同步</option>
            </select>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-slate-50 text-slate-500 font-medium border-b border-slate-100">
              <tr>
                <th className="px-4 py-3">商品 / 規格</th>
                <th className="px-4 py-3 whitespace-nowrap">蝦皮貨號</th>
                <th className="px-4 py-3 whitespace-nowrap">庫存來源</th>
                <th className="px-4 py-3 whitespace-nowrap">對應</th>
                <th className="px-4 py-3 text-right whitespace-nowrap">來源庫存</th>
                <th className="px-4 py-3 text-center whitespace-nowrap">同步庫存</th>
                <th className="px-4 py-3 text-center whitespace-nowrap">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {pageItems.map((m) => {
                const isEditing = editing?.id === m.id;
                const saving = savingId === m.id;
                const pchome = isPchome(m);
                const pchomeProduct = pchomeById[m.pchome_product_id];
                const ecountFound = has(ecount, m.ecount_sku);
                const editField = isEditing ? editing.field : null;
                const editInvalid =
                  editValue.trim() &&
                  (editField === 'pchome'
                    ? pchomeReady && !has(pchomeById, editValue.trim())
                    : ecountReady && !has(ecount, editValue.trim()));
                return (
                  <tr key={m.id} className={isEditing ? 'bg-indigo-50/60' : 'hover:bg-slate-50'}>
                    <td className="px-4 py-3 text-slate-700">
                      <div className="line-clamp-2">{m.item_name}</div>
                      <div className="text-xs text-slate-400 mt-0.5">
                        {m.model_name || '（單一規格）'} · {m.item_id}/{m.model_id}
                      </div>
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-500">{m.shopee_sku || '—'}</td>
                    <td className="px-4 py-3">
                      <select
                        value={m.stock_source || 'ecount'}
                        disabled={saving || isEditing}
                        onChange={(e) => changeSource(m, e.target.value)}
                        className={`px-2 py-1 rounded-lg border text-xs outline-none focus:ring-2 focus:ring-indigo-500 ${
                          pchome ? 'border-sky-300 bg-sky-50 text-sky-700' : 'border-slate-300 bg-white text-slate-600'
                        }`}
                      >
                        <option value="ecount">{SOURCE_LABELS.ecount}</option>
                        <option value="pchome">{SOURCE_LABELS.pchome}</option>
                      </select>
                    </td>
                    <td className="px-4 py-3 font-mono text-xs">
                      {isEditing ? (
                        <input
                          type="text"
                          autoFocus
                          list={editField === 'pchome' ? 'pchome-product-list' : 'ecount-sku-list'}
                          placeholder={editField === 'pchome' ? 'PChome 商品編號（可搜尋名稱）' : 'ECOUNT SKU'}
                          value={editValue}
                          onChange={(e) => setEditValue(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') saveEdit(m);
                            if (e.key === 'Escape') setEditing(null);
                          }}
                          className={`w-60 px-2 py-1 rounded-lg border outline-none focus:ring-2 ${
                            editInvalid ? 'border-orange-400 focus:ring-orange-400' : 'border-indigo-300 focus:ring-indigo-500'
                          }`}
                        />
                      ) : pchome ? (
                        <div>
                          <span className={m.pchome_product_id && pchomeReady && !pchomeProduct ? 'text-orange-600' : 'text-slate-700'}>
                            {m.pchome_product_id || '—'}
                          </span>
                          {pchomeProduct && (
                            <div className="font-sans text-[11px] text-slate-400 mt-0.5 line-clamp-1" title={pchomeProduct.name}>
                              {SHIPTYPE_LABELS[pchomeProduct.shiptype] || pchomeProduct.shiptype} · {pchomeProduct.name}
                            </div>
                          )}
                        </div>
                      ) : (
                        <span className="inline-flex items-center gap-1.5">
                          <span className={m.ecount_sku && ecountReady && !ecountFound ? 'text-orange-600' : 'text-slate-700'}>
                            {m.ecount_sku || '—'}
                          </span>
                          <span
                            className={`shrink-0 whitespace-nowrap px-1.5 py-0.5 rounded text-[10px] border ${
                              m.ecount_sku_source === 'manual'
                                ? 'bg-indigo-50 text-indigo-600 border-indigo-200'
                                : 'bg-slate-50 text-slate-400 border-slate-200'
                            }`}
                          >
                            {m.ecount_sku_source === 'manual' ? '人工' : '自動'}
                          </span>
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-slate-600">
                      {pchome ? (
                        pchomeProduct ? Number(pchomeProduct.qty).toLocaleString() : (
                          <span className="text-slate-400" title={m.pchome_product_id ? 'PChome 查無此商品' : '未選擇 PChome 商品'}>—</span>
                        )
                      ) : ecountFound ? Number(ecount[m.ecount_sku]).toLocaleString() : (
                        <span className="text-slate-400" title={m.ecount_sku ? 'ECOUNT 查無此 SKU' : '未對應'}>—</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-center">
                      <input
                        type="checkbox"
                        checked={m.sync_enabled}
                        disabled={saving}
                        onChange={(e) => update(m, { sync_enabled: e.target.checked })}
                        className="h-4 w-4 accent-indigo-600 cursor-pointer align-middle"
                      />
                      {m.sync_enabled_source === 'manual' && (
                        <span
                          title="人工切換過，不會再依商品名稱自動判斷"
                          className="ml-1.5 whitespace-nowrap px-1.5 py-0.5 rounded text-[10px] border bg-indigo-50 text-indigo-600 border-indigo-200 align-middle cursor-help"
                        >
                          人工
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-center whitespace-nowrap">
                      {isEditing ? (
                        <div className="flex justify-center gap-2">
                          <button
                            onClick={() => saveEdit(m)}
                            disabled={saving}
                            className="px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs hover:bg-indigo-700 disabled:opacity-40"
                          >
                            {saving ? '儲存中' : '儲存'}
                          </button>
                          <button
                            onClick={() => setEditing(null)}
                            className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-600 text-xs hover:bg-slate-50"
                          >
                            取消
                          </button>
                        </div>
                      ) : (
                        <div className="flex justify-center gap-2">
                          <button
                            onClick={() => startEdit(m, pchome ? 'pchome' : 'ecount')}
                            disabled={editing !== null || saving}
                            className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-600 text-xs hover:bg-slate-50 disabled:opacity-40"
                          >
                            {pchome ? '選擇 PChome 商品' : '修改 SKU'}
                          </button>
                          {isManual(m) && (
                            <button
                              onClick={() => update(m, { reset_auto: true })}
                              disabled={editing !== null || saving}
                              className="px-3 py-1.5 rounded-lg border border-amber-300 bg-white text-amber-700 text-xs hover:bg-amber-50 disabled:opacity-40"
                            >
                              改回自動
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
                  <td colSpan={7} className="px-6 py-12 text-center text-slate-400">
                    {loading ? '資料載入中...' : '無符合條件的資料'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* 輸入時的自動完成清單 */}
        <datalist id="ecount-sku-list">
          {ecountOptions.map((s) => <option key={s} value={s} />)}
        </datalist>
        <datalist id="pchome-product-list">
          {pchomeOptions.map((p) => (
            <option key={p.id} value={p.id}>
              {`${p.vendor_pid || '—'}｜${p.name}｜可賣量 ${p.qty}`}
            </option>
          ))}
        </datalist>

        <SimplePagination
          currentPage={currentPage}
          totalPages={totalPages}
          totalCount={filtered.length}
          pageSize={PAGE_SIZE}
          onChange={setCurrentPage}
        />
      </div>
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
