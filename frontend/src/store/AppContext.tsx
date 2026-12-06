import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { Account, Activity, AuditEntry, Contact, DemoUserRecord, PositionRecord, Requirement, Role, TaskItem } from '../types';
import * as seed from '../data/seed';
import { DEMO_USERS, INTERACTION_TYPES, LOCATIONS, OUTCOMES, RELATIONSHIP_STATUSES, REQ_STATUSES } from '../types';
import { apiEnabled, apiRequest, apiTokenKey } from '../utils/api';

interface Ctx {
  role: Role;
  setRole: (r: Role) => void;
  userName: string;
  notify: (message: string, tone?: 'success' | 'error' | 'info') => void;
  accounts: Account[];
  setAccounts: React.Dispatch<React.SetStateAction<Account[]>>;
  users: DemoUserRecord[];
  setUsers: React.Dispatch<React.SetStateAction<DemoUserRecord[]>>;
  contacts: Contact[];
  setContacts: React.Dispatch<React.SetStateAction<Contact[]>>;
  activities: Activity[];
  setActivities: React.Dispatch<React.SetStateAction<Activity[]>>;
  tasks: TaskItem[];
  setTasks: React.Dispatch<React.SetStateAction<TaskItem[]>>;
  requirements: Requirement[];
  setRequirements: React.Dispatch<React.SetStateAction<Requirement[]>>;
  auditEntries: AuditEntry[];
  setAuditEntries: React.Dispatch<React.SetStateAction<AuditEntry[]>>;
  addAudit: (entry: Omit<AuditEntry, 'id' | 'user' | 'timestamp'>) => void;
  resetDemo: () => void;
  canEdit: boolean;
  canAdmin: boolean;
  readOnly: boolean;
  apiMode: boolean;
  dataLoading: boolean;
  connectionLost: boolean;
  refreshFromApi: (forRole?: Role) => Promise<void>;
  lookups: Record<string, string[]>;
  recentContactIds: string[];
  setRecentContactIds: React.Dispatch<React.SetStateAction<string[]>>;
}

const AppCtx = createContext<Ctx>(null as unknown as Ctx);
export const useApp = () => useContext(AppCtx);
const NAMES: Record<Role, string> = { Administrator: 'Asha Verma', 'BD Lead': 'Rohan Mehta', User: 'Priya Nair', Leader: 'Vikram Rao', Marketing: 'Neha Kapoor' };
const STORAGE_PREFIX = 'bdcrm-demo-v2:';
const DEFAULT_LOOKUPS: Record<string, string[]> = { Location: LOCATIONS, RelationshipRating: RELATIONSHIP_STATUSES, ActivityType: INTERACTION_TYPES, ActivityOutcome: OUTCOMES, RequirementStatus: REQ_STATUSES };

