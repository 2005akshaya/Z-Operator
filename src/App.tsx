import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AppProvider } from './app/AppProvider';
import { AppShell } from './app/AppShell';
import { ProtectedRoute, RoleGuard } from './app/RouteGuards';
import { SignInPage } from './features/auth/SignInPage';
import {
  RecoveryPage,
  RegisterPage,
  ResetPasswordPage,
  VerifyEmailPage,
} from './features/auth/AccountAccessPages';
import { OnboardingPage } from './features/auth/OnboardingPage';
import { WorkspacesPage } from './features/auth/WorkspacesPage';
import {
  ForbiddenPage,
  NotFoundPage,
  OfflinePage,
  UnsupportedPage,
} from './features/system/SystemStatePages';
import { DashboardPage } from './features/dashboard/DashboardPage';
import { TasksListPage } from './features/tasks/TasksListPage';
import { TaskComposerPage } from './features/tasks/TaskComposerPage';
import { PlanPreviewPage } from './features/tasks/PlanPreviewPage';
import { SimulationResultPage } from './features/tasks/SimulationResultPage';
import { LiveRunPage } from './features/runs/LiveRunPage';
import { FormMappingPage } from './features/runs/FormMappingPage';
import { ApprovalsPage } from './features/approvals/ApprovalsPage';
import { DatasetsPage } from './features/datasets/DatasetsPage';
import { ReportsPage } from './features/reports/ReportsPage';
import { HistoryReplayPage } from './features/history/HistoryReplayPage';
import { VerificationEvidencePage } from './features/history/VerificationEvidencePage';
import { ExceptionsPage } from './features/exceptions/ExceptionsPage';
import { GuardedRecoveryPage } from './features/exceptions/GuardedRecoveryPage';
import { WorkflowLibraryPage } from './features/workflows/WorkflowLibraryPage';
import { WorkflowBuilderPage } from './features/workflows/WorkflowBuilderPage';
import { TemplatesPage } from './features/workflows/TemplatesPage';
import { RecordingsPage } from './features/workflows/RecordingsPage';
import { SchedulesPage } from './features/operate/SchedulesPage';
import { GoalsPage } from './features/operate/GoalsPage';
import { EmployeesPage } from './features/intelligence/EmployeesPage';
import { SkillsPage } from './features/intelligence/SkillsPage';
import { DiscoveryPage } from './features/intelligence/DiscoveryPage';
import { CorrectionsPage } from './features/intelligence/CorrectionsPage';
import { AgentSubtasksPage } from './features/runs/AgentSubtasksPage';
import { AnalyticsPage } from './features/analytics/AnalyticsPage';
import { BaselinesPage } from './features/analytics/BaselinesPage';
import { NotificationsPage } from './features/notifications/NotificationsPage';
import { NotificationPrefsPage } from './features/notifications/NotificationPrefsPage';
import { ModelsSettingsPage } from './features/settings/ModelsSettingsPage';
import { VaultPage } from './features/settings/VaultPage';
import { ConnectionsPage } from './features/settings/ConnectionsPage';
import { TeamSettingsPage } from './features/settings/TeamSettingsPage';
import { RolesSettingsPage } from './features/settings/RolesSettingsPage';
import { SecurityPrivacyPage } from './features/settings/SecurityPrivacyPage';
import { AuditLogPage } from './features/settings/AuditLogPage';
import { ProfileSettingsPage } from './features/settings/ProfileSettingsPage';
import { ExtensionPreviewPage } from './features/extension/ExtensionPreviewPage';

export const AppRoutes: React.FC = () => (
  <Routes>
    {/* Default root redirect */}
    <Route path="/" element={<Navigate to="/dashboard" replace />} />

    {/* Milestone 1 Public Auth Routes (A01, A02) */}
    <Route path="/auth/login" element={<SignInPage />} />
    <Route path="/auth/register" element={<RegisterPage />} />
    <Route path="/auth/recovery" element={<RecoveryPage />} />
    <Route path="/auth/reset" element={<ResetPasswordPage />} />
    <Route path="/auth/verify" element={<VerifyEmailPage />} />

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
            <RoleGuard allowedRoles={['read']}>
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
            <RoleGuard allowedRoles={['read', 'editor']}>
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
            <RoleGuard allowedRoles={['read', 'editor']}>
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
            <RoleGuard allowedRoles={['read', 'editor']}>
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
