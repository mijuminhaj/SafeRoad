
import { Link } from 'react-router-dom';
import {
  ShieldCheck,
  ArrowLeft,
  MapPin,
  Calendar,
  Clock,
  Upload,
  AlertTriangle
} from 'lucide-react';

import './ReportForm.css';

function ReportHazard() {
  const handleSubmit = (event) => {
    event.preventDefault();
    alert('Road hazard report submitted as a prototype. Backend is not connected yet.');
  };

  return (
    <div className="report-page">
      <div className="report-container">

        <Link to="/dashboard" className="report-back">
          <ArrowLeft size={18} /> Back to Dashboard
        </Link>

        <Link to="/" className="report-logo">
          <ShieldCheck size={32} />
          <span>Safe<span className="gradient-text">Road</span></span>
        </Link>

        <div className="report-heading">
          <span>ROAD SAFETY REPORTING</span>
          <h1>Report a Road Hazard</h1>
          <p>Report dangerous road conditions to help protect other road users.</p>
        </div>

        <form className="report-form" onSubmit={handleSubmit}>

          <div className="report-field">
            <label htmlFor="hazardType">
              <AlertTriangle size={16} /> Hazard Type
            </label>
            <select id="hazardType" required defaultValue="">
              <option value="" disabled>Select hazard type</option>
              <option>Pothole</option>
              <option>Damaged Road</option>
              <option>Fallen Tree</option>
              <option>Blocked Road</option>
              <option>Waterlogging or Flooding</option>
              <option>Broken Streetlight</option>
              <option>Other</option>
            </select>
          </div>

          <div className="report-field">
            <label htmlFor="hazardLocation">
              <MapPin size={16} /> Hazard Location
            </label>
            <input
              type="text"
              id="hazardLocation"
              placeholder="Enter the hazard location"
              required
            />
          </div>

          <div className="report-row">
            <div className="report-field">
              <label htmlFor="hazardDate">
                <Calendar size={16} /> Report Date
              </label>
              <input type="date" id="hazardDate" required />
            </div>

            <div className="report-field">
              <label htmlFor="hazardTime">
                <Clock size={16} /> Report Time
              </label>
              <input type="time" id="hazardTime" required />
            </div>
          </div>

          <div className="report-field">
            <label htmlFor="severity">Hazard Severity</label>
            <select id="severity" required defaultValue="">
              <option value="" disabled>Select severity</option>
              <option>Low</option>
              <option>Medium</option>
              <option>High</option>
              <option>Critical</option>
            </select>
          </div>

          <div className="report-field">
            <label htmlFor="hazardDescription">Hazard Description</label>
            <textarea
              id="hazardDescription"
              rows="5"
              placeholder="Describe the road hazard..."
              required
            />
          </div>

          <div className="report-field">
            <label htmlFor="hazardPhoto">
              <Upload size={16} /> Upload Photo (Optional)
            </label>
            <input
              type="file"
              id="hazardPhoto"
              accept="image/*"
            />
          </div>

          <div className="report-notice">
            <ShieldCheck size={20} />
            <p>
              Your report will be reviewed by an administrator.
              Only approved reports will appear publicly.
            </p>
          </div>

          <button type="submit" className="report-submit">
            Submit Hazard Report
          </button>

        </form>
      </div>
    </div>
  );
}

export default ReportHazard;
