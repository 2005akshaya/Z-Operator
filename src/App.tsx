import React from 'react';
import { recoveryCodeMode } from './features/auth/authValidation';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AppProvider } from './app/AppProvider';
import { AppShell } from './app/AppShell';
import { DefaultLandingRedirect, ProtectedRoute, RoleGuard } from './app/RouteGuards';
import { SignInPage } from './features/auth/SignInPage';

const RecoveryPage = React.lazy(() =>
  import('./features/auth/AccountAccessPages').then((module) => ({ default: module.RecoveryPage })),
);
const RegisterPage = React.lazy(() =>
  import('./features/auth/AccountAccessPages').then((module) => ({ default: module.RegisterPage })),
);
const ResetPasswordPage = React.lazy(() =>
  import('./features/auth/AccountAccessPages').then((module) => ({ default: module.ResetPasswordPage })),
);
const VerifyEmailPage = React.lazy(() =>
  import('./features/auth/AccountAccessPages').then((module) => ({ default: module.VerifyEmailPage })),
);
const OnboardingPage = React.lazy(() =>
  import('./features/auth/OnboardingPage').then((module) => ({ default: module.OnboardingPage })),
);
const WorkspacesPage = React.lazy(() =>
  import('./features/auth/WorkspacesPage').then((module) => ({ default: module.WorkspacesPage })),
);
const ForbiddenPage = React.lazy(() =>
  import('./features/system/SystemStatePages').then((module) => ({ default: module.ForbiddenPage })),
);
const NotFoundPage = React.lazy(() =>
  import('./features/system/SystemStatePages').then((module) => ({ default: module.NotFoundPage })),
);
const OfflinePage = React.lazy(() =>
  import('./features/system/SystemStatePages').then((module) => ({ default: module.OfflinePage })),
);
const UnsupportedPage = React.lazy(() =>
  import('./features/system/SystemStatePages').then((module) => ({ default: module.UnsupportedPage })),
);
const DashboardPage = React.lazy(() =>
  import('./features/dashboard/DashboardPage').then((module) => ({ default: module.DashboardPage })),
);
const TasksListPage = React.lazy(() =>
  import('./features/tasks/TasksListPage').then((module) => ({ default: module.TasksListPage })),
);
const TaskComposerPage = React.lazy(() =>
  import('./features/tasks/TaskComposerPage').then((module) => ({ default: module.TaskComposerPage })),
);
const PlanPreviewPage = React.lazy(() =>
  import('./features/tasks/PlanPreviewPage').then((module) => ({ default: module.PlanPreviewPage })),
);
const SimulationResultPage = React.lazy(() =>
  import('./features/tasks/SimulationResultPage').then((module) => ({ default: module.SimulationResultPage })),
);
const LiveRunPage = React.lazy(() =>
  import('./features/runs/LiveRunPage').then((module) => ({ default: module.LiveRunPage })),
);
const FormMappingPage = React.lazy(() =>
  import('./features/runs/FormMappingPage').then((module) => ({ default: module.FormMappingPage })),
);
const ApprovalsPage = React.lazy(() =>
  import('./features/approvals/ApprovalsPage').then((module) => ({ default: module.ApprovalsPage })),
);
const DatasetsPage = React.lazy(() =>
  import('./features/datasets/DatasetsPage').then((module) => ({ default: module.DatasetsPage })),
);
const ReportsPage = React.lazy(() =>
  import('./features/reports/ReportsPage').then((module) => ({ default: module.ReportsPage })),
);
const HistoryReplayPage = React.lazy(() =>
  import('./features/history/HistoryReplayPage').then((module) => ({ default: module.HistoryReplayPage })),
);
const VerificationEvidencePage = React.lazy(() =>
  import('./features/history/VerificationEvidencePage').then((module) => ({
    default: module.VerificationEvidencePage,
  })),
);
const ExceptionsPage = React.lazy(() =>
  import('./features/exceptions/ExceptionsPage').then((module) => ({ default: module.ExceptionsPage })),
);
const GuardedRecoveryPage = React.lazy(() =>
  import('./features/exceptions/GuardedRecoveryPage').then((module) => ({ default: module.GuardedRecoveryPage })),
);
const WorkflowLibraryPage = React.lazy(() =>
  import('./features/workflows/WorkflowLibraryPage').then((module) => ({ default: module.WorkflowLibraryPage })),
);
const WorkflowBuilderPage = React.lazy(() =>
  import('./features/workflows/WorkflowBuilderPage').then((module) => ({ default: module.WorkflowBuilderPage })),
);
const TemplatesPage = React.lazy(() =>
  import('./features/workflows/TemplatesPage').then((module) => ({ default: module.TemplatesPage })),
);
const RecordingsPage = React.lazy(() =>
  import('./features/workflows/RecordingsPage').then((module) => ({ default: module.RecordingsPage })),
);
const SchedulesPage = React.lazy(() =>
  import('./features/operate/SchedulesPage').then((module) => ({ default: module.SchedulesPage })),
);
const GoalsPage = React.lazy(() =>
  import('./features/operate/GoalsPage').then((module) => ({ default: module.GoalsPage })),
);
const EmployeesPage = React.lazy(() =>
  import('./features/intelligence/EmployeesPage').then((module) => ({ default: module.EmployeesPage })),
);
const SkillsPage = React.lazy(() =>
  import('./features/intelligence/SkillsPage').then((module) => ({ default: module.SkillsPage })),
);
const DiscoveryPage = React.lazy(() =>
  import('./features/intelligence/DiscoveryPage').then((module) => ({ default: module.DiscoveryPage })),
);
const CorrectionsPage = React.lazy(() =>
  import('./features/intelligence/CorrectionsPage').then((module) => ({ default: module.CorrectionsPage })),
);
const AgentSubtasksPage = React.lazy(() =>
  import('./features/runs/AgentSubtasksPage').then((module) => ({ default: module.AgentSubtasksPage })),
);
const AnalyticsPage = React.lazy(() =>
  import('./features/analytics/AnalyticsPage').then((module) => ({ default: module.AnalyticsPage })),
);
const BaselinesPage = React.lazy(() =>
  import('./features/analytics/BaselinesPage').then((module) => ({ default: module.BaselinesPage })),
);
const NotificationsPage = React.lazy(() =>
  import('./features/notifications/NotificationsPage').then((module) => ({ default: module.NotificationsPage })),
);
const NotificationPrefsPage = React.lazy(() =>
  import('./features/notifications/NotificationPrefsPage').then((module) => ({
    default: module.NotificationPrefsPage,
  })),
);
const ModelsSettingsPage = React.lazy(() =>
  import('./features/settings/ModelsSettingsPage').then((module) => ({ default: module.ModelsSettingsPage })),
);
const VaultPage = React.lazy(() =>
  import('./features/settings/VaultPage').then((module) => ({ default: module.VaultPage })),
);
const ConnectionsPage = React.lazy(() =>
  import('./features/settings/ConnectionsPage').then((module) => ({ default: module.ConnectionsPage })),
);
const TeamSettingsPage = React.lazy(() =>
  import('./features/settings/TeamSettingsPage').then((module) => ({ default: module.TeamSettingsPage })),
);
const RolesSettingsPage = React.lazy(() =>
  import('./features/settings/RolesSettingsPage').then((module) => ({ default: module.RolesSettingsPage })),
);
const SecurityPrivacyPage = React.lazy(() =>
  import('./features/settings/SecurityPrivacyPage').then((module) => ({ default: module.SecurityPrivacyPage })),
);
const AuditLogPage = React.lazy(() =>
  import('./features/settings/AuditLogPage').then((module) => ({ default: module.AuditLogPage })),
);
const ProfileSettingsPage = React.lazy(() =>
  import('./features/settings/ProfileSettingsPage').then((module) => ({ default: module.ProfileSettingsPage })),
);
const ExtensionPreviewPage = React.lazy(() =>
  import('./features/extension/ExtensionPreviewPage').then((module) => ({ default: module.ExtensionPreviewPage })),
);

