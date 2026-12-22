import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ShieldCheck, ArrowLeft, MapPin, Calendar, Clock, Upload, AlertTriangle } from 'lucide-react';
import IncidentLocationPicker from '../components/IncidentLocationPicker';
import { submitReport } from '../api/reports';
import { categories, makeReport, severityLabels } from '../api/reportFields';
import './ReportForm.css';

export default function ReportForm({ accountId, reportType }) {
  const [state, setState] = useState({ phase: 'ready' });
  const [coordinates, setCoordinates] = useState(null);
  const [preview, setPreview] = useState(null);
  const request = useRef(null);
  const hazard = reportType === 'HAZARD';
  const label = hazard ? 'Hazard' : 'Accident';
  const submitting = state.phase === 'submitting';
  const submitted = state.phase === 'success';

  useEffect(() => () => request.current?.abort(), []);

  async function handleSubmit(event) {
    event.preventDefault();
    if (request.current || preview) return;
    const form = event.currentTarget;

    let report;
    try {
      report = makeReport(reportType, new FormData(form), coordinates);
    } catch (error) {
      setState({ phase: 'error', message: error.message });
      return;
    }

    const controller = new AbortController();
    request.current = controller;
    setState({ phase: 'submitting' });
    try {
      const saved = await submitReport(report, { accountId, signal: controller.signal });
      if (controller.signal.aborted) return;
      form.reset();
      setCoordinates(null);
      setState({ phase: 'success', status: saved.status });
    } catch (error) {
      if (controller.signal.aborted) return;
      request.current = null;
      setState({ phase: 'error', message: error.message });
    }
  }

  function startNewReport() {
    request.current = null;
    setState({ phase: 'ready' });
  }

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
          <h1>{hazard ? 'Report a Road Hazard' : 'Report an Accident'}</h1>
          <p>{hazard
            ? 'Report dangerous road conditions to help protect other road users.'
            : 'Share accident details to help keep other road users safe.'}</p>
        </div>

        <form className="report-form" onSubmit={handleSubmit} aria-busy={submitting}>
          <fieldset className="report-fields" disabled={submitting || submitted}>
            <div className="report-field">
              <label htmlFor="category">{hazard && <AlertTriangle size={16} />} {label} Type</label>
              <select id="category" name="category" required defaultValue="">
                <option value="" disabled>Select {label.toLowerCase()} type</option>
                {categories[reportType].map((category) => <option key={category}>{category}</option>)}
              </select>
            </div>

            <div className="report-notice">
              <ShieldCheck size={20} />
              <p id="report-privacy">
                An administrator can review the location and description. Approved incident coordinates
                may be displayed to other users. Leave out private residential locations, names, phone
                numbers, email addresses, and other personal information.
              </p>
            </div>

            <div className="report-field">
              <label htmlFor="location"><MapPin size={16} /> {label} Location</label>
              <input id="location" name="location" aria-describedby="report-privacy report-location-help"
                placeholder="Enter a road, junction, or public landmark" required={!coordinates} />
              <p id="report-location-help" className="report-location-help">
                Enter a location, add a map pin, or provide both.
              </p>
            </div>

            {!submitted && (
              <IncidentLocationPicker value={coordinates} onChange={setCoordinates} disabled={submitting}
                candidate={preview} setCandidate={setPreview} />
            )}

            <div className="report-row">
              <div className="report-field">
                <label htmlFor="date"><Calendar size={16} /> {label} Date</label>
                <input type="date" id="date" name="incidentDate" max="9999-12-31" required />
              </div>
              <div className="report-field">
                <label htmlFor="time"><Clock size={16} /> {label} Time</label>
                <input type="time" id="time" name="incidentTime" required />
              </div>
            </div>

            {hazard && (
              <div className="report-field">
                <label htmlFor="severity">Hazard Severity</label>
                <select id="severity" name="severity" required defaultValue="">
                  <option value="" disabled>Select severity</option>
                  {Object.entries(severityLabels).map(([value, name]) => (
                    <option key={value} value={value}>{name}</option>
                  ))}
                </select>
              </div>
            )}

            <div className="report-field">
              <label htmlFor="description">{label} Description</label>
              <textarea id="description" name="description" rows="5" aria-describedby="report-privacy"
                placeholder={hazard ? 'Describe the road hazard...' : 'Describe what happened...'} required />
            </div>

            <div className="report-field">
              <label htmlFor="photo"><Upload size={16} /> Photo uploads unavailable</label>
              <input type="file" id="photo" accept="image/*" disabled />
            </div>
          </fieldset>

          <div className="report-notice">
            <ShieldCheck size={20} />
            <p>New reports are marked as pending and appear in your private report history.</p>
          </div>

          {state.phase === 'error' && <p className="report-feedback report-error" role="alert">{state.message}</p>}
          {submitted && (
            <div className="report-feedback report-success" role="status">
              <p>Report submitted.{state.status === 'PENDING' && ' Status: Pending.'}</p>
              <Link to="/dashboard#reports">View My Reports</Link>
            </div>
          )}

          {submitted ? (
            <button type="button" className="report-submit" onClick={startNewReport}>Start Another Report</button>
          ) : (
            <button type="submit" className="report-submit" disabled={submitting || Boolean(preview)}>
              {submitting ? 'Submitting report…' : `Submit ${label} Report`}
            </button>
          )}
          {submitting && <p className="report-feedback" role="status">Sending your report to SafeRoad…</p>}
          {preview && <p className="report-feedback">Confirm or cancel the map preview before submitting.</p>}
        </form>
      </div>
    </div>
  );
}
