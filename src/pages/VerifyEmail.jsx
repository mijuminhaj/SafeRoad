import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { confirmSignUp, resendSignUpCode } from 'aws-amplify/auth';
import { AuthCard, AuthFeedback, CodeField, EmailField, SubmitButton } from '../auth/AuthForm';
import { useAuthAction } from '../auth/useAuthAction';

export default function VerifyEmail() {
  const navigate = useNavigate();
  const { state } = useLocation();
  const [email, setEmail] = useState(state?.email ?? '');
  const [notice, setNotice] = useState('');
  const { busy, error, run } = useAuthAction();

  function handleVerify(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setNotice('');
    void run(async () => {
      const { isSignUpComplete } = await confirmSignUp({
        username: email.trim(), confirmationCode: form.get('code').trim()
      });
      if (isSignUpComplete) {
        navigate('/login', {
          replace: true,
          state: { email: email.trim(), from: state?.from, notice: 'Email verified. You can now sign in.' }
        });
      }
    });
  }

  function handleResend(event) {
    if (!event.currentTarget.form.elements.namedItem('email').reportValidity()) return;
    setNotice('');
    void run(async () => {
      await resendSignUpCode({ username: email.trim() });
      setNotice('Check your email for a new verification code.');
    });
  }

  return (
    <AuthCard title="Verify Your Email" description="Enter the verification code sent to your email." backHome>
      <form onSubmit={handleVerify}>
        <fieldset className="auth-fields" disabled={busy}>
          <EmailField value={email} onChange={(event) => { setEmail(event.target.value); setNotice(''); }} />
          <CodeField />
        </fieldset>
        <AuthFeedback error={error} notice={notice} />
        <SubmitButton busy={busy}>Verify Email</SubmitButton>
        <button type="button" className="back-home auth-link" disabled={busy} onClick={handleResend}>
          Resend verification code
        </button>
      </form>
      <p className="auth-switch"><Link to="/login" state={{ email, from: state?.from }}>Back to Login</Link></p>
    </AuthCard>
  );
}
