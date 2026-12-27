import { BrowserRouter, Routes, Route } from 'react-router-dom';
import NearbyLayout from './components/NearbyLayout';

import Navbar from './components/Navbar';
import Hero from './components/Hero';
import Features from './components/Features';
import HowItWorks from './components/HowItWorks';
import About from './components/About';
import Footer from './components/Footer';
import Login from './pages/Login';
import ForgotPassword from './pages/ForgotPassword';
import Register from './pages/Register';
import Dashboard from './pages/Dashboard';
import ReportAccident from './pages/ReportAccident';
import ReportHazard from './pages/ReportHazard';
import LiveMap from './pages/LiveMap';
import EmergencySOS from './pages/EmergencySOS';
import AdminDashboard from './pages/AdminDashboard';
import AnalyticsDashboard from './pages/AnalyticsDashboard';
import Notifications from './pages/Notifications';
import Profile from './pages/Profile';
import VerifyEmail from './pages/VerifyEmail';
import NotFound from './pages/NotFound';
import { RequireAdmin, RequireAuth, SignedOutOnly } from './auth/AuthRoutes';
import { useEffect } from 'react';
function Home() {
  useEffect(() => {
    const elements = document.querySelectorAll('.reveal');

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-visible');
            observer.unobserve(entry.target);
          }
        });
      },
      {
        threshold: 0.15
      }
    );

    elements.forEach((element) => observer.observe(element));

    return () => observer.disconnect();
  }, []);

  return (
    <div className="app-container">
      <Navbar />
      <Hero />
      <Features />
      <HowItWorks />
      <About />
      <Footer />
    </div>
  );
}


function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route element={<SignedOutOnly />}>
          <Route path="/login" element={<Login />} />
          <Route path="/forgot-password" element={<ForgotPassword />} />
          <Route path="/register" element={<Register />} />
          <Route path="/verify-email" element={<VerifyEmail />} />
        </Route>
        <Route element={<RequireAuth />}>
          <Route element={<NearbyLayout />}>
            <Route path="/dashboard" element={<Dashboard />} />
            <Route path="/live-map" element={<LiveMap />} />
            <Route path="/notifications" element={<Notifications />} />
          </Route>
          <Route path="/report-accident" element={<ReportAccident />} />
          <Route path="/report-hazard" element={<ReportHazard />} />
          <Route path="/emergency-sos" element={<EmergencySOS />} />
          <Route path="/analytics" element={<AnalyticsDashboard />} />
          <Route path="/profile" element={<Profile />} />
          <Route element={<RequireAdmin />}>
            <Route path="/admin" element={<AdminDashboard />} />
          </Route>
        </Route>
        <Route path="*" element={<NotFound />} />
      </Routes>
    </BrowserRouter>
  );
}

export default App;
