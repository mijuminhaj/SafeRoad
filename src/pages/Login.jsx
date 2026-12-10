import { Link } from 'react-router-dom';
import { ShieldCheck, Eye, EyeOff } from 'lucide-react';
import { useState } from 'react';
import './Login.css';
function Login() {
    // login action
    const handleLogin = (event) => {
  event.preventDefault();

  alert('Login is currently a prototype. Amazon Cognito is not connected yet.');
};
//
    const [showPassword, setShowPassword] = useState(false);
  return (
    <div className="auth-page">
     
      <div className="auth-card">
        <Link to="/" className="auth-logo">
          <ShieldCheck size={34} />
          <span>Safe<span className="gradient-text">Road</span></span>
        </Link>

        <h1>Welcome Back</h1>
        <p>Sign in to your SafeRoad account</p>

       <form onSubmit={handleLogin}>
          <div className="form-group">
            <label htmlFor="email">Email Address</label>
            <input
              type="email"
              id="email"
              placeholder="Enter your email"
              required
            />
          </div>

        <div className="form-group">
  <label htmlFor="password">Password</label>

  <div className="password-input-wrapper">
    <input
      type={showPassword ? 'text' : 'password'}
      id="password"
      placeholder="Enter your password"
      required
    />

    <button
      type="button"
      className="password-toggle"
      onClick={() => setShowPassword(!showPassword)}
      aria-label={showPassword ? 'Hide password' : 'Show password'}
    >
      {showPassword ? <EyeOff size={20} /> : <Eye size={20} />}
    </button>
  </div>
</div>
          <div className="auth-options">
            <Link to="/forgot-password">Forgot Password?</Link>
          </div>

          <button type="submit" className="primary-button auth-button">
            Login
          </button>
        </form>

        <p className="auth-switch">
          Don't have an account? <Link to="/register">Create Account</Link>
        </p>

        <Link to="/" className="back-home">← Back to Home</Link>
      </div>
    </div>
  );
}

export default Login;
