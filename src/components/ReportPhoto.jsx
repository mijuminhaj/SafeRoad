import { useEffect, useState } from 'react';
import { loadReportPhoto } from '../api/reports';
import './ReportPhoto.css';

export default function ReportPhoto({ reportId, accountId, metadata }) {
  if (!metadata) return null;
  return <PhotoView key={JSON.stringify([accountId, reportId, metadata.photoId])}
    accountId={accountId} reportId={reportId} />;
}

function PhotoView({ accountId, reportId }) {
  const [result, setResult] = useState({ loading: true });

  useEffect(() => {
    const controller = new AbortController();
    loadReportPhoto(reportId, { accountId, signal: controller.signal }).then(
      photo => { if (!controller.signal.aborted) setResult({ photo }); },
      error => { if (!controller.signal.aborted) setResult({ error: error.message }); }
    );
    return () => controller.abort();
  }, [reportId, accountId]);
  if (result?.loading) return <p className="report-photo-status" role="status">Loading photo…</p>;
  if (result?.error) return <p className="report-photo-status" role="alert">{result.error}</p>;
  if (!result?.photo) return null;
  return (
    <figure className="report-photo-view">
      <img referrerPolicy="no-referrer" src={result.photo.url} alt="Uploaded incident photo" />
      <figcaption>
        Uploaded incident photo · expires {new Date(result.photo.expiresAt * 1000).toLocaleDateString()}
      </figcaption>
    </figure>
  );
}
