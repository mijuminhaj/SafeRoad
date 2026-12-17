import { useAuth } from '../auth/useAuth';
import ReportForm from './ReportForm';

export default function ReportAccident() {
  const { user } = useAuth();
  return <ReportForm key={user.id} accountId={user.id} reportType="ACCIDENT" />;
}
