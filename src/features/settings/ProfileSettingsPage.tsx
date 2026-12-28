import React, { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { LogOut, RefreshCw, ShieldCheck } from 'lucide-react';
import { useApp } from '../../app/appContext';
import { SyntheticDataNotice } from '../../app/PreviewToolbar';
import { ApiError } from '../../shared/api/client';
import { formatTimestamp } from '../../shared/types/contracts';
import { Button } from '../../shared/ui/Button';
import { Select, TextField } from '../../shared/ui/FormControls';
import { InlineProblem, StatusChip } from '../../shared/ui/StatusIndicators';
import { Card, KeyValueList, PageHeader } from '../../shared/ui/Surfaces';
import { useToast } from '../../shared/ui/toastContext';
import { GovernanceNav } from './GovernanceNav';

export const ProfileSettingsPage: React.FC = () => {
  const { apiClient, isPreviewMode, user, sessionExpiresAt, roleSummary, refreshSession, renewSession, signOut } = useApp();
  const { pushToast } = useToast();

  const [draftName, setDraftName] = useState<string | null>(null);
  const [draftLocale, setDraftLocale] = useState<string | null>(null);
  const [draftTimezone, setDraftTimezone] = useState<string | null>(null);
  const [problem, setProblem] = useState<ApiError | null>(null);

  const name = draftName ?? user?.name ?? '';
  const locale = draftLocale ?? user?.locale ?? 'en';
  const timezone = draftTimezone ?? user?.timezone ?? 'Asia/Kolkata';

  const updateMutation = useMutation({
    mutationFn: () => apiClient.updateMe({ name, locale, timezone }),
    onSuccess: async (updated) => {
      setProblem(null);
      setDraftName(null);
      setDraftLocale(null);
      setDraftTimezone(null);
      await refreshSession();
      pushToast({
        tone: 'success',
        title: 'Profile updated',
        description: `Saved display preferences for ${updated.name}.`,
      });
    },
    onError: (err) => {
      if (err instanceof ApiError) setProblem(err);
    },
  });

  const renewMutation = useMutation({
    mutationFn: () => renewSession(),
    onSuccess: () => {
      setProblem(null);
      pushToast({
        tone: 'success',
        title: 'Session renewed',
        description: 'Cookie session and CSRF token rotated.',
      });
    },
    onError: (err) => {
      if (err instanceof ApiError) setProblem(err);
    },
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Profile & active session"
        subtitle="Manage your personal display preferences, locale, timezone, and authenticated session"
        meta={<SyntheticDataNotice />}
      />

      <GovernanceNav />

      {problem && <InlineProblem problem={problem.problem} />}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <Card className="lg:col-span-7" title="Profile details">
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              updateMutation.mutate();
            }}
          >
            <TextField
              label="Full name"
              required
              value={name}
              onChange={(e) => setDraftName(e.target.value)}
            />
            <TextField
              label={user?.email && !user.email.includes('@') ? 'Username' : 'Email address'}
              value={user?.email ?? ''}
              readOnly
              helperText={user?.email && !user.email.includes('@') ? 'Your sign-in username is permanent.' : 'Email changes require out-of-band identity verification.'}
            />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Select
                label="Interface language"
                value={locale}
                onChange={(e) => setDraftLocale(e.target.value)}
                options={[
                  { value: 'en', label: 'English (en)' },
                  { value: 'ta', label: 'Tamil (ta)' },
                  { value: 'hi', label: 'Hindi (hi)' },
                ]}
              />
              <TextField
                label="Preferred timezone"
                value={timezone}
                onChange={(e) => setDraftTimezone(e.target.value)}
              />
            </div>
            <div className="pt-2">
              <Button variant="primary" type="submit" loading={updateMutation.isPending}>
                Save profile
              </Button>
            </div>
          </form>
        </Card>

        <Card className="lg:col-span-5" title="Session security">
          <KeyValueList
            items={[
              {
                label: 'Account status',
                value:
                  user?.email && !user.email.includes('@') ? (
                    <StatusChip tone="neutral" label="Username account" />
                  ) : isPreviewMode || Boolean(user?.verified_at) ? (
                    <StatusChip tone="success" label="Verified" icon={<ShieldCheck className="h-3.5 w-3.5" />} />
                  ) : (
                    <StatusChip tone="neutral" label="Active · Email unverified" />
                  ),
              },
              { label: 'Active role summary', value: roleSummary },
              {
                label: 'Session expires',
                value: sessionExpiresAt ? formatTimestamp(sessionExpiresAt) : 'Active cookie session',
              },
              {
                label: 'Credential storage',
                value: 'HttpOnly cookie + in-memory CSRF',
              },
            ]}
          />

          <div className="mt-5 space-y-2.5">
            <Button
              variant="secondary"
              fullWidth
              leftIcon={<RefreshCw className="h-4 w-4" />}
              loading={renewMutation.isPending}
              onClick={() => renewMutation.mutate()}
            >
              Renew session
            </Button>
            <Button
              variant="danger-outline"
              fullWidth
              leftIcon={<LogOut className="h-4 w-4" />}
              onClick={() => void signOut()}
            >
              Sign out
            </Button>
          </div>
        </Card>
      </div>
    </div>
  );
};
