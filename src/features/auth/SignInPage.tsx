import { useToast } from '../../shared/ui/toastContext';
import React, { useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { AuthLayout } from './AuthLayout';
import {
  extractProblemFieldErrors,
  PASSWORD_MAX_LENGTH,
  validateEmailAddress,
  recoveryCodeMode,
  validateSignInPassword,
} from './authValidation';
import { useApp } from '../../app/appContext';
import { isApiError } from '../../shared/api/client';
import type { Problem } from '../../shared/types/contracts';
import { Button } from '../../shared/ui/Button';
import { TextField } from '../../shared/ui/FormControls';
import { Banner, InlineProblem } from '../../shared/ui/StatusIndicators';

function resolveSafeExplicitNextPath(raw: string | null): string | null {
  if (!raw) return null;
  if (raw.startsWith('/') && !raw.startsWith('//') && !raw.includes('://')) {
    return raw;
  }
  return null;
}

/**
 * Screen A01: Sign in (/auth/login) — Visual reference M01.
 */
export const SignInPage: React.FC = () => {
  const { signIn, isPreviewMode, lastAuthProblem, clearLastAuthProblem } = useApp();
  const navigate = useNavigate();
  const { pushToast } = useToast();
  const [searchParams] = useSearchParams();

  const offlineRecovery = recoveryCodeMode && !isPreviewMode;
  const [email, setEmail] = useState(isPreviewMode ? 'operator@example.test' : '');
  const [password, setPassword] = useState(isPreviewMode ? 'northstar-pilot-12' : '');
  const [fieldError, setFieldError] = useState<{ email?: string; password?: string }>({});
  const [problem, setProblem] = useState<Problem | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const inFlightRef = useRef(false);
  const submitSeqRef = useRef(0);

  const explicitNextPath = resolveSafeExplicitNextPath(searchParams.get('next'));

  const clearFieldAndStaleBanner = (field: 'email' | 'password') => {
    setFieldError((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
    if (lastAuthProblem) {
      clearLastAuthProblem();
    }
    setProblem((prev) => {
      if (!prev) return null;
      if (prev.field_errors && prev.field_errors.length > 0) {
        const remaining = prev.field_errors.filter((fe) => {
          const leaf = fe.path.split('.').pop() ?? fe.path;
          return leaf !== field;
        });
        if (remaining.length === 0) return null;
        return { ...prev, field_errors: remaining };
      }
      if (prev.status === 401 || prev.status === 422) {
        return null;
      }
      return prev;
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (inFlightRef.current) return;

    setProblem(null);
    if (lastAuthProblem) {
      clearLastAuthProblem();
    }

    const nextFieldErrors: { email?: string; password?: string } = {};
    const emailErr = validateEmailAddress(email, isPreviewMode);
    if (emailErr) {
      nextFieldErrors.email = emailErr;
    }
    const passwordErr = validateSignInPassword(password);
    if (passwordErr) {
      nextFieldErrors.password = passwordErr;
    }
    setFieldError(nextFieldErrors);
    if (Object.keys(nextFieldErrors).length > 0) return;

    const seq = ++submitSeqRef.current;
    inFlightRef.current = true;
    setSubmitting(true);
    try {
      const { defaultLandingPath } = await signIn({ email: email.trim(), password });
      if (seq !== submitSeqRef.current) return;
      const destination =
        explicitNextPath &&
        !(explicitNextPath === '/dashboard' && defaultLandingPath !== '/dashboard')
          ? explicitNextPath
          : defaultLandingPath;
      if (offlineRecovery) pushToast({ tone: 'success', title: 'Signed in', description: new Date().toLocaleString() });
      navigate(destination, { replace: true });
    } catch (err) {
      if (seq !== submitSeqRef.current) return;
      if (isApiError(err)) {
        const mapped = extractProblemFieldErrors(err.problem);
        if (mapped.email || mapped.password) {
          setFieldError((prev) => ({
            ...prev,
            ...(mapped.email ? { email: mapped.email } : {}),
            ...(mapped.password ? { password: mapped.password } : {}),
          }));
        }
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
      inFlightRef.current = false;
      if (seq === submitSeqRef.current) {
        setSubmitting(false);
      }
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
          {displayedProblem.type === 'urn:z-operator:session-replaced' ? (
            <Banner tone="info" title={displayedProblem.title} description={displayedProblem.detail} />
          ) : (
            <InlineProblem problem={displayedProblem} />
          )}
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
          onChange={(e) => {
            setEmail(e.target.value);
            clearFieldAndStaleBanner('email');
          }}
          placeholder={isPreviewMode ? 'operator@example.test' : 'name@company.com'}
          error={fieldError.email}
        />

        <TextField
          label="Password"
          type="password"
          name="password"
          autoComplete="current-password"
          required
          maxLength={PASSWORD_MAX_LENGTH}
          value={password}
          onChange={(e) => {
            setPassword(e.target.value);
            clearFieldAndStaleBanner('password');
          }}
          placeholder="Enter your password"
          error={fieldError.password}
          rightAction={
            <Link
              to={offlineRecovery ? '/auth/reset' : '/auth/recovery'}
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
        {isPreviewMode
          ? 'Local pilot · No provider credentials required to preview'
          : 'Free-only workspace policy active · Authorized HttpOnly session'}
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
