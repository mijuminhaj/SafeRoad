import { Link } from 'react-router-dom';
import { ShieldCheck, Menu, X } from 'lucide-react';
import { useState } from 'react';
import { useAuth } from '../auth/useAuth';
import { useAuthAction } from '../auth/useAuthAction';
import './Navbar.css';

function NavbarAuthActions({ mobile = false, signedIn, busy, error, onNavigate, onLogout }) {
  const secondaryClass = mobile ? 'mobile-login' : 'navbar-login';
  const primaryClass = mobile ? 'mobile-start' : 'primary-button navbar-button';

  if (!signedIn) {
    return (
      <>
        <Link to="/login" className={secondaryClass} onClick={onNavigate}>Login</Link>
        <Link to="/register" className={primaryClass} onClick={onNavigate}>Get Started</Link>
      </>
    );
  }

  return (
    <>
      <button type="button" className={secondaryClass + ' navbar-logout'} disabled={busy} onClick={onLogout}>
        {busy ? 'Logging out…' : 'Logout'}
      </button>
      <Link to="/dashboard" className={primaryClass} onClick={onNavigate}>Dashboard</Link>
      {error && <p className="navbar-logout-error" role="alert">Could not log out. Please try again.</p>}
    </>
  );
}

function Navbar() {
  const [menuOpen, setMenuOpen] = useState(false);
  const { user, loading, logout } = useAuth();
  const { busy, error, run } = useAuthAction();

  const closeMenu = () => setMenuOpen(false);

  function handleLogout() {
    void run(async () => {
      await logout();
      closeMenu();
    });
  }

  const authActions = {
    signedIn: Boolean(user),
    busy,
    error,
    onNavigate: closeMenu,
    onLogout: handleLogout
  };

  return (
    <header className="navbar">
      <div className="navbar-container">
        <Link to="/" className="navbar-logo" onClick={closeMenu}>
          <ShieldCheck size={30} />
          <span>Safe<span className="gradient-text">Road</span></span>
        </Link>

        <nav id="homepage-navigation" className={`navbar-links ${menuOpen ? 'active' : ''}`}>
          <a href="#home" onClick={closeMenu}>Home</a>
          <a href="#features" onClick={closeMenu}>Features</a>
          <a href="#how-it-works" onClick={closeMenu}>How It Works</a>
          <a href="#about" onClick={closeMenu}>About</a>

          {!loading && <NavbarAuthActions mobile {...authActions} />}
        </nav>

        <div className="navbar-actions">
          {!loading && <NavbarAuthActions {...authActions} />}
        </div>

        <button
          type="button"
          className="menu-toggle"
          onClick={() => setMenuOpen(!menuOpen)}
          aria-label="Toggle navigation"
          aria-controls="homepage-navigation"
          aria-expanded={menuOpen}
        >
          {menuOpen ? <X size={25} /> : <Menu size={25} />}
        </button>
      </div>
    </header>
  );
}

export default Navbar;
