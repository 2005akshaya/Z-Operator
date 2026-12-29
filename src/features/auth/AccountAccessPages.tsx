import React, { useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { AuthLayout } from './AuthLayout';
import {
  countUnicodeChars,
  extractProblemFieldErrors,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  TOKEN_MAX_LENGTH,
  validateAccountPassword,
  validateEmailAddress,
  recoveryCodeMode,
  validateSecurityToken,
} from './authValidation';
import { useApp } from '../../app/appContext';
import { isApiError } from '../../shared/api/client';
import type { Problem } from '../../shared/types/contracts';
import { Button } from '../../shared/ui/Button';
import { Select, TextField } from '../../shared/ui/FormControls';
import { Banner, InlineProblem } from '../../shared/ui/StatusIndicators';

function pruneProblemFieldError(prev: Problem | null, field: string): Problem | null {
  if (!prev) return null;
  if (prev.field_errors && prev.field_errors.length > 0) {
    const remaining = prev.field_errors.filter((fe) => {
      const leaf = fe.path.split('.').pop() ?? fe.path;
      return leaf !== field;
    });
    if (remaining.length === 0) return null;
    return { ...prev, field_errors: remaining };
  }
  if (prev.status === 400 || prev.status === 422) {
    return null;
  }
  return prev;
}

/**
 * Screen A02: Account registration (/auth/register) — Frame M01.
 */
export const RegisterPage: React.FC = () => {
  const { apiClient, isPreviewMode } = useApp();
  const navigate = useNavigate();

  const [confirmation, setConfirmation] = useState('');
  const [confirmationError, setConfirmationError] = useState<string>();
  const [codes, setCodes] = useState<string[]>([]);
  const emailInput = useRef<HTMLInputElement>(null);
  const [name, setName] = useState('');
  const offlineRecovery = recoveryCodeMode && !isPreviewMode;
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [locale, setLocale] = useState('en');
  const [timezone, setTimezone] = useState('Asia/Kolkata');
  const [fieldError, setFieldError] = useState<{ name?: string; email?: string; password?: string }>({});
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);

  const inFlightRef = useRef(false);
  const submitSeqRef = useRef(0);

  const clearField = (field: 'name' | 'email' | 'password') => {
    setFieldError((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
    setProblem((prev) => pruneProblemFieldError(prev, field));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (inFlightRef.current) return;
    setProblem(null);

    const trimmedName = name.trim();
    const nextErrors: { name?: string; email?: string; password?: string } = {};
    if (!trimmedName) {
      nextErrors.name = 'Enter your full name.';
    } else if (countUnicodeChars(trimmedName) > 120) {
      nextErrors.name = 'Full name must be 120 characters or fewer.';
    }
    // Password managers can fill the visible email without firing React's change event.
    const submittedEmail = (emailInput.current?.value ?? email).trim();
    setEmail(submittedEmail);
    const emailErr = validateEmailAddress(submittedEmail, isPreviewMode);
    if (emailErr) {
      nextErrors.email = emailErr;
    }
    const passwordErr = validateAccountPassword(password);
    if (passwordErr) {
      nextErrors.password = passwordErr;
    }
    const mismatch = offlineRecovery && password !== confirmation;
    setConfirmationError(mismatch ? 'Passwords must match.' : undefined);
    setFieldError(nextErrors);
    if (mismatch) return;
    if (Object.keys(nextErrors).length > 0) return;

    const seq = ++submitSeqRef.current;
    inFlightRef.current = true;
    setSubmitting(true);
    try {
      const result = await apiClient.register({
        name: trimmedName,
        email: submittedEmail,
        password,
        locale,
        timezone,
      });
      if (seq !== submitSeqRef.current) return;
      setCodes(result.recovery_codes ?? []);
      setPassword('');
      setConfirmation('');
      setSubmitted(true);
    } catch (err) {
      if (seq !== submitSeqRef.current) return;
      if (isApiError(err)) {
        if (err.problem.status === 409 && err.problem.code === 'CONFLICT') {
          setProblem(err.problem);
          emailInput.current?.focus();
          return;
        }
        const mapped = extractProblemFieldErrors(err.problem);
        if (mapped.name || mapped.email || mapped.password) {
          setFieldError((prev) => ({
            ...prev,
            ...(mapped.name ? { name: mapped.name } : {}),
            ...(mapped.email ? { email: mapped.email } : {}),
            ...(mapped.password ? { password: mapped.password } : {}),
          }));
        }
        setProblem(err.problem);
      } else {
        setProblem({
          type: 'about:blank',
          title: 'Registration unavailable',
          status: 503,
          detail: 'Unable to submit registration right now. Check connectivity and try again.',
          instance: '/api/v1/auth/register',
          code: 'RUNNER_UNAVAILABLE',
          correlation_id: 'client-register-error',
        });
      }
    } finally {
      inFlightRef.current = false;
      if (seq === submitSeqRef.current) {
        setSubmitting(false);
      }
    }
  };

  const emailConflict = problem?.status === 409 && problem.code === 'CONFLICT';
  return (
    <AuthLayout>
      <h2 className="text-[22px] leading-[30px] font-semibold text-[#14283C]">
        Create your account
      </h2>
      <p className="mt-1 text-[14px] text-[#526779]">
        {offlineRecovery ? 'Use your email address to sign in. Save your recovery codes after signup. No email will be sent.' : 'Set up a personal or organization workspace with local-first defaults.'}
      </p>

      {problem && !emailConflict && (
        <div className="mt-5">
          <InlineProblem problem={problem} />
        </div>
      )}

      {submitted ? (
        <div className="mt-6 space-y-4">
          <Banner
            tone="success"
            title={codes.length ? 'Account created' : 'Registration request received'}
            description={codes.length ? 'Save these recovery codes offline before you continue. Each works once for 365 days. Anyone with a code can change your password.' : "Sign in with your email and password. If this is your first visit, create a workspace and select Continue workspace setup on the dashboard. If you received a verification token, you can enter it below."}
          />
          {codes.map((code) => <code key={code} className="block break-all select-all">{code}</code>)}
          <div className="flex flex-col sm:flex-row gap-2.5">
            <Button variant="primary" fullWidth onClick={() => navigate('/auth/login')}>
              Continue to sign in
            </Button>
            {!offlineRecovery && <Button variant="secondary" fullWidth onClick={() => navigate('/auth/verify')}>
              Verify email token
            </Button>}
          </div>
        </div>
      ) : (
        <form onSubmit={(e) => void handleSubmit(e)} noValidate className="mt-6 space-y-4">
          <TextField
            label="Full name"
            name="name"
            autoComplete="name"
            required
            maxLength={120}
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              clearField('name');
            }}
            placeholder="Arjun Rao"
            error={fieldError.name}
          />
          <TextField
            label={offlineRecovery ? 'Email address' : 'Work email'}
            ref={emailInput}
            readOnly={submitting}
            type="email"
            name="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              if (emailConflict) setProblem(null);
              clearField('email');
            }}
            placeholder={isPreviewMode ? 'operator@example.test' : 'name@company.com'}
            error={emailConflict ? 'This email is already registered. Sign in or enter a different email address.' : fieldError.email}
            rightAction={emailConflict && (
              <Link to="/auth/login" className="text-sm text-[#007C76] underline">Sign in instead</Link>
            )}
          />
          <TextField
            label="Password"
            type="password"
            name="password"
            autoComplete="new-password"
            required
            minLength={PASSWORD_MIN_LENGTH}
            maxLength={PASSWORD_MAX_LENGTH}
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              setConfirmationError(undefined);
              clearField('password');
            }}
            helperText={`Use ${PASSWORD_MIN_LENGTH} to ${PASSWORD_MAX_LENGTH} characters.`}
            placeholder="Create a strong password"
            error={fieldError.password}
          />
          {offlineRecovery && (
            <TextField
              label="Confirm password"
              type="password"
              name="confirm_password"
              autoComplete="new-password"
              required
              maxLength={PASSWORD_MAX_LENGTH}
              value={confirmation}
              onChange={(e) => {
                setConfirmation(e.target.value);
                setConfirmationError(undefined);
              }}
              error={confirmationError}
            />
          )}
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
  const { apiClient, isPreviewMode } = useApp();
  const [email, setEmail] = useState('');
  const [emailError, setEmailError] = useState<string | undefined>();
  const [submitting, setSubmitting] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);

  const inFlightRef = useRef(false);
  const submitSeqRef = useRef(0);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (inFlightRef.current) return;
    setProblem(null);

    const errMsg = validateEmailAddress(email, isPreviewMode);
    if (errMsg) {
      setEmailError(errMsg);
      return;
    }
    setEmailError(undefined);

    const seq = ++submitSeqRef.current;
    inFlightRef.current = true;
    setSubmitting(true);
    try {
      await apiClient.requestRecovery(email.trim());
      if (seq !== submitSeqRef.current) return;
      setAccepted(true);
    } catch (err) {
      if (seq !== submitSeqRef.current) return;
      if (isApiError(err)) {
        const mapped = extractProblemFieldErrors(err.problem);
        if (mapped.email) setEmailError(mapped.email);
        setProblem(err.problem);
      } else {
        setProblem({
          type: 'about:blank',
          title: 'Recovery unavailable',
          status: 503,
          detail: 'Unable to process password recovery right now. Check connectivity and try again.',
          instance: '/api/v1/auth/recovery',
          code: 'RUNNER_UNAVAILABLE',
          correlation_id: 'client-recovery-error',
        });
      }
    } finally {
      inFlightRef.current = false;
      if (seq === submitSeqRef.current) {
        setSubmitting(false);
      }
    }
  };

  return (
    <AuthLayout>
      <h2 className="text-[22px] leading-[30px] font-semibold text-[#14283C]">
        Reset your password
      </h2>
      <p className="mt-1 text-[14px] text-[#526779]">
        Enter your account email to request a single-use recovery token.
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
            title="Recovery request processed"
            description="If your account is active and email delivery is available, check your inbox and spam folder for a single-use reset token. It expires in one hour. If no message arrives, contact your workspace administrator."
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
            name="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              setEmailError(undefined);
              setProblem((prev) => pruneProblemFieldError(prev, 'email'));
            }}
            placeholder={isPreviewMode ? 'operator@example.test' : 'name@company.com'}
            error={emailError}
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
  const [fieldError, setFieldError] = useState<{
    token?: string;
    new_password?: string;
    confirm_password?: string;
  }>({});
  const [submitting, setSubmitting] = useState(false);
  const [completed, setCompleted] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);

  const inFlightRef = useRef(false);
  const submitSeqRef = useRef(0);

  const clearField = (field: 'token' | 'new_password' | 'confirm_password') => {
    setFieldError((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
    setProblem((prev) => pruneProblemFieldError(prev, field));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (inFlightRef.current) return;
    setProblem(null);

    const nextErrors: { token?: string; new_password?: string; confirm_password?: string } = {};
    const tokenErr = validateSecurityToken(token, {
      allowPreviewShortcuts: isPreviewMode,
      label: 'reset token',
    });
    if (tokenErr) {
      nextErrors.token = tokenErr;
    }
    const passwordErr = validateAccountPassword(newPassword);
    if (passwordErr) {
      nextErrors.new_password = passwordErr;
    }
    if (!confirmPassword) {
      nextErrors.confirm_password = 'Confirm your new password.';
    } else if (newPassword !== confirmPassword) {
      nextErrors.confirm_password = 'Passwords do not match.';
    }
    setFieldError(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;

    const seq = ++submitSeqRef.current;
    inFlightRef.current = true;
    setSubmitting(true);
    try {
      await apiClient.resetPassword({ token: token.trim(), new_password: newPassword });
      if (seq !== submitSeqRef.current) return;
      setCompleted(true);
    } catch (err) {
      if (seq !== submitSeqRef.current) return;
      if (isApiError(err)) {
        const mapped = extractProblemFieldErrors(err.problem);
        if (mapped.token || mapped.new_password) {
          setFieldError((prev) => ({
            ...prev,
            ...(mapped.token ? { token: mapped.token } : {}),
            ...(mapped.new_password ? { new_password: mapped.new_password } : {}),
          }));
        }
        setProblem(err.problem);
      } else {
        setProblem({
          type: 'about:blank',
          title: 'Password reset unavailable',
          status: 503,
          detail: 'Unable to update password right now. Check connectivity and try again.',
          instance: '/api/v1/auth/reset',
          code: 'RUNNER_UNAVAILABLE',
          correlation_id: 'client-reset-error',
        });
      }
    } finally {
      inFlightRef.current = false;
      if (seq === submitSeqRef.current) {
        setSubmitting(false);
      }
    }
  };

  return (
    <AuthLayout>
      <h2 className="text-[22px] leading-[30px] font-semibold text-[#14283C]">
        Set a new password
      </h2>
      <p className="mt-1 text-[14px] text-[#526779]">
        {recoveryCodeMode ? 'Use one of the recovery codes saved during signup. Choose a new password.' : 'Paste your single-use recovery token and choose a new password.'}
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
            description="Your single-use reset token has been consumed and active sessions were revoked. Sign in with your new password."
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
            label={recoveryCodeMode ? 'Recovery code' : 'Single-use reset token'}
            name="token"
            type={recoveryCodeMode ? "password" : "text"}
            required
            maxLength={TOKEN_MAX_LENGTH}
            value={token}
            onChange={(e) => {
              setToken(e.target.value);
              clearField('token');
            }}
            placeholder={recoveryCodeMode ? 'Paste recovery code' : 'Paste reset token'}
            helperText={isPreviewMode ? 'Preview hint: enter "expired" to test 400 TOKEN_INVALID.' : undefined}
            error={fieldError.token}
          />
          <TextField
            label="New password"
            type="password"
            name="new_password"
            autoComplete="new-password"
            required
            minLength={PASSWORD_MIN_LENGTH}
            maxLength={PASSWORD_MAX_LENGTH}
            value={newPassword}
            onChange={(e) => {
              setNewPassword(e.target.value);
              clearField('new_password');
              if (confirmPassword && e.target.value === confirmPassword) {
                clearField('confirm_password');
              }
            }}
            helperText={`Use ${PASSWORD_MIN_LENGTH} to ${PASSWORD_MAX_LENGTH} characters.`}
            error={fieldError.new_password}
          />
          <TextField
            label="Confirm new password"
            type="password"
            name="confirm_password"
            autoComplete="new-password"
            required
            minLength={PASSWORD_MIN_LENGTH}
            maxLength={PASSWORD_MAX_LENGTH}
            value={confirmPassword}
            onChange={(e) => {
              setConfirmPassword(e.target.value);
              clearField('confirm_password');
            }}
            error={fieldError.confirm_password}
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
  const [tokenError, setTokenError] = useState<string | undefined>();
  const [submitting, setSubmitting] = useState(false);
  const [verified, setVerified] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);

  const inFlightRef = useRef(false);
  const submitSeqRef = useRef(0);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (inFlightRef.current) return;
    setProblem(null);

    const errMsg = validateSecurityToken(token, {
      allowPreviewShortcuts: isPreviewMode,
      label: 'verification token',
    });
    if (errMsg) {
      setTokenError(errMsg);
      return;
    }
    setTokenError(undefined);

    const seq = ++submitSeqRef.current;
    inFlightRef.current = true;
    setSubmitting(true);
    try {
      await apiClient.verifyEmail(token.trim());
      if (seq !== submitSeqRef.current) return;
      setVerified(true);
    } catch (err) {
      if (seq !== submitSeqRef.current) return;
      if (isApiError(err)) {
        const mapped = extractProblemFieldErrors(err.problem);
        if (mapped.token) setTokenError(mapped.token);
        setProblem(err.problem);
      } else {
        setProblem({
          type: 'about:blank',
          title: 'Verification unavailable',
          status: 503,
          detail: 'Unable to verify email token right now. Check connectivity and try again.',
          instance: '/api/v1/auth/verify-email',
          code: 'RUNNER_UNAVAILABLE',
          correlation_id: 'client-verify-error',
        });
      }
    } finally {
      inFlightRef.current = false;
      if (seq === submitSeqRef.current) {
        setSubmitting(false);
      }
    }
  };

  return (
    <AuthLayout>
      <h2 className="text-[22px] leading-[30px] font-semibold text-[#14283C]">
        Verify your email
      </h2>
      <p className="mt-1 text-[14px] text-[#526779]">
        Confirm your single-use email token to mark your Z-Operator email address as verified.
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
            description="Your email address is verified. Sign in to create or enter your authorized workspace."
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
            name="token"
            required
            maxLength={TOKEN_MAX_LENGTH}
            value={token}
            onChange={(e) => {
              setToken(e.target.value);
              setTokenError(undefined);
              setProblem((prev) => pruneProblemFieldError(prev, 'token'));
            }}
            placeholder={isPreviewMode ? 'VER-2026-NORTHSTAR' : 'Paste email verification token'}
            helperText={isPreviewMode ? 'Preview hint: enter "invalid" to test 400 TOKEN_INVALID.' : undefined}
            error={tokenError}
          />
          <Button type="submit" variant="primary" size="lg" fullWidth loading={submitting}>
            Verify email
          </Button>
        </form>
      )}
    </AuthLayout>
  );
};
