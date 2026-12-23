import React, { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { AuthLayout } from './AuthLayout';
import { useApp } from '../../app/appContext';
import { isApiError } from '../../shared/api/client';
import type { Problem } from '../../shared/types/contracts';
import { Button } from '../../shared/ui/Button';
import { TextField } from '../../shared/ui/FormControls';
import { InlineProblem } from '../../shared/ui/StatusIndicators';

function resolveSafeNextPath(raw: string | null): string {
  if (!raw) return '/dashboard';
  if (raw.startsWith('/') && !raw.startsWith('//') && !raw.includes('://')) {
    return raw;
  }
  return '/dashboard';
}

/**
 * Screen A01: Sign in (/auth/login) — Visual reference M01.
 */
export const SignInPage: React.FC = () => {
  const { signIn, isPreviewMode, lastAuthProblem } = useApp();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const [email, setEmail] = useState(isPreviewMode ? 'operator@example.test' : '');
  const [password, setPassword] = useState(isPreviewMode ? 'northstar-pilot-12' : '');
  const [fieldError, setFieldError] = useState<{ email?: string; password?: string }>({});
  const [problem, setProblem] = useState<Problem | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const nextPath = resolveSafeNextPath(searchParams.get('next'));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setProblem(null);

    const nextFieldErrors: { email?: string; password?: string } = {};
    if (!email.trim() || !email.includes('@')) {
      nextFieldErrors.email = 'Enter a valid email address.';
    }
    if (!password) {
      nextFieldErrors.password = 'Enter your password.';
    }
    setFieldError(nextFieldErrors);
    if (Object.keys(nextFieldErrors).length > 0) return;

    setSubmitting(true);
    try {
      await signIn({ email: email.trim(), password });
      navigate(nextPath, { replace: true });
    } catch (err) {
      if (isApiError(err)) {
        setProblem(err.problem);
      } else {
        setProblem({
          type: 'about:blank',
          title: 'Sign-in unavailable',
          status: 503,
          detail: 'Unable to complete sign-in right now. Check connectivity and try again.',
          instance: '/api/v1/auth/login',
          code: 'RUNNER_UNAVAILABLE',
          correlation_id: 'client-signin-error',
        });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const displayedProblem = problem ?? lastAuthProblem;

  return (
    <AuthLayout>
      <div>
        <h2 className="text-[22px] leading-[30px] font-semibold text-[#14283C]">
          Sign in to Z-Operator
        </h2>
        <p className="mt-1 text-[14px] text-[#526779]">Access your authorized workspace.</p>
      </div>

      {displayedProblem && (
        <div className="mt-5">
          <InlineProblem problem={displayedProblem} />
        </div>
      )}

      <form onSubmit={(e) => void handleSubmit(e)} noValidate className="mt-6 space-y-4">
        <TextField
          label="Email address"
          type="email"
          name="email"
          autoComplete="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="operator@example.test"
          error={fieldError.email}
        />

        <TextField
          label="Password"
          type="password"
          name="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="Enter your password"
          error={fieldError.password}
          rightAction={
            <Link
              to="/auth/recovery"
              className="text-[12px] font-medium text-[#007C76] hover:text-[#00645F] hover:underline"
            >
              Forgot password?
            </Link>
          }
        />

        <Button type="submit" variant="primary" size="lg" fullWidth loading={submitting}>
          Sign in
        </Button>
      </form>

      <div className="my-6 border-t border-[#E8EFF3]" />

      <div>
        <h3 className="text-[14px] font-semibold text-[#14283C]">First-time setup</h3>
        <p className="mt-1 text-[13px] leading-[20px] text-[#526779]">
          Create a personal or organization workspace, then pair an eligible browser device.
        </p>
        <div className="mt-3.5">
          <Button
            variant="secondary"
            size="md"
            fullWidth
            onClick={() => navigate('/auth/register')}
          >
            Create workspace
          </Button>
        </div>
      </div>

      <p className="mt-5 text-[12px] text-[#526779]">
        Local pilot · No provider credentials required to preview
      </p>

      {isPreviewMode && (
        <p className="mt-2 text-[11px] text-[#6B8090]">
          Preview hint: sign in with any role email (e.g.{' '}
          <span className="font-mono">operator@example.test</span> or{' '}
          <span className="font-mono">reviewer@example.test</span>). Use password{' '}
          <span className="font-mono">wrongpass</span> to inspect generic 401 handling.
        </p>
      )}
    </AuthLayout>
  );
};
