import React, { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { AuthLayout } from './AuthLayout';
import { useApp } from '../../app/appContext';
import { isApiError } from '../../shared/api/client';
import type { Problem } from '../../shared/types/contracts';
import { Button } from '../../shared/ui/Button';
import { Select, TextField } from '../../shared/ui/FormControls';
import { Banner, InlineProblem } from '../../shared/ui/StatusIndicators';

/**
 * Screen A02: Account registration (/auth/register) — Frame M01.
 */
export const RegisterPage: React.FC = () => {
  const { apiClient } = useApp();
  const navigate = useNavigate();

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [locale, setLocale] = useState('en');
  const [timezone, setTimezone] = useState('Asia/Kolkata');
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setProblem(null);
    setSubmitting(true);
    try {
      await apiClient.register({
        name: name.trim(),
        email: email.trim(),
        password,
        locale,
        timezone,
      });
      setSubmitted(true);
    } catch (err) {
      if (isApiError(err)) setProblem(err.problem);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthLayout>
      <h2 className="text-[22px] leading-[30px] font-semibold text-[#14283C]">
        Create your account
      </h2>
      <p className="mt-1 text-[14px] text-[#526779]">
        Set up a personal or organization workspace with local-first defaults.
      </p>

      {problem && (
        <div className="mt-5">
          <InlineProblem problem={problem} />
        </div>
      )}

      {submitted ? (
        <div className="mt-6 space-y-4">
          <Banner
            tone="success"
            title="Registration request accepted"
            description="If eligible, verification instructions have been prepared for your email address. You can continue to workspace setup or verify your token."
          />
          <div className="flex flex-col sm:flex-row gap-2.5">
            <Button variant="primary" fullWidth onClick={() => navigate('/auth/verify')}>
              Verify email token
            </Button>
            <Button variant="secondary" fullWidth onClick={() => navigate('/auth/login')}>
              Back to sign in
            </Button>
          </div>
        </div>
      ) : (
        <form onSubmit={(e) => void handleSubmit(e)} noValidate className="mt-6 space-y-4">
          <TextField
            label="Full name"
            name="name"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Arjun Rao"
          />
          <TextField
            label="Work email"
            type="email"
            name="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="operator@example.test"
          />
          <TextField
            label="Password"
            type="password"
            name="password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            helperText="Use at least 10 characters."
            placeholder="Create a strong password"
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Select
              label="Preferred language"
              value={locale}
              onChange={(e) => setLocale(e.target.value)}
              options={[
                { value: 'en', label: 'English (en)' },
                { value: 'ta', label: 'Tamil (ta)' },
                { value: 'hi', label: 'Hindi (hi)' },
              ]}
            />
            <Select
              label="Timezone"
              value={timezone}
              onChange={(e) => setTimezone(e.target.value)}
              options={[
                { value: 'Asia/Kolkata', label: 'Asia/Kolkata (IST)' },
                { value: 'UTC', label: 'UTC' },
                { value: 'America/New_York', label: 'America/New_York' },
                { value: 'Europe/London', label: 'Europe/London' },
              ]}
            />
          </div>

          <Button type="submit" variant="primary" size="lg" fullWidth loading={submitting}>
            Create account
          </Button>
        </form>
      )}

      <p className="mt-6 text-[13px] text-[#526779] text-center">
        Already have an account?{' '}
        <Link to="/auth/login" className="font-medium text-[#007C76] hover:underline">
          Sign in
        </Link>
      </p>
    </AuthLayout>
  );
};

/**
 * Screen A02: Password recovery (/auth/recovery) — anti-enumeration generic acceptance.
 */
export const RecoveryPage: React.FC = () => {
  const { apiClient } = useApp();
  const [email, setEmail] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setProblem(null);
    setSubmitting(true);
    try {
      await apiClient.requestRecovery(email.trim());
      setAccepted(true);
    } catch (err) {
      if (isApiError(err)) setProblem(err.problem);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthLayout>
      <h2 className="text-[22px] leading-[30px] font-semibold text-[#14283C]">
        Reset your password
      </h2>
      <p className="mt-1 text-[14px] text-[#526779]">
        Enter your account email to request a single-use recovery link.
      </p>

      {problem && (
        <div className="mt-5">
          <InlineProblem problem={problem} />
        </div>
      )}

      {accepted ? (
        <div className="mt-6 space-y-4">
          <Banner
            tone="info"
            title="Recovery request received"
            description="If an account matches that address, a single-use password reset token has been sent. For local pilot deployments without mail delivery, check the local bootstrap instructions."
          />
          <div className="flex flex-col sm:flex-row gap-2.5">
            <Link
              to="/auth/reset"
              className="inline-flex min-h-[40px] flex-1 items-center justify-center rounded-lg bg-[#007C76] px-4 text-[14px] font-medium text-white hover:bg-[#00645F]"
            >
              Enter reset token
            </Link>
            <Link
              to="/auth/login"
              className="inline-flex min-h-[40px] flex-1 items-center justify-center rounded-lg border border-[#D9E3E9] bg-white px-4 text-[14px] font-medium text-[#14283C] hover:bg-[#F4F7FA]"
            >
              Back to sign in
            </Link>
          </div>
        </div>
      ) : (
        <form onSubmit={(e) => void handleSubmit(e)} noValidate className="mt-6 space-y-4">
          <TextField
            label="Email address"
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="operator@example.test"
          />
          <Button type="submit" variant="primary" size="lg" fullWidth loading={submitting}>
            Send recovery instructions
          </Button>
        </form>
      )}

      <p className="mt-6 text-[13px] text-[#526779] text-center">
        Remembered your password?{' '}
        <Link to="/auth/login" className="font-medium text-[#007C76] hover:underline">
          Return to sign in
        </Link>
      </p>
    </AuthLayout>
  );
};

/**
 * Screen A02: Password reset with single-use token (/auth/reset).
 */
export const ResetPasswordPage: React.FC = () => {
  const { apiClient, isPreviewMode } = useApp();
  const [searchParams] = useSearchParams();

  const [token, setToken] = useState(searchParams.get('token') ?? '');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [confirmError, setConfirmError] = useState<string | undefined>();
  const [submitting, setSubmitting] = useState(false);
  const [completed, setCompleted] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setProblem(null);
    setConfirmError(undefined);

    if (newPassword !== confirmPassword) {
      setConfirmError('Passwords do not match.');
      return;
    }

    setSubmitting(true);
    try {
      await apiClient.resetPassword({ token: token.trim(), new_password: newPassword });
      setCompleted(true);
    } catch (err) {
      if (isApiError(err)) setProblem(err.problem);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthLayout>
      <h2 className="text-[22px] leading-[30px] font-semibold text-[#14283C]">
        Set a new password
      </h2>
      <p className="mt-1 text-[14px] text-[#526779]">
        Paste your single-use recovery token and choose a new password.
      </p>

      {problem && (
        <div className="mt-5">
          <InlineProblem problem={problem} />
        </div>
      )}

      {completed ? (
        <div className="mt-6 space-y-4">
          <Banner
            tone="success"
            title="Password updated"
            description="Your single-use reset token has been consumed. Sign in with your new password."
          />
          <Link
            to="/auth/login"
            className="inline-flex min-h-[44px] w-full items-center justify-center rounded-lg bg-[#007C76] px-4 text-[14px] font-medium text-white hover:bg-[#00645F]"
          >
            Continue to sign in
          </Link>
        </div>
      ) : (
        <form onSubmit={(e) => void handleSubmit(e)} noValidate className="mt-6 space-y-4">
          <TextField
            label="Single-use reset token"
            required
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder="Paste reset token"
            helperText={isPreviewMode ? 'Preview hint: enter "expired" to test 400 TOKEN_INVALID.' : undefined}
          />
          <TextField
            label="New password"
            type="password"
            required
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            helperText="Minimum 10 characters."
          />
          <TextField
            label="Confirm new password"
            type="password"
            required
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            error={confirmError}
          />
          <Button type="submit" variant="primary" size="lg" fullWidth loading={submitting}>
            Update password
          </Button>
        </form>
      )}
    </AuthLayout>
  );
};

/**
 * Screen A02: Email verification (/auth/verify).
 */
export const VerifyEmailPage: React.FC = () => {
  const { apiClient, isPreviewMode } = useApp();
  const [searchParams] = useSearchParams();

  const [token, setToken] = useState(searchParams.get('token') ?? '');
  const [submitting, setSubmitting] = useState(false);
  const [verified, setVerified] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setProblem(null);
    setSubmitting(true);
    try {
      await apiClient.verifyEmail(token.trim());
      setVerified(true);
    } catch (err) {
      if (isApiError(err)) setProblem(err.problem);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthLayout>
      <h2 className="text-[22px] leading-[30px] font-semibold text-[#14283C]">
        Verify your email
      </h2>
      <p className="mt-1 text-[14px] text-[#526779]">
        Confirm your email token to activate your Z-Operator account.
      </p>

      {problem && (
        <div className="mt-5">
          <InlineProblem problem={problem} />
        </div>
      )}

      {verified ? (
        <div className="mt-6 space-y-4">
          <Banner
            tone="success"
            title="Email verified"
            description="Your account is verified. Sign in to create or enter your authorized workspace."
          />
          <Link
            to="/auth/login"
            className="inline-flex min-h-[44px] w-full items-center justify-center rounded-lg bg-[#007C76] px-4 text-[14px] font-medium text-white hover:bg-[#00645F]"
          >
            Sign in
          </Link>
        </div>
      ) : (
        <form onSubmit={(e) => void handleSubmit(e)} noValidate className="mt-6 space-y-4">
          <TextField
            label="Verification token"
            required
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder="VER-2026-NORTHSTAR"
            helperText={isPreviewMode ? 'Preview hint: enter "invalid" to test 400 TOKEN_INVALID.' : undefined}
          />
          <Button type="submit" variant="primary" size="lg" fullWidth loading={submitting}>
            Verify email
          </Button>
        </form>
      )}
    </AuthLayout>
  );
};
