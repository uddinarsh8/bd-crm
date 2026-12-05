import type { Account, Requirement } from '../types';

export type BusinessFlow = 'recruitment' | 'solutions';

const SOLUTION_WORKFLOWS = new Set([
  'tech solutions',
  'technology solutions',
  'compliance platform',
  'ai transformation',
  'ai foundry',
]);

export function techSolutionAccountNames(accounts: Account[], requirements: Requirement[]): Set<string> {
  const names = new Set<string>();
  for (const account of accounts) {
    if (account.workflows?.some(workflow => SOLUTION_WORKFLOWS.has(workflow.trim().toLowerCase()))) {
      names.add(account.name.toLowerCase());
    }
  }
  for (const requirement of requirements) if (requirement.requirementType === 'Business' || requirement.requirementType === 'Technical') names.add(requirement.account.toLowerCase());
  try {
    const saved = JSON.parse(localStorage.getItem('bdcrm-gostack-mvp-v1') || '{}') as { deals?: Array<{ account?: string }> };
    for (const deal of saved.deals || []) if (deal.account) names.add(deal.account.toLowerCase());
  } catch { /* Ignore unavailable or malformed browser demo data. */ }
  return names;
}

export function accountMatchesFlow(accountName: string, flow: BusinessFlow, solutionAccounts: Set<string>, requirements: Requirement[]): boolean {
  const key = accountName.toLowerCase();
  if (flow === 'solutions') return solutionAccounts.has(key);
  const hasStaffingRequirement = requirements.some(requirement => requirement.account.toLowerCase() === key && (requirement.requirementType || 'Staffing') === 'Staffing');
  const hasSolutionRequirement = requirements.some(requirement => requirement.account.toLowerCase() === key && (requirement.requirementType === 'Business' || requirement.requirementType === 'Technical'));
  return hasStaffingRequirement || !solutionAccounts.has(key) || hasSolutionRequirement;
}
