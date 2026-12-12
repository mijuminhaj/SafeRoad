import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { confirmResetPassword, resetPassword } from 'aws-amplify/auth';
import { AuthCard, AuthFeedback, CodeField, EmailField, PasswordField, SubmitButton } from '../auth/AuthForm';
import { useAuthAction } from '../auth/useAuthAction';

export default function ForgotPassword() {
  const { state } = useLocation();
  const navigate = useNavigate();
  const [email, setEmail] = useState(state?.email ?? '');
  const [codeRequested, setCodeRequested] = useState(false);
  const [notice, setNotice] = useState('');
  const { busy, error, setError, run } = useAuthAction();
  const routeState = { email: email.trim(), from: state?.from };

  function finishReset(noticeText) {
    navigate('/login', { replace: true, state: { ...routeState, notice: noticeText } });
  }

  function requestCode() {
    setNotice('');
    void run(async () => {
      try {
        const { nextStep } = await resetPassword({ username: routeState.email });
        if (nextStep.resetPasswordStep === 'DONE') {
          finishReset('You can now sign in.');
          return;
        }
      } catch (err) {
        if (err.name === 'UserNotConfirmedException') {
          navigate('/verify-email', { state: routeState });
          return;
        }
        if (err.name !== 'UserNotFoundException') throw err;
      }
      setCodeRequested(true);
      setNotice('If a reset code can be delivered, it will arrive at your registered email address.');
    });
  }

  function handleSubmit(event) {
    event.preventDefault();
    if (!codeRequested) {
      requestCode();
      return;
    }

    const form = new FormData(event.currentTarget);
    setNotice('');
    void run(async () => {
      const newPassword = form.get('password');
      if (newPassword !== form.get('confirmPassword')) {
        setError('Passwords do not match.');
        return;
      }
      await confirmResetPassword({
        username: routeState.email, confirmationCode: form.get('code').trim(), newPassword
      });
      finishReset('Password reset. Sign in with your new password.');
    });
  }

  return (
    <AuthCard
      title={codeRequested ? 'Reset Password' : 'Forgot Password?'}
      description={codeRequested ? 'Enter the email code and choose a new password.' : 'Enter your email address to reset your password.'}
      backHome
    >
      <form onSubmit={handleSubmit} key={codeRequested ? 'code' : 'email'}>
        <fieldset className="auth-fields" disabled={busy}>
          {codeRequested ? (
            <>
              <CodeField />
              <PasswordField label="New Password" placeholder="Create a new password" />
              <PasswordField name="confirmPassword" label="Confirm Password" placeholder="Confirm your password" />
            </>
          ) : (
            <EmailField value={email} onChange={(event) => setEmail(event.target.value)} />
          )}
        </fieldset>
        <AuthFeedback error={error} notice={notice} />
        <SubmitButton busy={busy}>{codeRequested ? 'Reset Password' : 'Send Reset Code'}</SubmitButton>
        {codeRequested && (
          <div className="auth-code-actions">
            <button type="button" className="auth-link" disabled={busy} onClick={requestCode}>Send a new code</button>
            <button type="button" className="auth-link" disabled={busy}
              onClick={() => { setCodeRequested(false); setNotice(''); setError(''); }}>
              Change email
            </button>
          </div>
        )}
      </form>
      <p className="auth-switch">
        Remember your password? <Link to="/login" state={routeState}>Login</Link>
      </p>
    </AuthCard>
  );
}
