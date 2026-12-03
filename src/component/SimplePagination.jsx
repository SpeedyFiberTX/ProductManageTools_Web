// 簡易分頁列：顯示筆數範圍 + 上一頁 / 下一頁
export default function SimplePagination({ currentPage, totalPages, totalCount, pageSize, onChange }) {
  return (
    <div className="flex items-center justify-between p-4 border-t border-slate-100 bg-slate-50/50">
      <div className="text-sm text-slate-500">
        顯示 {totalCount > 0 ? (currentPage - 1) * pageSize + 1 : 0} 到 {Math.min(currentPage * pageSize, totalCount)} 筆，共 {totalCount} 筆
      </div>
      <div className="flex gap-2 items-center">
        <button
          onClick={() => onChange(Math.max(1, currentPage - 1))}
          disabled={currentPage === 1}
          className="px-3 py-1.5 rounded-lg border border-slate-300 text-slate-600 bg-white hover:bg-slate-50 disabled:opacity-50 text-sm"
        >
          上一頁
        </button>
        <span className="px-2 text-sm text-slate-600 font-medium">{currentPage} / {totalPages}</span>
        <button
          onClick={() => onChange(Math.min(totalPages, currentPage + 1))}
          disabled={currentPage === totalPages}
          className="px-3 py-1.5 rounded-lg border border-slate-300 text-slate-600 bg-white hover:bg-slate-50 disabled:opacity-50 text-sm"
        >
          下一頁
        </button>
      </div>
    </div>
  );
}
