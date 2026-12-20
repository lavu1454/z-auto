import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  BrainCircuit,
  RefreshCw,
  Search,
  AlertCircle,
  CheckCircle2,
  ShieldAlert,
} from 'lucide-react';
import { api, ApiError } from '../api';
import { RepairCaseExplorer } from './RepairCaseExplorer';
import type {
  PublicUser,
  RepairCase,
  RepairCasesIndexStatus,
} from '../../shared/types';

interface RepairKnowledgeViewProps {
  user: PublicUser;
  onStateChanged: () => void;
}

type CaseFilterMode = 'all' | 'eligible' | 'excluded';

export function RepairKnowledgeView({
  user,
  onStateChanged,
}: RepairKnowledgeViewProps) {
  const [cases, setCases] = useState<RepairCase[]>([]);
  const [status, setStatus] = useState<RepairCasesIndexStatus | null>(null);
  const [filterMode, setFilterMode] = useState<CaseFilterMode>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [indexing, setIndexing] = useState(false);

  const [selectedCase, setSelectedCase] = useState<RepairCase | null>(null);
  const [flagReason, setFlagReason] = useState('');
  const [flagBusy, setFlagBusy] = useState(false);

  const canIndex = user.role === 'ADMIN' || user.role === 'MANAGER';
  const canFlagRepeat = user.role === 'MANAGER';

  const loadCases = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getRepairCases({
        eligibleOnly: filterMode === 'eligible',
        excludedOnly: filterMode === 'excluded',
        q: searchQuery.trim() || undefined,
      });
      setCases(res.cases);
      setStatus(res.status);
      setSelectedCase((prev) =>
        prev ? res.cases.find((c) => c.id === prev.id) ?? res.cases[0] ?? null : res.cases[0] ?? null,
      );
    } catch (err) {
      setError(
        err instanceof ApiError
          ? `${err.code}: ${err.message}`
          : 'Failed to load repair knowledge cases',
      );
    } finally {
      setLoading(false);
    }
  }, [filterMode, searchQuery]);

  useEffect(() => {
    void loadCases();
  }, [loadCases]);

  async function handleIndexPending() {
    setIndexing(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.indexPendingRepairCases({ batchSize: 8, forceReindex: false });
      setStatus(res.status);
      setNotice(
        `Indexed ${res.newlyIndexed} case(s) with ${res.modelId} (${res.dimensions}d); ${res.skippedAlreadyIndexed} already valid, ${res.excludedNonEligible} non-eligible excluded.`,
      );
      await loadCases();
      onStateChanged();
    } catch (err) {
      setError(
        err instanceof ApiError
          ? `${err.code}: ${err.message}`
          : 'Embedding indexing failed',
      );
    } finally {
      setIndexing(false);
    }
  }

  async function handleFlagRepeat(e: FormEvent) {
    e.preventDefault();
    if (!selectedCase || !flagReason.trim()) return;
    setFlagBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.flagRepeatRepairCase(selectedCase.id, {
        reason: flagReason.trim(),
      });
      setSelectedCase(res.repairCase);
      setStatus(res.status);
      setFlagReason('');
      setNotice(
        `Flagged ${res.repairCase.id} as repeat complaint (UNDER_REVIEW) and excluded it from future retrieval while retaining history.`,
      );
      await loadCases();
      onStateChanged();
    } catch (err) {
      setError(
        err instanceof ApiError
          ? `${err.code}: ${err.message}`
          : 'Failed to flag repeat complaint',
      );
    } finally {
      setFlagBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <div className="flex items-center gap-2">
            <BrainCircuit className="w-5 h-5 text-[#155EEF]" aria-hidden="true" />
            <h1 className="text-xl font-bold text-slate-900 tracking-tight">
              Repair Knowledge &amp; Semantic Index
            </h1>
          </div>
          <p className="text-xs text-slate-600 mt-1">
            Collective Repair Intelligence across authorized tenant branches (Chennai &amp; Coimbatore). Includes synthetic seed cases and verified post-delivery workshop records (customer PII &amp; registrations excluded).
          </p>
        </div>

        {canIndex && (
          <button
            type="button"
            disabled={indexing}
            onClick={() => void handleIndexPending()}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-[#155EEF] hover:bg-[#1048C7] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${indexing ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>{indexing ? 'Indexing Embeddings...' : 'Index Pending Cases'}</span>
          </button>
        )}
      </div>

      {/* Index Summary Metrics */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Total Tenant Cases</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
            {status?.total ?? 0}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Eligible (QC_PASSED)</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
            {status?.eligible ?? 0}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Indexed (384d Vectors)</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-[#155EEF] mt-1">
            {status?.indexed ?? 0}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Pending Eligible</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-amber-700 mt-1">
            {status?.pendingEligible ?? 0}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Excluded (Failed / Repeat)</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-slate-600 mt-1">
            {status?.excluded ?? 0}
          </div>
        </div>
      </div>

      {error && (
        <div role="alert" className="flex items-start gap-2 p-3.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {notice && (
        <div className="flex items-start gap-2 p-3.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{notice}</span>
        </div>
      )}

      {/* Search & Filter Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start">
          {(
            [
              ['all', 'All Cases'],
              ['eligible', 'Eligible Only'],
              ['excluded', 'Excluded Only'],
            ] as Array<[CaseFilterMode, string]>
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilterMode(key)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                filterMode === key
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-80">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Filter by ID, vehicle, system, DTC, cause..."
            className="w-full pl-8 pr-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Case List Table */}
        <section className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3 mb-3">
            <h2 className="text-sm font-semibold text-slate-900">
              Historical Repair Case Corpus ({cases.length})
            </h2>
            <span className="text-[11px] font-mono text-slate-500">
              {status?.modelId ?? 'Xenova/bge-small-en-v1.5'}
            </span>
          </div>

          {loading ? (
            <div className="py-10 text-xs text-slate-500">Loading repair cases...</div>
          ) : cases.length === 0 ? (
            <div className="py-10 text-xs text-slate-500">
              No repair cases matched the current filter criteria.
            </div>
          ) : (
            <div className="overflow-x-auto max-h-[620px] overflow-y-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="sticky top-0 bg-white">
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 pr-2 font-medium">Case</th>
                    <th className="py-2 px-2 font-medium">Vehicle</th>
                    <th className="py-2 px-2 font-medium">Complaint</th>
                    <th className="py-2 pl-2 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {cases.map((rc) => {
                    const active = selectedCase?.id === rc.id;
                    return (
                      <tr
                        key={rc.id}
                        onClick={() => setSelectedCase(rc)}
                        className={`cursor-pointer transition-colors ${
                          active ? 'bg-[#EAF1FF]/70' : 'hover:bg-slate-50'
                        }`}
                      >
                        <td className="py-2.5 pr-2 font-mono font-medium text-slate-900 whitespace-nowrap">
                          <div>{rc.id}</div>
                          <div className="text-[10px] text-slate-500 font-normal">
                            {rc.source === 'WORKSHOP_JOB' ? 'WORKSHOP' : 'SYNTHETIC'} · {rc.branchId}
                          </div>
                        </td>
                        <td className="py-2.5 px-2 text-slate-700 whitespace-nowrap">
                          <div>
                            {rc.vehicle.year} {rc.vehicle.make} {rc.vehicle.model}
                          </div>
                          <div className="text-[10px] text-slate-500">
                            {rc.affectedSystem ?? rc.vehicle.engineVariant}
                          </div>
                        </td>
                        <td className="py-2.5 px-2 text-slate-600 max-w-[180px] truncate">
                          {rc.complaint}
                        </td>
                        <td className="py-2.5 pl-2 font-mono whitespace-nowrap">
                          <div
                            className={
                              rc.qualityStatus === 'QC_PASSED' && !rc.repeatComplaint
                                ? 'text-emerald-700'
                                : 'text-red-700'
                            }
                          >
                            {rc.qualityStatus}
                          </div>
                          <div className="text-[10px] text-slate-500">{rc.indexStatus}</div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Inspector + Manager Repeat Exclusion */}
        <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          {!selectedCase ? (
            <div className="py-10 text-xs text-slate-500">
              Select a repair case row to inspect full anonymized history, investigations, parts, QC outcome, and embedding metadata.
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 pb-3">
                <div>
                  <div className="text-[11px] text-slate-500">
                    {selectedCase.source === 'WORKSHOP_JOB'
                      ? 'NEWLY PUBLISHED WORKSHOP RECORD'
                      : 'SYNTHETIC SEED RECORD'}{' '}
                    · {selectedCase.source} · {selectedCase.vehicle.year} {selectedCase.vehicle.make}{' '}
                    {selectedCase.vehicle.model} ({selectedCase.vehicle.engineVariant})
                  </div>
                  <h2 className="text-base font-bold font-mono text-slate-900 mt-0.5">
                    {selectedCase.id}
                  </h2>
                </div>
                <div className="text-right font-mono text-xs">
                  <div
                    className={
                      selectedCase.eligibleForRetrieval && !selectedCase.repeatComplaint
                        ? 'text-emerald-700 font-medium'
                        : 'text-red-700 font-medium'
                    }
                  >
                    {selectedCase.eligibleForRetrieval ? 'ELIGIBLE' : 'EXCLUDED'}
                  </div>
                  <div className="text-[11px] text-slate-500">{selectedCase.indexStatus}</div>
                </div>
              </div>

              {selectedCase.repeatComplaint && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-900 space-y-1">
                  <div className="font-semibold">
                    Excluded from Recommendations — Repeat Complaint ({selectedCase.qualityStatus})
                  </div>
                  {selectedCase.followUpStatus?.repeatFlagReason && (
                    <div>Reason: {selectedCase.followUpStatus.repeatFlagReason}</div>
                  )}
                  <div className="text-[11px] text-red-800">
                    {selectedCase.followUpStatus?.flaggedAt
                      ? `Flagged ${new Date(selectedCase.followUpStatus.flaggedAt).toLocaleString()} · `
                      : ''}
                    Original record remains archived for accountability. Later successful repairs do
                    not automatically reinstate this case.
                  </div>
                </div>
              )}

              <RepairCaseExplorer key={selectedCase.id} repairCase={selectedCase} />

              {canFlagRepeat && !selectedCase.repeatComplaint && (
                <form
                  onSubmit={handleFlagRepeat}
                  className="pt-4 border-t border-slate-100 space-y-2.5"
                >
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                    <ShieldAlert className="w-4 h-4 text-amber-600" aria-hidden="true" />
                    <span>Manager Action: Flag Repeat Complaint</span>
                  </div>
                  <input
                    type="text"
                    required
                    minLength={3}
                    value={flagReason}
                    onChange={(e) => setFlagReason(e.target.value)}
                    placeholder="Reason for excluding case from retrieval..."
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                  />
                  <button
                    type="submit"
                    disabled={flagBusy || flagReason.trim().length < 3}
                    className="px-3.5 py-2 text-xs font-medium text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 disabled:opacity-50 rounded-lg whitespace-nowrap"
                  >
                    {flagBusy ? 'Excluding...' : 'Flag Repeat & Exclude Case'}
                  </button>
                </form>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
}
