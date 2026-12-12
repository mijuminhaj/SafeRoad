import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Eye, EyeOff, ShieldCheck } from 'lucide-react';
import '../pages/Login.css';

export function AuthCard({ title, description, children, backHome = false }) {
  return (
    <main className="auth-page">
      <div className="auth-card">
        <Link to="/" className="auth-logo">
          <ShieldCheck size={34} />
          <span>Safe<span className="gradient-text">Road</span></span>
        </Link>
        <h1>{title}</h1>
        {description && <p>{description}</p>}
        {children}
        {backHome && <Link to="/" className="back-home">← Back to Home</Link>}
      </div>
    </main>
  );
}

export function EmailField({ value, onChange, autoComplete = 'email' }) {
  return (
    <div className="form-group">
      <label htmlFor="email">Email Address</label>
      <input
        id="email"
        name="email"
        type="email"
        autoComplete={autoComplete}
        placeholder="Enter your email"
        value={value}
        onChange={onChange}
        required
      />
    </div>
  );
}

export function PasswordField({ name = 'password', label, placeholder, autoComplete = 'new-password' }) {
  const [visible, setVisible] = useState(false);

  return (
    <div className="form-group">
      <label htmlFor={name}>{label}</label>
      <div className="password-input-wrapper">
        <input id={name} name={name} type={visible ? 'text' : 'password'}
          placeholder={placeholder} autoComplete={autoComplete} required />
        <button type="button" className="password-toggle" aria-pressed={visible}
          aria-label={visible ? 'Hide ' + label.toLowerCase() : 'Show ' + label.toLowerCase()}
          onClick={() => setVisible(!visible)}>
          {visible ? <EyeOff size={20} /> : <Eye size={20} />}
        </button>
      </div>
    </div>
  );
}

export function CodeField() {
  return (
    <div className="form-group">
      <label htmlFor="code">Email Code</label>
      <input id="code" name="code" inputMode="numeric" autoComplete="one-time-code" required />
    </div>
  );
}

export function SubmitButton({ busy, children }) {
  return (
    <button type="submit" className="primary-button auth-button" disabled={busy}>
      {busy ? 'Please wait…' : children}
    </button>
  );
}

export function AuthFeedback({ error, notice }) {
  return error
    ? <p className="auth-error" role="alert">{error}</p>
    : notice && <p className="auth-message" role="status">{notice}</p>;
}
