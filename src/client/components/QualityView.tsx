import { ArrowRight, ShieldCheck, Truck } from 'lucide-react';
import { formatPaise } from '../api';
import type { JobListItem, PublicUser } from '../../shared/types';

interface QualityViewProps {
  user: PublicUser;
  jobs: JobListItem[];
  onOpenJob: (jobId: string) => void;
}

export function QualityView({ user, jobs, onOpenJob }: QualityViewProps) {
  const qcQueue = jobs.filter((j) =>
    ['IN_REPAIR', 'QC_PENDING', 'QC_REWORK'].includes(j.stage),
  );
  const releaseQueue = jobs.filter((j) =>
    ['QC_PASSED', 'BILLED', 'PAID', 'DELIVERED', 'CLOSED'].includes(j.stage),
  );
  const pendingCount = qcQueue.filter((j) => j.stage === 'QC_PENDING').length;
  const reworkCount = qcQueue.filter((j) => j.stage === 'QC_REWORK').length;
  const readyForBillingOrRelease = releaseQueue.filter((j) =>
    ['QC_PASSED', 'BILLED', 'PAID'].includes(j.stage),
  ).length;
  const deliveredCount = releaseQueue.filter((j) =>
    ['DELIVERED', 'CLOSED'].includes(j.stage),
  ).length;

  return (
    <div className="space-y-6">
      <div className="border-b border-slate-200 pb-4">
        <div className="flex items-center gap-2 text-xs font-medium text-teal-700">
          <ShieldCheck className="w-4 h-4" aria-hidden="true" />
          <span>Digital Repair Proof · QC Verification &amp; Release Gate</span>
        </div>
        <h1 className="text-xl font-bold text-slate-900 tracking-tight mt-1">
          Quality Verification &amp; Release Gate
        </h1>
        <p className="text-xs text-slate-600 mt-1 max-w-3xl">
          Inspect jobs awaiting evidence validation, independent QC review, billing, manual settlement, or backend-verified delivery release. Signed in as{' '}
          <span className="font-mono text-slate-800">{user.role}</span> across{' '}
          <span className="font-mono text-slate-800">{user.allowedBranchIds.join(', ')}</span>.
        </p>
      </div>

      <section className="bg-white border border-slate-200 rounded-xl">
        <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
          <div className="p-4">
            <div className="text-xs text-slate-500">Awaiting QC Review</div>
            <div className="text-2xl font-bold font-mono tabular-nums text-amber-700 mt-1">
              {pendingCount}
            </div>
          </div>
          <div className="p-4">
            <div className="text-xs text-slate-500">Returned for Rework</div>
            <div className="text-2xl font-bold font-mono tabular-nums text-red-700 mt-1">
              {reworkCount}
            </div>
          </div>
          <div className="p-4">
            <div className="text-xs text-slate-500">Billing / Release Queue</div>
            <div className="text-2xl font-bold font-mono tabular-nums text-teal-700 mt-1">
              {readyForBillingOrRelease}
            </div>
          </div>
          <div className="p-4">
            <div className="text-xs text-slate-500">Delivered &amp; Published</div>
            <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
              {deliveredCount}
            </div>
          </div>
        </div>
      </section>

      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <h2 className="text-sm font-semibold text-slate-900 border-b border-slate-100 pb-2.5">
          Workshop Repair Proof &amp; QC Queue
        </h2>

        {qcQueue.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-500">
            No jobs are currently in IN_REPAIR, QC_PENDING, or QC_REWORK stages.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-3 font-medium">Job #</th>
                  <th className="py-2 px-3 font-medium">Vehicle / Customer</th>
                  <th className="py-2 px-3 font-medium">Branch</th>
                  <th className="py-2 px-3 font-medium">Stage</th>
                  <th className="py-2 px-3 font-medium text-right">Approved Total</th>
                  <th className="py-2 pl-3 font-medium text-right">Inspect</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {qcQueue.map((job) => (
                  <tr
                    key={job.id}
                    onClick={() => onOpenJob(job.id)}
                    className="hover:bg-slate-50 cursor-pointer"
                  >
                    <td className="py-2.5 pr-3 font-mono font-semibold text-slate-900 whitespace-nowrap">
                      {job.displayNumber}
                    </td>
                    <td className="py-2.5 px-3">
                      <span className="font-medium text-slate-900">
                        {job.vehicleRegistration}
                      </span>
                      <span className="text-slate-500"> · {job.customerName}</span>
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-600">{job.branchId}</td>
                    <td className="py-2.5 px-3 font-mono font-semibold text-teal-700 whitespace-nowrap">
                      {job.stage}
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-right text-slate-900">
                      {formatPaise(job.estimateTotalPaise)}
                    </td>
                    <td className="py-2.5 pl-3 text-right">
                      <ArrowRight className="w-3.5 h-3.5 inline text-teal-700" />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex items-center gap-2 border-b border-slate-100 pb-2.5">
          <Truck className="w-4 h-4 text-teal-600" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-slate-900">
            Billing, Settlement &amp; Vehicle Release Queue
          </h2>
        </div>

        {releaseQueue.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-500">
            No jobs have reached QC_PASSED, BILLED, PAID, or DELIVERED yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-3 font-medium">Job #</th>
                  <th className="py-2 px-3 font-medium">Vehicle / Customer</th>
                  <th className="py-2 px-3 font-medium">Branch</th>
                  <th className="py-2 px-3 font-medium">Stage</th>
                  <th className="py-2 px-3 font-medium text-right">Invoice Total</th>
                  <th className="py-2 pl-3 font-medium text-right">Billing &amp; Release</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {releaseQueue.map((job) => (
                  <tr
                    key={job.id}
                    onClick={() => onOpenJob(job.id)}
                    className="hover:bg-slate-50 cursor-pointer"
                  >
                    <td className="py-2.5 pr-3 font-mono font-semibold text-slate-900 whitespace-nowrap">
                      {job.displayNumber}
                    </td>
                    <td className="py-2.5 px-3">
                      <span className="font-medium text-slate-900">
                        {job.vehicleRegistration}
                      </span>
                      <span className="text-slate-500"> · {job.customerName}</span>
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-600">{job.branchId}</td>
                    <td className="py-2.5 px-3 font-mono font-semibold text-teal-700 whitespace-nowrap">
                      {job.stage}
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-right text-slate-900">
                      {formatPaise(job.estimateTotalPaise)}
                    </td>
                    <td className="py-2.5 pl-3 text-right">
                      <ArrowRight className="w-3.5 h-3.5 inline text-teal-700" />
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
