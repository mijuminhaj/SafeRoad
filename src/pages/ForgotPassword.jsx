
import { Link } from 'react-router-dom';
import { ShieldCheck } from 'lucide-react';
import './Login.css';

function ForgotPassword() {
  const handleReset = (event) => {
    event.preventDefault();

    alert('Password reset is currently a prototype. Amazon Cognito is not connected yet.');
  };

  return (
    <div className="auth-page">
      <div className="auth-card">

        <Link to="/" className="auth-logo">
          <ShieldCheck size={34} />
          <span>Safe<span className="gradient-text">Road</span></span>
        </Link>

        <h1>Forgot Password?</h1>

        <p>
          Enter your email address to reset your password.
        </p>

        <form onSubmit={handleReset}>
          <div className="form-group">
            <label htmlFor="email">Email Address</label>
            <input
              type="email"
              id="email"
              placeholder="Enter your email"
              required
            />
          </div>

          <button type="submit" className="primary-button auth-button">
            Reset Password
          </button>
        </form>

        <p className="auth-switch">
          Remember your password? <Link to="/login">Login</Link>
        </p>

        <Link to="/" className="back-home">
          ← Back to Home
        </Link>

      </div>
    </div>
  );
}

export default ForgotPassword;
