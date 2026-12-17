import { useEffect, useRef, useState } from 'react';
import { checkRegularUserAdminAccess } from '../api/adminReports';

export default function AdminApiAccessCheck({ accountId }) {
  const [result, setResult] = useState(null);
  const request = useRef(null);

  useEffect(() => () => request.current?.abort(), []);

  async function runCheck() {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setResult({ busy: true });
    try {
      const status = await checkRegularUserAdminAccess({ accountId, signal: controller.signal });
      if (controller.signal.aborted) return;
      setResult({ message: status === 403
        ? 'Passed. The Admin API returned HTTP 403 for this account.'
        : 'Expected HTTP 403. The Admin API returned HTTP ' + status + '.' });
    } catch (error) {
      if (!controller.signal.aborted) setResult({ message: error.message });
    } finally {
      if (!controller.signal.aborted) request.current = null;
    }
  }

  return (
    <div>
      <button type="button" className="primary-button auth-button" onClick={runCheck} disabled={result?.busy}>
        {result?.busy ? 'Checking Admin API…' : 'Check Admin API (development only)'}
      </button>
      {result?.message && <p className="auth-message" role="status">{result.message}</p>}
    </div>
  );
}
