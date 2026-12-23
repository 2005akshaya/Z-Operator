import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, CheckCheck, ExternalLink, Settings } from 'lucide-react';
import { useApp } from '../../app/appContext';
import { SyntheticDataNotice } from '../../app/PreviewToolbar';
import { ApiError } from '../../shared/api/client';
import { formatTimestamp, type Notification } from '../../shared/types/contracts';
import { Button } from '../../shared/ui/Button';
import { InlineProblem, StatusChip, type SemanticTone } from '../../shared/ui/StatusIndicators';
import { Card, EmptyState, PageHeader, SkeletonBlock } from '../../shared/ui/Surfaces';
import { useToast } from '../../shared/ui/toastContext';

function notificationTone(kind: Notification['kind']): { tone: SemanticTone; label: string } {
  if (kind.includes('approval') || kind.includes('exception')) {
    return { tone: 'warning', label: 'Attention' };
  }
  if (kind.includes('failed') || kind.includes('revoked') || kind.includes('critical')) {
    return { tone: 'danger', label: 'Critical' };
  }
  if (kind.includes('report') || kind.includes('ready')) {
    return { tone: 'success', label: 'Ready' };
  }
  return { tone: 'info', label: 'Info' };
}

function resolveNotificationRoute(n: Notification): string | null {
  const kind = n.data?.resource_kind;
  const id = n.data?.resource_id;
  if (kind && id) {
    switch (kind) {
      case 'approval':
        return `/approvals/${id}`;
      case 'exception':
        return `/exceptions/${id}`;
      case 'report':
        return `/reports/${id}`;
      case 'run':
        return `/runs/${id}`;
      case 'device':
        return '/connections';
      default:
        break;
    }
  }
  if (n.exception_id) return `/exceptions/${n.exception_id}`;
  if (n.run_id) return `/runs/${n.run_id}`;
  return null;
}

export const NotificationsPage: React.FC = () => {
  const { apiClient, activeWorkspaceId } = useApp();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState<'all' | 'unread'>('all');

  const query = useQuery({
    queryKey: ['notifications', activeWorkspaceId, filter],
    enabled: Boolean(activeWorkspaceId),
    queryFn: ({ signal }) =>
      apiClient.listNotifications(
        activeWorkspaceId!,
        filter === 'unread' ? { unread: true } : undefined,
        { signal },
      ),
  });

  const markReadMutation = useMutation({
    mutationFn: (id: string) => apiClient.markNotificationRead(activeWorkspaceId!, id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['notifications', activeWorkspaceId] });
    },
    onError: (err) => {
      pushToast({
        tone: 'danger',
        title: 'Could not update notification',
        description: err instanceof ApiError ? err.problem.detail : 'Try again.',
      });
    },
  });

  const markAllMutation = useMutation({
    mutationFn: () =>
      apiClient.markAllNotificationsRead(activeWorkspaceId!, { through: new Date().toISOString() }),
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ['notifications', activeWorkspaceId] });
      pushToast({
        tone: 'success',
        title: 'Inbox updated',
        description: res.updated > 0 ? `Marked ${res.updated} notifications as read.` : 'No unread notifications remaining.',
      });
    },
    onError: (err) => {
      pushToast({
        tone: 'danger',
        title: 'Mark all read failed',
        description: err instanceof ApiError ? err.problem.detail : 'Try again.',
      });
    },
  });

  const items = query.data?.items ?? [];
  const unreadCount = items.filter((n) => !n.read_at).length;
  const errorProblem = query.error instanceof ApiError ? query.error.problem : null;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Notifications"
        subtitle="Recipient-scoped operational alerts, approvals, exceptions, and report readiness"
        meta={
          <>
            <StatusChip tone={unreadCount > 0 ? 'warning' : 'neutral'} label={`${unreadCount} unread`} />
            <SyntheticDataNotice />
          </>
        }
        actions={
          <div className="flex flex-wrap items-center gap-2.5">
            <Button
              variant="secondary"
              leftIcon={<CheckCheck className="h-4 w-4" />}
              loading={markAllMutation.isPending}
              disabled={unreadCount === 0}
              onClick={() => markAllMutation.mutate()}
            >
              Mark all read
            </Button>
            <Link to="/settings/notifications">
              <Button variant="secondary" leftIcon={<Settings className="h-4 w-4" />}>
                Preferences
              </Button>
            </Link>
          </div>
        }
      />

      <div className="flex items-center gap-2" role="tablist" aria-label="Notification filter">
        <Button
          variant={filter === 'all' ? 'primary' : 'secondary'}
          size="sm"
          role="tab"
          aria-selected={filter === 'all'}
          onClick={() => setFilter('all')}
        >
          All
        </Button>
        <Button
          variant={filter === 'unread' ? 'primary' : 'secondary'}
          size="sm"
          role="tab"
          aria-selected={filter === 'unread'}
          onClick={() => setFilter('unread')}
        >
          Unread
        </Button>
      </div>

      {errorProblem && <InlineProblem problem={errorProblem} onRetry={() => void query.refetch()} />}

      {query.isLoading ? (
        <Card>
          <SkeletonBlock className="h-14 w-full" />
          <SkeletonBlock className="mt-3 h-14 w-full" />
        </Card>
      ) : items.length === 0 ? (
        <EmptyState
          icon={<Bell className="h-5 w-5" />}
          title={filter === 'unread' ? 'No unread notifications' : 'No notifications yet'}
          description="Operational alerts for approvals, exceptions, completed reports, and paired devices appear here."
        />
      ) : (
        <Card padding="none">
          <ul className="divide-y divide-[#E8EFF3]">
            {items.map((item) => {
              const targetRoute = resolveNotificationRoute(item);
              const isUnread = !item.read_at;
              return (
                <li
                  key={item.id}
                  className={`flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-5 py-4 ${
                    isUnread ? 'bg-[#F7FBFA]' : 'bg-white'
                  }`}
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      {(() => {
                        const badge = notificationTone(item.kind);
                        return <StatusChip tone={badge.tone} label={badge.label} />;
                      })()}
                      <span className="text-[14px] font-semibold text-[#14283C]">{item.title}</span>
                      {isUnread && <StatusChip tone="primary" label="Unread" />}
                    </div>
                    <p className="text-[13px] text-[#526779]">{item.body}</p>
                    <p className="text-[12px] text-[#6E8293] tabular-nums">
                      {formatTimestamp(item.created_at)}
                      {item.read_at ? ` · Read ${formatTimestamp(item.read_at)}` : ''}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {targetRoute && (
                      <Link to={targetRoute}>
                        <Button variant="secondary" size="sm" rightIcon={<ExternalLink className="h-3.5 w-3.5" />}>
                          Open
                        </Button>
                      </Link>
                    )}
                    {isUnread && (
                      <Button
                        variant="ghost"
                        size="sm"
                        loading={markReadMutation.isPending && markReadMutation.variables === item.id}
                        onClick={() => markReadMutation.mutate(item.id)}
                      >
                        Mark read
                      </Button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </Card>
      )}
    </div>
  );
};
