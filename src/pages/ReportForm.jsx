import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ShieldCheck, ArrowLeft, MapPin, Calendar, Clock, Upload, AlertTriangle } from 'lucide-react';
import IncidentLocationPicker from '../components/IncidentLocationPicker';
import { submitReport } from '../api/reports';
import { categories, makeReport, severityLabels } from '../api/reportFields';
import { compressReportPhoto } from '../photo/reportPhoto';
import './ReportForm.css';

export default function ReportForm({ accountId, reportType }) {
  const [state, setState] = useState({ phase: 'ready' });
  const [coordinates, setCoordinates] = useState(null);
  const [preview, setPreview] = useState(null);
  const [photo, setPhoto] = useState(null);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoError, setPhotoError] = useState('');
  const request = useRef(null);
  const hazard = reportType === 'HAZARD';
  const label = hazard ? 'Hazard' : 'Accident';
  const submitting = state.phase === 'submitting';
  const submitted = state.phase === 'success';

  useEffect(() => () => {
    request.current?.abort();
    if (photo?.previewUrl) URL.revokeObjectURL(photo.previewUrl);
  }, [photo]);

  async function handleSubmit(event) {
    event.preventDefault();
    if (request.current || preview || photoBusy) return;
    const form = event.currentTarget;

    let report;
    try {
      report = makeReport(reportType, new FormData(form), coordinates);
      if (photo) report.photo = { data: photo.data };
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
      setPhoto(null);
      request.current = null;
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

  async function selectPhoto(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    event.currentTarget.value = '';
    setPhotoError('');
    setPhotoBusy(true);
    try {
      const next = await compressReportPhoto(file);
      if (photo?.previewUrl) URL.revokeObjectURL(photo.previewUrl);
      setPhoto(next);
    } catch (error) {
      setPhoto(null);
      setPhotoError(error.message);
    } finally {
      setPhotoBusy(false);
    }
  }

  function removePhoto() {
    if (photo?.previewUrl) URL.revokeObjectURL(photo.previewUrl);
    setPhoto(null);
    setPhotoError('');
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
              <label htmlFor="photo"><Upload size={16} /> Photo (optional)</label>
              <input type="file" id="photo" name="photo" accept="image/jpeg,image/png"
                disabled={submitting || submitted || photoBusy} onChange={selectPhoto} />
              <p className="report-photo-help">
                Choose one JPEG or PNG. It is compressed to a maximum of 1 MiB and EXIF metadata is removed.
                Avoid faces, licence plates, bystanders and private locations. Do not upload sensitive documents.
              </p>
              {photoBusy && <p className="report-feedback" role="status">Compressing photo…</p>}
              {photoError && <p className="report-feedback report-error" role="alert">{photoError}</p>}
              {photo && (
                <div className="report-photo-preview">
                  <img src={photo.previewUrl} alt="Selected report photo preview" />
                  <div>
                    <p>{Math.ceil(photo.sizeBytes / 1024)} KiB · {photo.width} × {photo.height}</p>
                    <button type="button" className="dashboard-logout" disabled={photoBusy} onClick={removePhoto}>Remove photo</button>
                  </div>
                </div>
              )}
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
            <button type="submit" className="report-submit" disabled={submitting || photoBusy || Boolean(preview)}>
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
