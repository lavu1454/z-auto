import type { InventoryItem, InventoryReservation } from '../../shared/types';

interface InventoryViewProps {
  items: InventoryItem[];
  reservations: InventoryReservation[];
}

export function InventoryView({ items, reservations }: InventoryViewProps) {
  return (
    <div className="space-y-6">
      <div className="border-b border-slate-200 pb-4">
        <h1 className="text-xl font-bold text-slate-900 tracking-tight">
          Parts & Stock
        </h1>
        <p className="text-xs text-slate-500 mt-1">
          Live synthetic demo inventory for your authorized branches. Illustrative stock IDs only; no OEM fitment claim.
        </p>
      </div>

      <section className="bg-white border border-slate-200 rounded-xl p-5">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3 mb-3">
          <h2 className="text-sm font-semibold text-slate-900">Branch Demo Inventory</h2>
          <span className="text-xs font-mono tabular-nums text-slate-500">
            {items.length} SKU records · Synthetic Demo
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th className="py-2 pr-3 font-medium">Branch</th>
                <th className="py-2 px-3 font-medium">Demo SKU</th>
                <th className="py-2 px-3 font-medium">Description</th>
                <th className="py-2 px-3 font-medium text-right">Available</th>
                <th className="py-2 pl-3 font-medium text-right">Reserved / Issued</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.map((item) => (
                <tr key={`${item.branchId}-${item.sku}`} className="hover:bg-slate-50">
                  <td className="py-2.5 pr-3 font-mono text-slate-700">{item.branchId}</td>
                  <td className="py-2.5 px-3 font-mono font-medium text-slate-900">{item.sku}</td>
                  <td className="py-2.5 px-3 text-slate-600">{item.description}</td>
                  <td className="py-2.5 px-3 font-mono tabular-nums text-right text-slate-900">
                    {item.availableQty}
                  </td>
                  <td className="py-2.5 pl-3 font-mono tabular-nums text-right text-slate-600">
                    {item.reservedQty}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="bg-white border border-slate-200 rounded-xl p-5">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3 mb-3">
          <h2 className="text-sm font-semibold text-slate-900">Recent Inventory Reservations</h2>
          <span className="text-xs font-mono tabular-nums text-slate-500">
            {reservations.length} transactions
          </span>
        </div>

        {reservations.length === 0 ? (
          <div className="py-6 text-center text-xs text-slate-500">
            No parts reserved or issued yet. Allocate parts from an approved & assigned Job Card.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-3 font-medium">Branch</th>
                  <th className="py-2 px-3 font-medium">SKU</th>
                  <th className="py-2 px-3 font-medium text-right">Qty</th>
                  <th className="py-2 px-3 font-medium">State</th>
                  <th className="py-2 px-3 font-medium">Job ID</th>
                  <th className="py-2 pl-3 font-medium text-right">Timestamp</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {reservations.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50">
                    <td className="py-2.5 pr-3 font-mono text-slate-700">{r.branchId}</td>
                    <td className="py-2.5 px-3 font-mono font-medium text-slate-900">{r.sku}</td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-right text-slate-900">{r.qty}</td>
                    <td className="py-2.5 px-3 font-mono text-slate-700">{r.state}</td>
                    <td className="py-2.5 px-3 font-mono text-slate-500 truncate max-w-[140px]">{r.jobId}</td>
                    <td className="py-2.5 pl-3 font-mono tabular-nums text-right text-slate-500">
                      {new Date(r.createdAt).toLocaleTimeString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
