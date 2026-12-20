import type { DemoAccountSummary, JobTab, UserRole } from '../shared/types';

export function findContextualDemoAccounts(
  demoAccounts: DemoAccountSummary[],
  allowedRoles: UserRole[],
  branchId?: string,
  excludeUserId?: string,
): DemoAccountSummary[] {
  const matched = demoAccounts.filter((acct) => {
    if (excludeUserId && acct.id === excludeUserId) return false;
    if (!allowedRoles.includes(acct.role)) return false;
    if (branchId && !acct.allowedBranchIds.includes(branchId)) return false;
    return true;
  });

  return matched.sort(
    (a, b) => allowedRoles.indexOf(a.role) - allowedRoles.indexOf(b.role),
  );
}

export function getRecommendedTabForAction(action: string): JobTab {
  switch (action) {
    case 'CREATE_ESTIMATE':
    case 'CUSTOMER_APPROVAL':
      return 'estimate';
    case 'ASSIGN_TECHNICIAN':
    case 'ALLOCATE_PARTS':
    case 'START_REPAIR':
    case 'COMPLETE_TASKS':
      return 'repairs';
    case 'UPLOAD_EVIDENCE':
    case 'SUBMIT_QC':
    case 'REWORK_EVIDENCE':
    case 'QC_REVIEW':
      return 'evidence';
    case 'CREATE_INVOICE':
    case 'RECORD_PAYMENT':
    case 'RELEASE_VEHICLE':
    case 'RECORD_FEEDBACK':
      return 'history';
    default:
      return 'overview';
  }
}
