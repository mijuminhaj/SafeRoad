import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { confirmSignIn, signIn } from 'aws-amplify/auth';
import { AuthCard, AuthFeedback, EmailField, PasswordField, SubmitButton } from '../auth/AuthForm';
import { useAuthAction } from '../auth/useAuthAction';

export default function Login() {
  const { state } = useLocation();
  const navigate = useNavigate();
  const { busy, error, setError, run } = useAuthAction();
  const [email, setEmail] = useState(state?.email ?? '');
  const [challenge, setChallenge] = useState(null);

  const routeState = { email: email.trim(), from: state?.from };

  function handleStep({ isSignedIn, nextStep }) {
    if (isSignedIn) return; // The AuthProvider observes the completed sign-in.
    switch (nextStep.signInStep) {
      case 'CONFIRM_SIGN_UP':
        navigate('/verify-email', { state: routeState });
        break;
      case 'RESET_PASSWORD':
        navigate('/forgot-password', { state: routeState });
        break;
      case 'CONFIRM_SIGN_IN_WITH_NEW_PASSWORD_REQUIRED': {
        const missing = nextStep.missingAttributes ?? [];
        if (missing.some((attribute) => attribute !== 'name' && attribute !== 'email')) {
          setError('Your account requires additional details. Contact SafeRoad support.');
          break;
        }
        setChallenge({ needsName: missing.includes('name'), needsEmail: missing.includes('email') });
        break;
      }
      default:
        setError('Your account requires a sign-in step that SafeRoad does not support. Contact support.');
    }
  }

  function handleSubmit(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);

    void run(async () => {
      const password = form.get('password');
      if (challenge) {
        if (password !== form.get('confirmPassword')) {
          setError('Passwords do not match.');
          return;
        }

        const userAttributes = {};
        if (challenge.needsEmail) userAttributes.email = routeState.email;
        if (challenge.needsName) {
          userAttributes.name = form.get('name').trim();
          if (!userAttributes.name) {
            setError('Enter your full name.');
            return;
          }
        }
        handleStep(await confirmSignIn({
          challengeResponse: password,
          options: { userAttributes }
        }));
        return;
      }

      try {
        handleStep(await signIn({
          username: routeState.email,
          password,
          options: { authFlowType: 'USER_SRP_AUTH' }
        }));
      } catch (err) {
        if (err.name === 'UserNotConfirmedException') {
          navigate('/verify-email', { state: routeState });
        } else if (err.name === 'PasswordResetRequiredException') {
          navigate('/forgot-password', { state: routeState });
        } else {
          throw err;
        }
      }
    });
  }

  return (
    <AuthCard
      title={challenge ? 'Set a New Password' : 'Welcome Back'}
      description={challenge ? 'Choose a new password to finish signing in.' : 'Sign in to your SafeRoad account'}
      backHome
    >
      <form onSubmit={handleSubmit} key={challenge ? 'new-password' : 'login'}>
        <fieldset className="auth-fields" disabled={busy}>
          {challenge ? (
            <>
              {challenge.needsName && (
                <div className="form-group">
                  <label htmlFor="name">Full Name</label>
                  <input id="name" name="name" autoComplete="name" required />
                </div>
              )}
              <PasswordField label="New Password" placeholder="Create a new password" />
              <PasswordField name="confirmPassword" label="Confirm Password" placeholder="Confirm your password" />
            </>
          ) : (
            <>
              <EmailField value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="username" />
              <PasswordField label="Password" placeholder="Enter your password" autoComplete="current-password" />
              <div className="auth-options">
                <Link to="/forgot-password" state={routeState}>Forgot Password?</Link>
              </div>
            </>
          )}
        </fieldset>
        <AuthFeedback error={error} notice={state?.notice} />
        <SubmitButton busy={busy}>{challenge ? 'Set Password' : 'Login'}</SubmitButton>
      </form>
      {challenge ? (
        <button type="button" className="back-home auth-link" disabled={busy}
          onClick={() => { setChallenge(null); setError(''); }}>
          Start sign-in again
        </button>
      ) : (
        <p className="auth-switch">
          Don&apos;t have an account? <Link to="/register" state={routeState}>Create Account</Link>
        </p>
      )}
    </AuthCard>
  );
}
