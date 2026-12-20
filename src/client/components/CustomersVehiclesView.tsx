import { useEffect, useState, type FormEvent } from 'react';
import { Plus, Pencil, Check, X, CheckCircle2, History } from 'lucide-react';
import { api, ApiError } from '../api';
import { ContextualRoleSwitchBar } from './ContextualRoleSwitchBar';
import { VehicleServiceHistoryPanel } from './VehicleServiceHistoryPanel';
import type {
  Branch,
  Customer,
  DemoAccountSummary,
  FollowUpBookingPrefill,
  JobTab,
  PublicUser,
  Vehicle,
  VehicleServiceHistoryResponse,
} from '../../shared/types';

interface CustomersVehiclesViewProps {
  user: PublicUser;
  demoMode?: boolean;
  demoAccounts?: DemoAccountSummary[];
  switchingRole?: boolean;
  onSwitchDemoRole?: (username: string, targetJobTab?: JobTab) => Promise<void>;
  branches: Branch[];
  customers: Customer[];
  vehicles: Vehicle[];
  onRefresh: () => void;
  onStartFollowUpBooking?: (prefill: FollowUpBookingPrefill) => void;
  onOpenJob?: (jobId: string, initialTab?: JobTab) => void;
}

export function CustomersVehiclesView({
  user,
  demoMode = false,
  demoAccounts = [],
  switchingRole = false,
  onSwitchDemoRole,
  branches,
  customers,
  vehicles,
  onRefresh,
  onStartFollowUpBooking,
  onOpenJob,
}: CustomersVehiclesViewProps) {
  const canEdit = ['ADVISOR', 'MANAGER', 'ADMIN'].includes(user.role);
  const canCreateBooking = ['ADVISOR', 'MANAGER'].includes(user.role);
  const [search, setSearch] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Create customer form
  const [custName, setCustName] = useState('');
  const [custContact, setCustContact] = useState('');
  const [custBranch, setCustBranch] = useState(branches[0]?.id ?? user.allowedBranchIds[0] ?? 'chennai');

  // Edit customer
  const [editingCustomerId, setEditingCustomerId] = useState<string | null>(null);
  const [editCustName, setEditCustName] = useState('');
  const [editCustContact, setEditCustContact] = useState('');

  // Create vehicle form
  const [vehCustomerId, setVehCustomerId] = useState('');
  const [vehReg, setVehReg] = useState('');
  const [vehMake, setVehMake] = useState('Hyundai');
  const [vehModel, setVehModel] = useState('i20');
  const [vehYear, setVehYear] = useState('2020');
  const [vehEngine, setVehEngine] = useState('1.2L Petrol');
  const [vehFuel, setVehFuel] = useState('Petrol');

  // Edit vehicle
  const [editingVehicleId, setEditingVehicleId] = useState<string | null>(null);
  const [editVehReg, setEditVehReg] = useState('');
  const [editVehYear, setEditVehYear] = useState('');
  const [editVehEngine, setEditVehEngine] = useState('');

  // Vehicle service history drawer/panel
  const [historyLoadingId, setHistoryLoadingId] = useState<string | null>(null);
  const [selectedHistory, setSelectedHistory] = useState<VehicleServiceHistoryResponse | null>(
    null,
  );

  useEffect(() => {
    const validIds = branches.map((b) => b.id);
    if (validIds.length > 0 && !validIds.includes(custBranch)) {
      setCustBranch(validIds[0]);
    } else if (validIds.length === 0 && !user.allowedBranchIds.includes(custBranch)) {
      setCustBranch(user.allowedBranchIds[0] ?? 'chennai');
    }
  }, [branches, custBranch, user.allowedBranchIds]);

  async function handleCreateCustomer(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const res = await api.createCustomer({
        name: custName,
        contact: custContact,
        branchId: custBranch,
      });
      setCustName('');
      setCustContact('');
      setVehCustomerId(res.customer.id);
      setNotice(`Registered customer "${res.customer.name}" (${res.customer.branchId}).`);
      onRefresh();
    } catch (err) {
      setError(err instanceof ApiError ? `${err.code}: ${err.message}` : 'Failed to create customer');
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveCustomer(id: string) {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      await api.updateCustomer(id, { name: editCustName, contact: editCustContact });
      setEditingCustomerId(null);
      setNotice('Customer details updated.');
      onRefresh();
    } catch (err) {
      setError(err instanceof ApiError ? `${err.code}: ${err.message}` : 'Failed to update customer');
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateVehicle(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const owner = customers.find((c) => c.id === vehCustomerId);
    if (!owner) {
      setError('Please select a customer for this vehicle.');
      return;
    }
    setBusy(true);
    try {
      const res = await api.createVehicle({
        customerId: owner.id,
        branchId: owner.branchId,
        registration: vehReg,
        make: vehMake,
        model: vehModel,
        year: Number(vehYear),
        engineVariant: vehEngine,
        fuel: vehFuel,
      });
      setVehReg('');
      setNotice(
        `Registered vehicle ${res.vehicle.registration} (${res.vehicle.year} ${res.vehicle.make} ${res.vehicle.model}) for ${owner.name}.`,
      );
      onRefresh();
    } catch (err) {
      setError(err instanceof ApiError ? `${err.code}: ${err.message}` : 'Failed to register vehicle');
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveVehicle(id: string) {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      await api.updateVehicle(id, {
        registration: editVehReg,
        year: Number(editVehYear),
        engineVariant: editVehEngine,
      });
      setEditingVehicleId(null);
      setNotice('Vehicle details updated.');
      onRefresh();
    } catch (err) {
      setError(err instanceof ApiError ? `${err.code}: ${err.message}` : 'Failed to update vehicle');
    } finally {
      setBusy(false);
    }
  }

  async function handleViewVehicleHistory(vehicleId: string) {
    if (selectedHistory?.vehicle.id === vehicleId) {
      setSelectedHistory(null);
      return;
    }
    setError(null);
    setHistoryLoadingId(vehicleId);
    try {
      const historyRes = await api.getVehicleHistory(vehicleId);
      setSelectedHistory(historyRes);
    } catch (err) {
      setError(
        err instanceof ApiError ? `${err.code}: ${err.message}` : 'Failed to load vehicle history',
      );
    } finally {
      setHistoryLoadingId(null);
    }
  }

  const q = search.trim().toLowerCase();
  const filteredCustomers = customers.filter(
    (c) => !q || c.name.toLowerCase().includes(q) || c.contact.toLowerCase().includes(q),
  );
  const filteredVehicles = vehicles.filter((v) => {
    if (!q) return true;
    const owner = customers.find((c) => c.id === v.customerId);
    return (
      v.registration.toLowerCase().includes(q) ||
      v.make.toLowerCase().includes(q) ||
      v.model.toLowerCase().includes(q) ||
      (owner?.name.toLowerCase().includes(q) ?? false)
    );
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900 tracking-tight">
            Customers & Vehicles
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Persistent demo customer & vehicle registry with duplicate registration protection and branch isolation.
          </p>
        </div>

        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search name, contact, registration..."
          className="px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg w-full sm:w-64 focus:outline-none focus:ring-2 focus:ring-teal-600"
        />
      </div>

      {error && (
        <div role="alert" className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
          {error}
        </div>
      )}

      {notice && (
        <div className="flex items-start gap-2 p-3.5 rounded-lg bg-teal-50 border border-teal-200 text-xs text-teal-800">
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{notice}</span>
        </div>
      )}

      {!canEdit && (
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2 text-xs text-slate-600">
          <div>
            Customer &amp; vehicle registration requires <span className="font-mono">ADVISOR</span>,{' '}
            <span className="font-mono">MANAGER</span>, or <span className="font-mono">ADMIN</span>.
          </div>
          <ContextualRoleSwitchBar
            demoMode={demoMode}
            user={user}
            demoAccounts={demoAccounts}
            allowedRoles={['ADVISOR', 'MANAGER']}
            branchId={user.allowedBranchIds[0]}
            switchingRole={switchingRole}
            onSwitchDemoRole={onSwitchDemoRole}
          />
        </div>
      )}

      {canEdit && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <form onSubmit={handleCreateCustomer} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <h2 className="text-sm font-semibold text-slate-900 border-b border-slate-100 pb-2.5">
              Register Demo Customer
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Full Name</label>
                <input
                  type="text"
                  required
                  value={custName}
                  onChange={(e) => setCustName(e.target.value)}
                  placeholder="e.g. Demo Customer Priya"
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Demo Contact</label>
                <input
                  type="text"
                  value={custContact}
                  onChange={(e) => setCustContact(e.target.value)}
                  placeholder="e.g. 90000-11111"
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Branch</label>
                <select
                  value={custBranch}
                  onChange={(e) => setCustBranch(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <button
              type="submit"
              disabled={busy}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-teal-600 hover:bg-teal-700 disabled:opacity-50 rounded-lg whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Add Customer</span>
            </button>
          </form>

          <form onSubmit={handleCreateVehicle} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <h2 className="text-sm font-semibold text-slate-900 border-b border-slate-100 pb-2.5">
              Register Vehicle
            </h2>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              <div className="col-span-2 sm:col-span-1">
                <label className="block text-xs font-medium text-slate-700 mb-1">Customer</label>
                <select
                  required
                  value={vehCustomerId}
                  onChange={(e) => setVehCustomerId(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">Select customer...</option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.branchId})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Registration</label>
                <input
                  type="text"
                  required
                  value={vehReg}
                  onChange={(e) => setVehReg(e.target.value)}
                  placeholder="TN09DEMO2020"
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Make</label>
                <input
                  type="text"
                  required
                  value={vehMake}
                  onChange={(e) => setVehMake(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Model</label>
                <input
                  type="text"
                  required
                  value={vehModel}
                  onChange={(e) => setVehModel(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Year</label>
                <input
                  type="number"
                  required
                  min={1980}
                  max={2035}
                  value={vehYear}
                  onChange={(e) => setVehYear(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Engine / Fuel</label>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    required
                    value={vehEngine}
                    onChange={(e) => setVehEngine(e.target.value)}
                    placeholder="1.2L Petrol"
                    className="w-2/3 px-2 py-2 text-xs border border-slate-300 rounded-lg"
                  />
                  <input
                    type="text"
                    required
                    value={vehFuel}
                    onChange={(e) => setVehFuel(e.target.value)}
                    placeholder="Petrol"
                    className="w-1/3 px-2 py-2 text-xs border border-slate-300 rounded-lg"
                  />
                </div>
              </div>
            </div>
            <button
              type="submit"
              disabled={busy || customers.length === 0}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-teal-600 hover:bg-teal-700 disabled:opacity-50 rounded-lg whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Register Vehicle</span>
            </button>
          </form>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <section className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3 mb-3">
            <h2 className="text-sm font-semibold text-slate-900">Customers</h2>
            <span className="text-xs font-mono tabular-nums text-slate-500">
              {filteredCustomers.length} records · Synthetic Demo
            </span>
          </div>
          {filteredCustomers.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-500">
              No customers registered yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 pr-2 font-medium">Name</th>
                    <th className="py-2 px-2 font-medium">Contact</th>
                    <th className="py-2 px-2 font-medium">Branch</th>
                    {canEdit && <th className="py-2 pl-2 font-medium text-right">Edit</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredCustomers.map((c) => {
                    const editing = editingCustomerId === c.id;
                    return (
                      <tr key={c.id} className="hover:bg-slate-50">
                        <td className="py-2.5 pr-2 font-medium text-slate-900">
                          {editing ? (
                            <input
                              type="text"
                              value={editCustName}
                              onChange={(e) => setEditCustName(e.target.value)}
                              className="px-2 py-1 text-xs border border-slate-300 rounded w-full"
                            />
                          ) : (
                            c.name
                          )}
                        </td>
                        <td className="py-2.5 px-2 font-mono text-slate-600">
                          {editing ? (
                            <input
                              type="text"
                              value={editCustContact}
                              onChange={(e) => setEditCustContact(e.target.value)}
                              className="px-2 py-1 text-xs border border-slate-300 rounded w-full"
                            />
                          ) : (
                            c.contact || '—'
                          )}
                        </td>
                        <td className="py-2.5 px-2 font-mono text-slate-600">{c.branchId}</td>
                        {canEdit && (
                          <td className="py-2.5 pl-2 text-right whitespace-nowrap">
                            {editing ? (
                              <span className="inline-flex gap-1">
                                <button
                                  type="button"
                                  onClick={() => void handleSaveCustomer(c.id)}
                                  className="p-1 text-teal-700 hover:bg-teal-50 rounded"
                                  aria-label="Save customer"
                                >
                                  <Check className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingCustomerId(null)}
                                  className="p-1 text-slate-500 hover:bg-slate-100 rounded"
                                  aria-label="Cancel customer edit"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingCustomerId(c.id);
                                  setEditCustName(c.name);
                                  setEditCustContact(c.contact);
                                }}
                                className="p-1 text-slate-500 hover:text-slate-900 rounded"
                                aria-label="Edit customer"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3 mb-3">
            <h2 className="text-sm font-semibold text-slate-900">Vehicles</h2>
            <span className="text-xs font-mono tabular-nums text-slate-500">
              {filteredVehicles.length} records · Synthetic Demo
            </span>
          </div>
          {filteredVehicles.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-500">
              No vehicles registered yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 pr-2 font-medium">Registration</th>
                    <th className="py-2 px-2 font-medium">Vehicle</th>
                    <th className="py-2 px-2 font-medium">Engine / Fuel</th>
                    <th className="py-2 px-2 font-medium">Owner</th>
                    <th className="py-2 px-2 font-medium">Branch</th>
                    <th className="py-2 pl-2 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredVehicles.map((v) => {
                    const owner = customers.find((c) => c.id === v.customerId);
                    const editing = editingVehicleId === v.id;
                    const historyActive = selectedHistory?.vehicle.id === v.id;
                    return (
                      <tr key={v.id} className="hover:bg-slate-50">
                        <td className="py-2.5 pr-2 font-mono font-medium text-slate-900 whitespace-nowrap">
                          {editing ? (
                            <input
                              type="text"
                              value={editVehReg}
                              onChange={(e) => setEditVehReg(e.target.value)}
                              className="px-2 py-1 text-xs font-mono border border-slate-300 rounded w-28"
                            />
                          ) : (
                            v.registration
                          )}
                        </td>
                        <td className="py-2.5 px-2 text-slate-700 whitespace-nowrap">
                          {editing ? (
                            <input
                              type="number"
                              value={editVehYear}
                              onChange={(e) => setEditVehYear(e.target.value)}
                              className="px-2 py-1 text-xs font-mono border border-slate-300 rounded w-16 mr-1"
                            />
                          ) : (
                            `${v.year} `
                          )}
                          {v.make} {v.model}
                        </td>
                        <td className="py-2.5 px-2 text-slate-600">
                          {editing ? (
                            <input
                              type="text"
                              value={editVehEngine}
                              onChange={(e) => setEditVehEngine(e.target.value)}
                              className="px-2 py-1 text-xs border border-slate-300 rounded w-28"
                            />
                          ) : (
                            `${v.engineVariant} · ${v.fuel}`
                          )}
                        </td>
                        <td className="py-2.5 px-2 text-slate-600">{owner?.name ?? '—'}</td>
                        <td className="py-2.5 px-2 font-mono text-slate-600">{v.branchId}</td>
                        <td className="py-2.5 pl-2 text-right whitespace-nowrap">
                          <span className="inline-flex items-center gap-1.5 justify-end">
                            <button
                              type="button"
                              data-testid={`vehicle-service-history-btn-${v.id}`}
                              disabled={historyLoadingId === v.id}
                              onClick={() => void handleViewVehicleHistory(v.id)}
                              className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded border transition-colors ${
                                historyActive
                                  ? 'bg-[#EAF1FF] text-[#155EEF] border-[#155EEF]'
                                  : 'bg-white text-[#334155] border-[#DCE4EE] hover:bg-slate-50'
                              }`}
                            >
                              <History className="w-3 h-3" aria-hidden="true" />
                              <span>
                                {historyLoadingId === v.id
                                  ? 'Loading...'
                                  : historyActive
                                    ? 'Hide History'
                                    : 'Service History'}
                              </span>
                            </button>
                            {canEdit &&
                              (editing ? (
                                <span className="inline-flex gap-1">
                                  <button
                                    type="button"
                                    onClick={() => void handleSaveVehicle(v.id)}
                                    className="p-1 text-teal-700 hover:bg-teal-50 rounded"
                                    aria-label="Save vehicle"
                                  >
                                    <Check className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setEditingVehicleId(null)}
                                    className="p-1 text-slate-500 hover:bg-slate-100 rounded"
                                    aria-label="Cancel vehicle edit"
                                  >
                                    <X className="w-3.5 h-3.5" />
                                  </button>
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingVehicleId(v.id);
                                    setEditVehReg(v.registration);
                                    setEditVehYear(String(v.year));
                                    setEditVehEngine(v.engineVariant);
                                  }}
                                  className="p-1 text-slate-500 hover:text-slate-900 rounded"
                                  aria-label="Edit vehicle"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                              ))}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      {selectedHistory && (
        <div className="space-y-2">
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => setSelectedHistory(null)}
              className="text-xs font-medium text-[#334155] hover:text-[#0F172A]"
            >
              Close Vehicle Service History ✕
            </button>
          </div>
          <VehicleServiceHistoryPanel
            registration={selectedHistory.vehicle.registration}
            vehicleId={selectedHistory.vehicle.id}
            customerId={selectedHistory.customer?.id ?? selectedHistory.vehicle.customerId}
            vehicleSummary={`${selectedHistory.vehicle.year} ${selectedHistory.vehicle.make} ${selectedHistory.vehicle.model} · ${selectedHistory.customer?.name ?? 'Customer'}`}
            records={selectedHistory.jobs}
            canCreateFollowUpBooking={canCreateBooking}
            onStartFollowUpBooking={onStartFollowUpBooking}
            onOpenJob={onOpenJob}
          />
        </div>
      )}
    </div>
  );
}
