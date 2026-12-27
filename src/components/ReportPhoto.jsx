import { useEffect, useState } from 'react';
import { loadReportPhoto } from '../api/reports';
import './ReportPhoto.css';

export default function ReportPhoto({ reportId, accountId, metadata }) {
  const [result, setResult] = useState(metadata ? { loading: true } : null);

  useEffect(() => {
    const controller = new AbortController();
    if (!metadata) return () => controller.abort();
    loadReportPhoto(reportId, { accountId, signal: controller.signal }).then(
      photo => { if (!controller.signal.aborted) setResult({ photo }); },
      error => { if (!controller.signal.aborted) setResult({ error: error.message }); }
    );
    return () => controller.abort();
  }, [reportId, accountId, metadata]);

  if (!metadata) return null;
  if (result?.loading) return <p className="report-photo-status" role="status">Loading photo…</p>;
  if (result?.error) return <p className="report-photo-status" role="alert">{result.error}</p>;
  if (!result?.photo) return null;
  return (
    <figure className="report-photo-view">
      <img src={result.photo.url} alt="Uploaded incident photo" />
      <figcaption>
        Uploaded incident photo · expires {new Date(result.photo.expiresAt * 1000).toLocaleDateString()}
      </figcaption>
    </figure>
  );
}