export const AppRoutes: React.FC = () => (
  <React.Suspense
    fallback={
      <div
        role="status"
        aria-live="polite"
        className="min-h-[240px] flex items-center justify-center p-6 text-[14px] font-medium text-[#526779]"
      >
        Loading view…
      </div>
    }
  >
    <Routes>
      {/* Default root redirect */}
      <Route
        path="/"
        element={
          <ProtectedRoute>
            <DefaultLandingRedirect />
          </ProtectedRoute>
        }
      />

      {/* Milestone 1 Public Auth Routes (A01, A02) */}
      <Route path="/auth/login" element={<SignInPage />} />
      <Route path="/auth/register" element={<RegisterPage />} />
      <Route path="/auth/recovery" element={recoveryCodeMode ? <Navigate to="/auth/reset" replace /> : <RecoveryPage />} />
      <Route path="/auth/reset" element={<ResetPasswordPage />} />
      <Route path="/auth/verify" element={recoveryCodeMode ? <Navigate to="/auth/login" replace /> : <VerifyEmailPage />} />

      {/* Milestone 1 System States (SYS) */}
      <Route path="/403" element={<ForbiddenPage />} />
      <Route path="/404" element={<NotFoundPage />} />
      <Route path="/offline" element={<OfflinePage />} />
      <Route path="/unsupported" element={<UnsupportedPage />} />

      {/* Milestone 1 Authenticated Setup & Workspace Switcher (A03, A04) */}
      <Route
        path="/onboarding"
        element={
          <ProtectedRoute>
            <AppShell>
              <OnboardingPage />
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/workspaces"
        element={
          <ProtectedRoute>
            <AppShell>
              <WorkspacesPage />
            </AppShell>
          </ProtectedRoute>
        }
      />

      {/* Milestone 2 Core Operator Loop (D01, T01–T04, R01–R02, AP01–AP02) */}
      <Route
        path="/dashboard"
        element={
          <ProtectedRoute>
            <AppShell>
              <RoleGuard allowedRoles={['read', 'admin', 'auditor']}>
                <DashboardPage />
              </RoleGuard>
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/tasks"
        element={
          <ProtectedRoute>
            <AppShell>
              <RoleGuard allowedRoles={['read', 'operator']}>
                <TasksListPage />
              </RoleGuard>
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/tasks/new"
        element={
          <ProtectedRoute>
            <AppShell>
              <RoleGuard allowedRoles={['operator']}>
                <TaskComposerPage />
              </RoleGuard>
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/tasks/:id/edit"
        element={
          <ProtectedRoute>
            <AppShell>
              <RoleGuard allowedRoles={['operator']}>
                <TaskComposerPage />
              </RoleGuard>
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/tasks/:id/plan"
        element={
          <ProtectedRoute>
            <AppShell>
              <RoleGuard allowedRoles={['operator', 'read']}>
                <PlanPreviewPage />
              </RoleGuard>
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/simulations/:id"
        element={
          <ProtectedRoute>
            <AppShell>
              <RoleGuard allowedRoles={['operator', 'read']}>
                <SimulationResultPage />
              </RoleGuard>
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/runs"
        element={
          <ProtectedRoute>
            <AppShell>
              <RoleGuard allowedRoles={['read', 'operator']}>
                <LiveRunPage />
              </RoleGuard>
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/runs/:id"
        element={
          <ProtectedRoute>
            <AppShell>
              <RoleGuard allowedRoles={['read', 'operator']}>
                <LiveRunPage />
              </RoleGuard>
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/runs/:id/mappings"
        element={
          <ProtectedRoute>
            <AppShell>
              <RoleGuard allowedRoles={['operator', 'read']}>
                <FormMappingPage />
              </RoleGuard>
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/approvals"
        element={
          <ProtectedRoute>
            <AppShell>
              <RoleGuard allowedRoles={['approver']}>
                <ApprovalsPage />
              </RoleGuard>
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/approvals/:id"
        element={
          <ProtectedRoute>
            <AppShell>
              <RoleGuard allowedRoles={['approver']}>
                <ApprovalsPage />
              </RoleGuard>
            </AppShell>
          </ProtectedRoute>
        }
      />

      {/* Milestone 3 Outputs, Evidence & Recovery (DA01–DA02, H01–H03, E01–E02) */}
      <Route
        path="/datasets"
        element={
          <ProtectedRoute>
            <AppShell>
              <RoleGuard allowedRoles={['read']}>
                <DatasetsPage />
              </RoleGuard>
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/datasets/:id"
        element={
          <ProtectedRoute>
            <AppShell>
              <RoleGuard allowedRoles={['read']}>
                <DatasetsPage />
              </RoleGuard>
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/reports"
        element={
          <ProtectedRoute>
            <AppShell>
              <RoleGuard allowedRoles={['read', 'operator']}>
                <ReportsPage />
              </RoleGuard>
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/reports/:id"
        element={
          <ProtectedRoute>
            <AppShell>
              <RoleGuard allowedRoles={['read', 'operator']}>
                <ReportsPage />
              </RoleGuard>
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/history"
        element={
          <ProtectedRoute>
            <AppShell>
              <RoleGuard allowedRoles={['read']}>
                <HistoryReplayPage />
              </RoleGuard>
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/history/:id"
        element={
          <ProtectedRoute>
            <AppShell>
              <RoleGuard allowedRoles={['read', 'operator']}>
                <HistoryReplayPage />
              </RoleGuard>
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/runs/:id/verification"
        element={
          <ProtectedRoute>
            <AppShell>
              <RoleGuard allowedRoles={['read', 'operator']}>
                <VerificationEvidencePage />
              </RoleGuard>
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/exceptions"
        element={
          <ProtectedRoute>
            <AppShell>
              <RoleGuard allowedRoles={['operator', 'read']}>
                <ExceptionsPage />
              </RoleGuard>
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/exceptions/:id"
        element={
          <ProtectedRoute>
            <AppShell>
              <RoleGuard allowedRoles={['operator', 'read']}>
                <ExceptionsPage />
              </RoleGuard>
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/changes"
        element={
          <ProtectedRoute>
            <AppShell>
              <RoleGuard allowedRoles={['operator', 'read']}>
                <GuardedRecoveryPage />
              </RoleGuard>
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/recoveries/:id"
        element={
          <ProtectedRoute>
            <AppShell>
              <RoleGuard allowedRoles={['operator', 'read']}>
                <GuardedRecoveryPage />
              </RoleGuard>
            </AppShell>
          </ProtectedRoute>
        }
      />

      {/* Milestone 4 Workflow Reuse & Intelligence (W01–W04, S01–S02, I01–I04, R03) */}
      <Route
        path="/workflows"
        element={
          <ProtectedRoute>
            <AppShell>
              <RoleGuard allowedRoles={['read', 'editor', 'workflow_reader']}>
                <WorkflowLibraryPage />
              </RoleGuard>
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/workflows/:id/edit"
        element={
          <ProtectedRoute>
            <AppShell>
              <RoleGuard allowedRoles={['editor']}>
                <WorkflowBuilderPage />
              </RoleGuard>
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/templates"
        element={
          <ProtectedRoute>
            <AppShell>
              <RoleGuard allowedRoles={['read', 'editor', 'workflow_reader']}>
                <TemplatesPage />
              </RoleGuard>
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/templates/:id"
        element={
          <ProtectedRoute>
            <AppShell>
              <RoleGuard allowedRoles={['read', 'editor', 'workflow_reader']}>
                <TemplatesPage />
              </RoleGuard>
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/recordings"
        element={
          <ProtectedRoute>
            <AppShell>
              <RoleGuard allowedRoles={['editor']}>
                <RecordingsPage />
              </RoleGuard>
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/recordings/:id"
        element={
          <ProtectedRoute>
            <AppShell>
              <RoleGuard allowedRoles={['editor']}>
                <RecordingsPage />
              </RoleGuard>
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/schedules"
        element={
          <ProtectedRoute>
            <AppShell>
              <RoleGuard allowedRoles={['operator', 'read']}>
                <SchedulesPage />
              </RoleGuard>
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/schedules/:id"
        element={
          <ProtectedRoute>
            <AppShell>
              <RoleGuard allowedRoles={['operator', 'read']}>
                <SchedulesPage />
              </RoleGuard>
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/goals"
        element={
          <ProtectedRoute>
            <AppShell>
              <RoleGuard allowedRoles={['operator', 'read']}>
                <GoalsPage />
              </RoleGuard>
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/goals/:id"
        element={
          <ProtectedRoute>
            <AppShell>
              <RoleGuard allowedRoles={['operator', 'read']}>
                <GoalsPage />
              </RoleGuard>
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/employees"
        element={
          <ProtectedRoute>
            <AppShell>
              <RoleGuard allowedRoles={['operator', 'read']}>
                <EmployeesPage />
              </RoleGuard>
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/employees/:id"
        element={
          <ProtectedRoute>
            <AppShell>
              <RoleGuard allowedRoles={['operator', 'read']}>
                <EmployeesPage />
              </RoleGuard>
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/skills"
        element={
          <ProtectedRoute>
            <AppShell>
              <RoleGuard allowedRoles={['editor', 'read']}>
                <SkillsPage />
              </RoleGuard>
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/skills/:id"
        element={
          <ProtectedRoute>
            <AppShell>
              <RoleGuard allowedRoles={['editor', 'read']}>
                <SkillsPage />
              </RoleGuard>
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/discovery"
        element={
          <ProtectedRoute>
            <AppShell>
              <RoleGuard allowedRoles={['operator']}>
                <DiscoveryPage />
              </RoleGuard>
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/corrections"
        element={
          <ProtectedRoute>
            <AppShell>
              <RoleGuard allowedRoles={['editor', 'operator']}>
                <CorrectionsPage />
              </RoleGuard>
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/corrections/:id"
        element={
          <ProtectedRoute>
            <AppShell>
              <RoleGuard allowedRoles={['editor', 'operator']}>
                <CorrectionsPage />
              </RoleGuard>
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/runs/:id/agents"
        element={
          <ProtectedRoute>
            <AppShell>
              <RoleGuard allowedRoles={['read']}>
                <AgentSubtasksPage />
              </RoleGuard>
            </AppShell>
          </ProtectedRoute>
        }
      />

      {/* Milestone 5 Insights, Notifications, Settings & Companion Surfaces (AN01–X05) */}
      <Route
        path="/analytics"
        element={
          <ProtectedRoute>
            <AppShell>
              <RoleGuard allowedRoles={['read', 'operator']}>
                <AnalyticsPage />
              </RoleGuard>
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/analytics/baselines"
        element={
          <ProtectedRoute>
            <AppShell>
              <RoleGuard allowedRoles={['operator', 'read']}>
                <BaselinesPage />
              </RoleGuard>
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/notifications"
        element={
          <ProtectedRoute>
            <AppShell>
              <RoleGuard allowedRoles={['user']}>
                <NotificationsPage />
              </RoleGuard>
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/settings/notifications"
        element={
          <ProtectedRoute>
            <AppShell>
              <RoleGuard allowedRoles={['user']}>
                <NotificationPrefsPage />
              </RoleGuard>
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/settings/models"
        element={
          <ProtectedRoute>
            <AppShell>
              <RoleGuard allowedRoles={['user', 'admin']}>
                <ModelsSettingsPage />
              </RoleGuard>
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/vault"
        element={
          <ProtectedRoute>
            <AppShell>
              <RoleGuard allowedRoles={['operator', 'admin']}>
                <VaultPage />
              </RoleGuard>
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/connections"
        element={
          <ProtectedRoute>
            <AppShell>
              <RoleGuard allowedRoles={['user', 'admin']}>
                <ConnectionsPage />
              </RoleGuard>
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/settings/team"
        element={
          <ProtectedRoute>
            <AppShell>
              <RoleGuard allowedRoles={['admin']}>
                <TeamSettingsPage />
              </RoleGuard>
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/settings/roles"
        element={
          <ProtectedRoute>
            <AppShell>
              <RoleGuard allowedRoles={['admin']}>
                <RolesSettingsPage />
              </RoleGuard>
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/settings/security"
        element={
          <ProtectedRoute>
            <AppShell>
              <RoleGuard allowedRoles={['admin', 'user']}>
                <SecurityPrivacyPage />
              </RoleGuard>
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/audit"
        element={
          <ProtectedRoute>
            <AppShell>
              <RoleGuard allowedRoles={['admin', 'auditor']}>
                <AuditLogPage />
              </RoleGuard>
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/settings/profile"
        element={
          <ProtectedRoute>
            <AppShell>
              <RoleGuard allowedRoles={['user']}>
                <ProfileSettingsPage />
              </RoleGuard>
            </AppShell>
          </ProtectedRoute>
        }
      />

      {/* Milestone 5 Chromium MV3 Extension UI Scaffold (X01–X05) */}
      <Route
        path="/extension-preview"
        element={
          <ProtectedRoute>
            <AppShell>
              <RoleGuard allowedRoles={['user']}>
                <ExtensionPreviewPage panel="popup" />
              </RoleGuard>
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/extension-preview/popup"
        element={
          <ProtectedRoute>
            <AppShell>
              <RoleGuard allowedRoles={['user']}>
                <ExtensionPreviewPage panel="popup" />
              </RoleGuard>
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/extension-preview/task"
        element={
          <ProtectedRoute>
            <AppShell>
              <RoleGuard allowedRoles={['operator']}>
                <ExtensionPreviewPage panel="task" />
              </RoleGuard>
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/extension-preview/run"
        element={
          <ProtectedRoute>
            <AppShell>
              <RoleGuard allowedRoles={['operator', 'read']}>
                <ExtensionPreviewPage panel="run" />
              </RoleGuard>
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/extension-preview/record"
        element={
          <ProtectedRoute>
            <AppShell>
              <RoleGuard allowedRoles={['editor', 'user']}>
                <ExtensionPreviewPage panel="record" />
              </RoleGuard>
            </AppShell>
          </ProtectedRoute>
        }
      />
      <Route
        path="/extension-preview/pair"
        element={
          <ProtectedRoute>
            <AppShell>
              <RoleGuard allowedRoles={['user']}>
                <ExtensionPreviewPage panel="pair" />
              </RoleGuard>
            </AppShell>
          </ProtectedRoute>
        }
      />

      {/* Generic 404 Catch-all */}
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  </React.Suspense>
);

export default function App() {
  return (
    <AppProvider>
      <BrowserRouter>
        <AppRoutes />
      </BrowserRouter>
    </AppProvider>
  );
}
