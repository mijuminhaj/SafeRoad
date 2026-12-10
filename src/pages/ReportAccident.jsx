
import { Link } from 'react-router-dom';
import { ShieldCheck, ArrowLeft, MapPin, Calendar, Clock, Upload } from 'lucide-react';
import './ReportForm.css';

function ReportAccident() {
  const handleSubmit = (event) => {
    event.preventDefault();
    alert('Accident report submitted as a prototype. Backend is not connected yet.');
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
          <h1>Report an Accident</h1>
          <p>Share accident details to help keep other road users safe.</p>
        </div>

        <form className="report-form" onSubmit={handleSubmit}>

          <div className="report-field">
            <label htmlFor="accidentType">Accident Type</label>
            <select id="accidentType" required defaultValue="">
              <option value="" disabled>Select accident type</option>
              <option>Vehicle Collision</option>
              <option>Vehicle-Pedestrian Accident</option>
              <option>Motorcycle Accident</option>
              <option>Multi-Vehicle Accident</option>
              <option>Other</option>
            </select>
          </div>

          <div className="report-field">
            <label htmlFor="location">
              <MapPin size={16} /> Accident Location
            </label>
            <input
              type="text"
              id="location"
              placeholder="Enter the accident location"
              required
            />
          </div>

          <div className="report-row">
            <div className="report-field">
              <label htmlFor="date">
                <Calendar size={16} /> Accident Date
              </label>
              <input type="date" id="date" required />
            </div>

            <div className="report-field">
              <label htmlFor="time">
                <Clock size={16} /> Accident Time
              </label>
              <input type="time" id="time" required />
            </div>
          </div>

          <div className="report-field">
            <label htmlFor="description">Accident Description</label>
            <textarea
              id="description"
              rows="5"
              placeholder="Describe what happened..."
              required
            />
          </div>

          <div className="report-field">
            <label htmlFor="photo">
              <Upload size={16} /> Upload Accident Photo (Optional)
            </label>
            <input type="file" id="photo" accept="image/*" />
          </div>

          <div className="report-notice">
            <ShieldCheck size={20} />
            <p>
              Reports will be reviewed by an administrator.
              Only approved reports will appear publicly.
            </p>
          </div>

          <button type="submit" className="report-submit">
            Submit Accident Report
          </button>

        </form>
      </div>
    </div>
  );
}

export default ReportAccident;
