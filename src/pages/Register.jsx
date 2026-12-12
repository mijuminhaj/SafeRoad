import { Link, useLocation, useNavigate } from 'react-router-dom';
import { signUp } from 'aws-amplify/auth';
import { AuthCard, AuthFeedback, EmailField, PasswordField, SubmitButton } from '../auth/AuthForm';
import { useAuthAction } from '../auth/useAuthAction';

export default function Register() {
  const navigate = useNavigate();
  const { state } = useLocation();
  const { busy, error, setError, run } = useAuthAction();

  function handleRegister(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);

    void run(async () => {
      const password = form.get('password');
      if (password !== form.get('confirmPassword')) {
        setError('Passwords do not match.');
        return;
      }

      const name = form.get('name').trim();
      if (!name) {
        setError('Enter your full name.');
        return;
      }

      const email = form.get('email').trim();
      const phone = form.get('phone').trim().replace(/[\s()-]/g, '');
      if (phone && !/^\+[1-9]\d{1,14}$/.test(phone)) {
        setError('Enter your phone number with its country code, starting with +, or leave it blank.');
        return;
      }

      const { isSignUpComplete, nextStep } = await signUp({
        username: email,
        password,
        options: {
          userAttributes: { name, email, ...(phone ? { phone_number: phone } : {}) }
        }
      });

      if (nextStep.signUpStep === 'CONFIRM_SIGN_UP') {
        navigate('/verify-email', { replace: true, state: { email, from: state?.from } });
      } else if (isSignUpComplete) {
        navigate('/login', {
          replace: true,
          state: { email, from: state?.from, notice: 'Account created. You can now sign in.' }
        });
      } else {
        setError('SafeRoad could not complete registration. Contact support if this continues.');
      }
    });
  }

  return (
    <AuthCard title="Create Account" description="Join SafeRoad and make every journey safer" backHome>
      <form onSubmit={handleRegister}>
        <fieldset className="auth-fields" disabled={busy}>
          <div className="form-group">
            <label htmlFor="name">Full Name</label>
            <input id="name" name="name" placeholder="Enter your full name" autoComplete="name" required />
          </div>
          <EmailField />
          <div className="form-group">
            <label htmlFor="phone">Phone Number (optional)</label>
            <input id="phone" name="phone" type="tel" autoComplete="tel" placeholder="+ country code and number" />
          </div>
          <PasswordField label="Password" placeholder="Create a password" />
          <PasswordField name="confirmPassword" label="Confirm Password" placeholder="Confirm your password" />
        </fieldset>
        <AuthFeedback error={error} />
        <SubmitButton busy={busy}>Create Account</SubmitButton>
      </form>
      <p className="auth-switch">
        Already have an account? <Link to="/login" state={state}>Login</Link>
      </p>
    </AuthCard>
  );
}