function cleanLegacyDemoData() {
  if (apiEnabled || typeof window === 'undefined') return;
  const marker = `${STORAGE_PREFIX}qa-cleanup-v1`;
  try {
    if (localStorage.getItem(marker)) return;
    const read = (key: string): any[] => { try { const value = localStorage.getItem(STORAGE_PREFIX + key); const parsed = value ? JSON.parse(value) : null; return Array.isArray(parsed) ? parsed : []; } catch { return []; } };
    const write = (key: string, value: any[]) => { if (localStorage.getItem(STORAGE_PREFIX + key)) localStorage.setItem(STORAGE_PREFIX + key, JSON.stringify(value)); };
    const badAccount = (value: unknown) => /^test\s*qa\s*account$/i.test(String(value ?? '').trim());
    const badPerson = (value: unknown) => /^qa\s*test\s*person$/i.test(String(value ?? '').trim());
    const accountRows = read('accounts').filter(row => !badAccount(row.name));
    const contactRows = read('contacts').filter(row => !badPerson(row.fullName) && !badAccount(row.account)).map(row => ({ ...row, annualTarget: Number(row.annualTarget) > 0 ? Number(row.annualTarget) : 150000 }));
    const preferred = (row: any) => row.stakeholderId === 'SH-0001' || row.id === 'c1' ? 2 : row.relationshipStatus === 'Hot' ? 1 : 0;
    const seen = new Map<string, any>(); const idMap = new Map<string, string>(); const cleanContacts: any[] = [];
    for (const row of contactRows) {
      const key = `${String(row.account ?? '').trim().toLowerCase()}|${String(row.fullName ?? '').trim().toLowerCase()}`;
      const prior = seen.get(key);
      if (!prior) { seen.set(key, row); cleanContacts.push(row); idMap.set(String(row.id), String(row.id)); continue; }
      if (preferred(row) > preferred(prior)) { const index = cleanContacts.indexOf(prior); cleanContacts[index] = row; seen.set(key, row); idMap.set(String(prior.id), String(row.id)); }
      else idMap.set(String(row.id), String(prior.id));
    }
    const validIds = new Set(cleanContacts.map(row => String(row.id)));
    const activities = read('activities').filter(row => !/qa\s*test/i.test(String(row.summary ?? ''))).map(row => ({ ...row, contactIds: (row.contactIds ?? []).map((id: unknown) => idMap.get(String(id)) ?? String(id)).filter((id: string) => validIds.has(id)) })).filter(row => row.contactIds.length > 0);
    const tasks = read('tasks').map(row => ({ ...row, contactId: idMap.get(String(row.contactId)) ?? String(row.contactId) })).filter(row => validIds.has(row.contactId) && !/qa\s*test/i.test(String(row.title ?? '')));
    const requirements = read('requirements').filter(row => !badAccount(row.account) && !badPerson(row.raisedBy)).map(row => ({ ...row, raisedByContactId: idMap.get(String(row.raisedByContactId)) ?? row.raisedByContactId, positionsData: (row.positionsData ?? []).map((position: any) => /qa\s*candidate|test\s*candidate/i.test(String(position.candidateName ?? '')) ? { ...position, candidateName: '', status: 'Open', joiningDate: '' } : position) }));
    const audit = read('audit').filter(row => !/test\s*qa\s*account|qa\s*test\s*person|qa\s*candidate/i.test(JSON.stringify(row)));
    write('accounts', accountRows); write('contacts', cleanContacts); write('activities', activities); write('tasks', tasks); write('requirements', requirements); write('audit', audit);
    localStorage.setItem(marker, 'done');
  } catch { /* Keep CRM usable if browser storage is unavailable. */ }
}
cleanLegacyDemoData();

