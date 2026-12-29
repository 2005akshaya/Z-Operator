/**
 * RBAC Role & Capability Matrix matching Document 04 §5 and Document 05 §1.2.
 * Note: UI permission checks exist for usability only; backend authorization is authoritative.
 * Specifically: Owner/Admin (AD) does NOT imply execution (OP) or approval (AP) privileges.
 */

export type ActorRoleKey =
  | 'public'
  | 'user'
  | 'read'
  | 'workflow_reader'
  | 'operator'
  | 'editor'
  | 'approver'
  | 'admin'
  | 'auditor';

export type PreviewPersonaId =
  | 'owner_operator'
  | 'operator'
  | 'approver'
  | 'editor'
  | 'admin_only'
  | 'auditor';

export type CapabilityCode =
  | 'workspace.manage'
  | 'members.manage'
  | 'policy.manage'
  | 'provider.manage'
  | 'vault.manage'
  | 'retention.manage'
  | 'audit.read'
  | 'task.read'
  | 'task.write'
  | 'plan.confirm'
  | 'run.start'
  | 'run.read'
  | 'run.control'
  | 'data.read'
  | 'report.create'
  | 'workflow.read'
  | 'workflow.write'
  | 'workflow.publish'
  | 'template.manage'
  | 'recording.manage'
  | 'skill.manage'
  | 'schedule.manage'
  | 'employee.manage'
  | 'goal.manage'
  | 'discovery.manage'
  | 'simulation.create'
  | 'recovery.request'
  | 'correction.create'
  | 'correction.read'
  | 'exception.resolve'
  | 'roi.read'
  | 'roi.write'
  | 'device.manage'
  | 'approval.read'
  | 'approval.decide';

export interface PersonaProfile {
  id: PreviewPersonaId;
  label: string;
  roleSummary: string;
  email: string;
  name: string;
  initials: string;
  roles: Exclude<ActorRoleKey, 'public'>[];
  capabilities: CapabilityCode[];
}

export const ROLE_CAPABILITIES: Record<Exclude<ActorRoleKey, 'public' | 'user' | 'read' | 'workflow_reader'>, CapabilityCode[]> = {
  admin: [
    'workspace.manage',
    'members.manage',
    'policy.manage',
    'provider.manage',
    'vault.manage',
    'retention.manage',
    'audit.read',
    'device.manage',
  ],
  operator: [
    'task.read',
    'task.write',
    'plan.confirm',
    'run.start',
    'run.read',
    'run.control',
    'data.read',
    'report.create',
    'workflow.read',
    'schedule.manage',
    'employee.manage',
    'goal.manage',
    'discovery.manage',
    'simulation.create',
    'recovery.request',
    'correction.create',
    'exception.resolve',
    'roi.read',
    'roi.write',
    'device.manage',
  ],
  editor: [
    'workflow.read',
    'workflow.write',
    'workflow.publish',
    'template.manage',
    'recording.manage',
    'skill.manage',
    'correction.read',
  ],
  approver: ['approval.read', 'approval.decide'],
  auditor: ['task.read', 'run.read', 'workflow.read', 'data.read', 'roi.read', 'audit.read'],
};

function mergeCapabilities(roleKeys: Array<keyof typeof ROLE_CAPABILITIES>): CapabilityCode[] {
  const set = new Set<CapabilityCode>();
  for (const key of roleKeys) {
    for (const cap of ROLE_CAPABILITIES[key]) {
      set.add(cap);
    }
  }
  return Array.from(set);
}

export const PREVIEW_PERSONAS: Record<PreviewPersonaId, PersonaProfile> = {
  owner_operator: {
    id: 'owner_operator',
    label: 'Owner / Operator',
    roleSummary: 'Owner · Operator · Editor',
    email: 'operator@example.test',
    name: 'Arjun Rao',
    initials: 'AR',
    roles: ['user', 'read', 'admin', 'operator', 'editor'],
    capabilities: mergeCapabilities(['admin', 'operator', 'editor']),
  },
  operator: {
    id: 'operator',
    label: 'Operator only',
    roleSummary: 'Operator',
    email: 'ops.lead@example.test',
    name: 'Meera Nair',
    initials: 'MN',
    roles: ['user', 'read', 'operator'],
    capabilities: mergeCapabilities(['operator']),
  },
  approver: {
    id: 'approver',
    label: 'Approver',
    roleSummary: 'Approver',
    email: 'reviewer@example.test',
    name: 'Priya Menon',
    initials: 'PM',
    roles: ['user', 'approver'],
    capabilities: mergeCapabilities(['approver']),
  },
  editor: {
    id: 'editor',
    label: 'Workflow editor',
    roleSummary: 'Editor',
    email: 'builder@example.test',
    name: 'Karthik Subramanian',
    initials: 'KS',
    roles: ['user', 'read', 'editor'],
    capabilities: mergeCapabilities(['editor']),
  },
  admin_only: {
    id: 'admin_only',
    label: 'Admin only (no execute/approve)',
    roleSummary: 'Administrator',
    email: 'admin@example.test',
    name: 'Divya Sharma',
    initials: 'DS',
    roles: ['user', 'admin'],
    capabilities: mergeCapabilities(['admin']),
  },
  auditor: {
    id: 'auditor',
    label: 'Viewer / Auditor',
    roleSummary: 'Viewer · Auditor',
    email: 'audit@example.test',
    name: 'Rohan Kulkarni',
    initials: 'RK',
    roles: ['user', 'read', 'auditor'],
    capabilities: mergeCapabilities(['auditor']),
  },
};

export function hasRoleAccess(userRoles: ActorRoleKey[], required: ActorRoleKey[]): boolean {
  if (required.includes('public')) return true;
  if (required.length === 0) return true;
  return required.some((role) => userRoles.includes(role));
}

export function hasCapability(capabilities: CapabilityCode[], required: CapabilityCode): boolean {
  return capabilities.includes(required);
}

/**
 * Determines the safest authorized landing route for an authenticated user based on
 * active workspace availability and effective RBAC roles, preventing /403 redirect loops.
 */
export function resolveDefaultLandingPath(
  userRoles: ActorRoleKey[],
  activeWorkspaceId: string | null,
  isPreviewMode = false,
): string {
  if (!isPreviewMode && !activeWorkspaceId) {
    return '/workspaces';
  }
  if (hasRoleAccess(userRoles, ['read', 'admin', 'auditor'])) {
    return '/dashboard';
  }
  if (hasRoleAccess(userRoles, ['approver'])) {
    return '/approvals';
  }
  if (hasRoleAccess(userRoles, ['editor', 'workflow_reader'])) {
    return '/workflows';
  }
  return '/workspaces';
}