function useSavedState<T>(key: string, initialValue: T) {
  const [value, setValue] = useState<T>(() => {
    if (apiEnabled) return initialValue;
    try {
      const saved = localStorage.getItem(STORAGE_PREFIX + key);
      return saved ? JSON.parse(saved) as T : initialValue;
    } catch {
      return initialValue;
    }
  });
  useEffect(() => {
    // API-backed CRM records remain in memory; only the isolated demo mode persists to this browser.
    if (apiEnabled) return;
    try { localStorage.setItem(STORAGE_PREFIX + key, JSON.stringify(value)); } catch { /* Storage may be unavailable in private browsing. */ }
  }, [key, value]);
  return [value, setValue] as const;
}

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [role, setRole] = useState<Role>(() => (sessionStorage.getItem(apiEnabled ? 'bdcrm-api-role' : 'bdcrm-demo-role') as Role | null) || 'User');
  const [notice, setNotice] = useState<{ id: number; message: string; tone: 'success' | 'error' | 'info' } | null>(null);
  const [noticeLeaving, setNoticeLeaving] = useState(false);
  const [dataLoading, setDataLoading] = useState(() => Boolean(apiEnabled && sessionStorage.getItem(apiTokenKey)));
  const [connectionLost, setConnectionLost] = useState(false);
  const hasLoadedApiData = useRef(false);
  const notify = (message: string, tone: 'success' | 'error' | 'info' = 'success') => {
    const id = Date.now(); setNoticeLeaving(false); setNotice({ id, message, tone });
    window.setTimeout(() => {
      setNoticeLeaving(true);
      window.setTimeout(() => setNotice(current => current?.id === id ? null : current), 200);
    }, 3400);
  };
  const dismissNotice = () => {
    const id = notice?.id;
    if (!id) return;
    setNoticeLeaving(true);
    window.setTimeout(() => setNotice(current => current?.id === id ? null : current), 200);
  };
  const [accounts, setAccounts] = useSavedState<Account[]>('accounts', apiEnabled ? [] : seed.accounts);
  const [users, setUsers] = useSavedState<DemoUserRecord[]>('users', apiEnabled ? [] : DEMO_USERS.map((user, index) => ({ ...user, id: `usr-${index + 1}`, isActive: true })));
  const [contacts, setContacts] = useSavedState<Contact[]>('contacts', apiEnabled ? [] : seed.contacts);
  const [activities, setActivities] = useSavedState<Activity[]>('activities', apiEnabled ? [] : seed.activities);
  const [tasks, setTasks] = useSavedState<TaskItem[]>('tasks', apiEnabled ? [] : seed.tasks);
  const [requirements, setRequirements] = useSavedState<Requirement[]>('requirements', apiEnabled ? [] : seed.requirements);
  const [auditEntries, setAuditEntries] = useSavedState<AuditEntry[]>('audit', apiEnabled ? [] : seed.auditLog);
  const [lookups, setLookups] = useState(DEFAULT_LOOKUPS);
  const [recentContactIds, setRecentContactIds] = useSavedState<string[]>('recentContacts', []);

  const refreshFromApi = async (forRole: Role = role) => {
    if (!apiEnabled || !sessionStorage.getItem(apiTokenKey)) return;
    const firstLoad = !hasLoadedApiData.current;
    if (firstLoad) setDataLoading(true);
    try {
    // Marketing accounts only have access to the marketing workspace endpoints.
    // Login calls this before React has rendered the updated role, so accept the
    // authenticated role explicitly and avoid forbidden CRM list requests.
    if (forRole === 'Marketing') {
      setAccounts([]); setContacts([]); setActivities([]); setTasks([]); setRequirements([]);
      setUsers([]); setRecentContactIds([]); setLookups(DEFAULT_LOOKUPS);
      setConnectionLost(false);
      hasLoadedApiData.current = true;
      return;
    }
    const [apiAccounts, apiContacts, apiActivities, apiTasks, apiRequirements, apiLookups, apiRecentContacts] = await Promise.all([
      apiRequest<Array<Record<string, unknown>>>('/api/accounts'), apiRequest<Array<Record<string, unknown>>>('/api/contacts'),
      apiRequest<Array<Record<string, unknown>>>('/api/activities'), apiRequest<Array<Record<string, unknown>>>('/api/tasks'),
      apiRequest<Array<Record<string, unknown>>>('/api/requirements'), apiRequest<Record<string, string[]>>('/api/lookups'), apiRequest<Array<{ id: string }>>('/api/contacts/recent'),
    ]);
    setLookups({ ...DEFAULT_LOOKUPS, ...apiLookups });
    setRecentContactIds(apiRecentContacts.map(item => item.id));
    setAccounts(apiAccounts.map(row => ({ id: String(row.id), name: String(row.name), status: String(row.status), description: String(row.description ?? ''), comments: String(row.comments ?? ''), segment: String(row.segment ?? ''), subSegment: String(row.subSegment ?? ''), city: String(row.city ?? ''), companySize: String(row.companySize ?? ''), aum: row.aum == null ? undefined : Number(row.aum), ownerId: String(row.ownerId ?? ''), workflows: Array.isArray(row.workflows) ? row.workflows.map(String) : [], createdAt: '' })));
    setContacts(apiContacts.map(row => ({
      id: String(row.id), stakeholderId: String(row.stakeholderId), account: String(row.account ?? ''), fullName: String(row.fullName),
      designation: String(row.designation ?? ''), vertical: String(row.practice ?? ''), reportsTo: String(row.reportsTo ?? ''), orgLevel: '',
      location: String(row.location ?? ''), email: String(row.email ?? ''), phone: String(row.phone ?? ''), linkedinUrl: String(row.linkedinUrl ?? ''), source: String(row.source ?? ''), notes: String(row.notes ?? ''), accountId: String(row.accountId ?? ''),
      relationshipStatus: String(row.relationshipRating ?? 'Cold') as Contact['relationshipStatus'], bdOwner: String(row.owner ?? ''),
      routeViaVendor: Boolean(row.routeViaVendorManagement), lastContact: String(row.lastActivityAt ?? '').slice(0, 10),
      lastDiscussionTopic: String(row.lastDiscussion ?? ''), nextAction: String(row.nextAction ?? ''), nextFollowUp: String(row.nextFollowUpAt ?? '').slice(0, 10),
      highestStage: String(row.engagementStage ?? 'Mapped') as Contact['highestStage'], expectedAnnualValue: Number(row.expectedAnnualValue ?? 0),
      annualTarget: Number(row.annualTarget ?? 0), createdAt: '', updatedAt: '',
    })));
    setActivities(apiActivities.map(row => ({ id: String(row.id), date: String(row.occurredAt).slice(0, 10), time: String(row.occurredAt ?? '').slice(11,16), contactIds: Array.isArray(row.contactIds) ? row.contactIds.map(String) : [String(row.contactId)], accountId: String(row.accountId ?? ''), account: String(row.account ?? ''), type: String(row.type), outcome: String(row.outcome ?? ''), meetingLevel: String(row.meetingLevel ?? ''), attendees: String(row.attendees ?? ''), participants: Array.isArray(row.participants) ? row.participants.map((item:any)=>({name:String(item.contact||item.user||item.name||''),type:String(item.participantType||'Attendee'),userId:item.userId?String(item.userId):undefined,contactId:item.contactId?String(item.contactId):undefined})) : [], durationMinutes: row.durationMinutes == null ? undefined : Number(row.durationMinutes), status: String(row.status ?? 'Completed') as Activity['status'], assignedToId: String(row.assignedToId ?? ''), assignedTo: String(row.assignedTo ?? ''), summary: String(row.summary), nextAction: String(row.nextAction ?? ''), nextActionDue: String(row.nextActionDueAt ?? '').slice(0, 10), nextActionOwner: String(row.nextActionOwner ?? ''), loggedBy: String(row.loggedBy ?? 'CRM user') })));
    setTasks(apiTasks.map(row => ({ id: String(row.id), contactId: String(row.contactId), title: String(row.title), owner: String(row.owner), dueDate: String(row.dueAt).slice(0, 10), status: String(row.status) as TaskItem['status'] })));
    setRequirements(apiRequirements.map(row => ({
      id: String(row.id), reqCode: String(row.requirementCode), raisedBy: String(row.contact ?? ''), raisedByContactId: String(row.contactId), requirementType: String(row.requirementType ?? 'Staffing') as Requirement['requirementType'], businessNeeds: String(row.businessNeeds ?? ''), commercialExpectations: String(row.commercialExpectations ?? ''), technicalStack: Array.isArray(row.technicalStack) ? row.technicalStack.map(String) : [], technicalSpecifications: String(row.technicalSpecifications ?? ''), technicalDeliverables: String(row.technicalDeliverables ?? ''),
      sourceMeeting: String(row.sourceMeetingId), roleTitle: String(row.roleTitle), keySkills: String(row.skills ?? ''), positions: Number(row.positionsRequested),
      experienceRange: String(row.experienceRange ?? ''), workLocation: String(row.workLocation ?? ''), dateReceived: String(row.dateReceived ?? '').slice(0, 10), status: String(row.status),
      bdOwner: String(row.bdOwner ?? ''), account: String(row.account ?? ''), engagementType: String(row.engagementType) as Requirement['engagementType'], monthlyBillRate: Number(row.monthlyBillRate ?? 0),
      durationMonths: Number(row.contractMonths ?? 0), feePerHire: Number(row.feePerHire ?? 0), projectValue: Number(row.projectValue ?? 0), expectedMarginPercent: Number(row.expectedMarginPercent ?? 0),
      positionsData: ((row.positions as Array<Record<string, unknown>>) ?? []).map(position => ({ id: String(position.id), candidateName: String(position.candidateName ?? ''), status: String(position.status).replace('ProfilesShared', 'Profiles Shared') as PositionRecord['status'], joiningDate: String(position.joiningDate ?? ''), actualRateOrFee: Number(position.actualBillRateOrFee ?? 0), actualMarginPercent: Number(position.actualMarginPercent ?? 0) })), summary: String(row.summary ?? ''),
    })));
    if (forRole === 'Administrator' || forRole === 'BD Lead') {
      const owners = await apiRequest<Array<Record<string, unknown>>>('/api/contacts/owners');
      setUsers(owners.map(owner => ({ id: String(owner.id), email: String(owner.email), name: String(owner.fullName), role: (owner.role === 'BDLead' ? 'BD Lead' : String(owner.role)) as Role, isActive: Boolean(owner.isActive) })));
    }
    hasLoadedApiData.current = true;
    setConnectionLost(false);
    } catch (error) {
      setConnectionLost(true);
      throw error;
    } finally {
      // Keep first-load skeletons visible after a failed request; the connection banner
      // offers retry, and the UI must not turn unavailable data into misleading zeroes.
      if (firstLoad && hasLoadedApiData.current) setDataLoading(false);
    }
  };

  useEffect(() => {
    if (!apiEnabled || !sessionStorage.getItem(apiTokenKey)) return;
    void refreshFromApi().catch(() => undefined);
    let lastInteraction = Date.now();
    const markActive = () => { lastInteraction = Date.now(); };
    window.addEventListener('pointerdown', markActive, { passive: true });
    window.addEventListener('keydown', markActive);
    window.addEventListener('touchstart', markActive, { passive: true });
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible' && Date.now() - lastInteraction < 5 * 60_000) void refreshFromApi().catch(() => undefined);
    }, 60000);
    return () => { window.clearInterval(timer); window.removeEventListener('pointerdown', markActive); window.removeEventListener('keydown', markActive); window.removeEventListener('touchstart', markActive); };
  }, [role]);

  const addAudit = (entry: Omit<AuditEntry, 'id' | 'user' | 'timestamp'>) => setAuditEntries(previous => [{
    ...entry,
    id: `au-${Date.now()}`,
    user: apiEnabled ? sessionStorage.getItem('bdcrm-api-name') || NAMES[role] : sessionStorage.getItem('bdcrm-demo-name') || NAMES[role],
    timestamp: new Date().toISOString(),
  }, ...previous]);

  const resetDemo = () => {
    setContacts(seed.contacts);
    setAccounts(seed.accounts);
    setUsers(DEMO_USERS.map((user, index) => ({ ...user, id: `usr-${index + 1}`, isActive: true })));
    setActivities(seed.activities);
    setTasks(seed.tasks);
    setRequirements(seed.requirements);
    setAuditEntries(seed.auditLog);
  };

  const value = useMemo<Ctx>(() => ({
    role, setRole, userName: apiEnabled ? sessionStorage.getItem('bdcrm-api-name') || NAMES[role] : sessionStorage.getItem('bdcrm-demo-name') || NAMES[role], notify, accounts, setAccounts, users, setUsers,
    contacts, setContacts, activities, setActivities, tasks, setTasks,
    requirements, setRequirements, auditEntries, setAuditEntries, addAudit, resetDemo,
    canEdit: role !== 'Leader' && role !== 'Marketing', canAdmin: role === 'Administrator', readOnly: role === 'Leader' || role === 'Marketing', apiMode: apiEnabled, dataLoading, connectionLost, refreshFromApi, lookups, recentContactIds, setRecentContactIds,
  }), [role, accounts, users, contacts, activities, tasks, requirements, auditEntries, lookups, recentContactIds, dataLoading, connectionLost]);

  return <AppCtx.Provider value={value}>{children}{notice && <div className={`app-toast toast-${notice.tone} ${noticeLeaving ? 'toast-leaving' : ''}`} role={notice.tone === 'error' ? 'alert' : 'status'}><span>{notice.message}</span><button aria-label="Dismiss notification" onClick={dismissNotice}>×</button></div>}</AppCtx.Provider>;
}
