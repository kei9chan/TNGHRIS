import React, { useState, useEffect } from 'react';
import { useAuth } from '../../hooks/useAuth';
import { usePermissions } from '../../hooks/usePermissions';
import { IncidentReport, IRStatus, Role, User } from '../../types';
import { fetchFiledIncidentPage, followUpIncidentReport, resubmitIncidentReport, saveIncidentReport } from '../../services/incidentReportService';
import CaseListTable from '../../components/feedback/CaseListTable';
import IncidentReportModal from '../../components/feedback/IncidentReportModal';
import Card from '../../components/ui/Card';

const PAGE_SIZE = 25;
export default function MyIncidentReports() {
  const { user } = useAuth();
  const { getIrAccess } = usePermissions();
  if (!user) return null;
  const access = getIrAccess();
  const hasBoardRole = user.role === Role.BOD || user.roles?.includes(Role.BOD);
  const checkOversight = Boolean(hasBoardRole && access.canView && access.scope === 'global');
  return <FiledReports key={user.id + String(checkOversight)} user={user} checkOversight={checkOversight} />;
}

function FiledReports({ user, checkOversight }: { user: User; checkOversight: boolean }) {
  const [details, setDetails] = useState<Awaited<ReturnType<typeof fetchFiledIncidentPage>> | null>(null);
  const [page, setPage] = useState(0);
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedReport, setSelectedReport] = useState<IncidentReport | null>(null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [followUpBusyId, setFollowUpBusyId] = useState<string | null>(null);
  const refresh = () => setRevision(value => value + 1);

  useEffect(() => {
    let current = true;
    setLoading(true);
    setError(null);
    fetchFiledIncidentPage({ id: user.id, authUserId: user.authUserId }, checkOversight, page, PAGE_SIZE).then(result => {
      if (!current) return;
      if (page && !result.reports.length) {
        setPage(Math.max(0, Math.ceil(result.total / PAGE_SIZE) - 1));
        return;
      }
      setDetails(result);
      setLoading(false);
    }).catch(err => {
      if (!current) return;
      setError(err.message || 'Failed to load incident reports');
      setLoading(false);
    });
    return () => { current = false; };
  }, [user.id, user.authUserId, checkOversight, page, revision]);

  const updateReport = (saved: IncidentReport) => setDetails(previous => previous && ({
    ...previous,
    reports: previous.reports.map(item => item.id === saved.id ? saved : item),
  }));

  const handleRowClick = (report: IncidentReport) => {
    setSelectedReport(report);
    setIsModalOpen(true);
  };

  const canFollowUp = (report: IncidentReport) =>
    !!user &&
    report.reportedBy === user.id &&
    report.status !== IRStatus.Closed &&
    report.status !== IRStatus.NoAction;

  const handleFollowUp = async (report: IncidentReport) => {
    if (!canFollowUp(report)) return;
    if (!window.confirm('Send a follow-up reminder for this incident report?')) return;
    setFollowUpBusyId(report.id);
    try {
      const updated = await followUpIncidentReport(report.id);
      updateReport(updated);
      if (selectedReport?.id === updated.id) setSelectedReport(updated);
      alert('Follow-up reminder sent successfully. The assigned handler has been notified.');
    } catch (err: any) {
      alert(err?.message || 'Failed to send the follow-up reminder.');
    } finally {
      setFollowUpBusyId(null);
    }
  };

  if (loading) {
    return (
      <div className="flex justify-center items-center h-64">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-indigo-600"></div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="bg-red-50 dark:bg-red-900/30 p-4 rounded-md">
        <p className="text-red-700 dark:text-red-300">{error}</p>
        <button
          onClick={refresh}
          className="mt-2 text-sm text-red-600 dark:text-red-400 hover:underline"
        >
          Try again
        </button>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto py-6 sm:px-6 lg:px-8">
      <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Incident Reports Filed</h1>
      {details?.oversight && <p className="mt-1 text-sm text-gray-600 dark:text-gray-300">All business units · {details?.total ?? 0} filed reports</p>}
      {details?.statusDetailsUnavailable && <p role="status">Some linked case details could not load. <button className="underline" onClick={refresh}>Retry</button></p>}
      <div className="mt-6">
        <Card>
          <div className="px-4 py-5 sm:p-6">
            <CaseListTable
              reports={details?.reports ?? []}
              showBusinessUnit={details?.oversight}
              ntes={details?.ntes}
              resolutions={details?.resolutions}
              onRowClick={handleRowClick}
              onFollowUp={handleFollowUp}
              canFollowUp={canFollowUp}
              followUpBusyId={followUpBusyId}
            />
          </div>
        </Card>
      </div>

      {details && details.total > PAGE_SIZE && <nav aria-label="Filed report pages" className="mt-4 flex items-center justify-between gap-3 text-sm">
        <button className="min-h-11 underline disabled:opacity-50" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</button>
        <span>{page * PAGE_SIZE + 1}–{Math.min((page + 1) * PAGE_SIZE, details.total)} of {details.total}</span>
        <button className="min-h-11 underline disabled:opacity-50" disabled={(page + 1) * PAGE_SIZE >= details.total} onClick={() => setPage(page + 1)}>Next</button>
      </nav>}

      {isModalOpen && selectedReport && (
        <IncidentReportModal
          isOpen={isModalOpen}
          report={selectedReport}
          onClose={() => {
            setIsModalOpen(false);
            setSelectedReport(null);
            refresh();
          }}
          onSave={async changes => {
            if (!user) return;
            const saved = await saveIncidentReport(changes, user);
            setSelectedReport(saved);
            updateReport(saved);
            return saved;
          }}
          onResubmit={async reportId => {
            const saved = await resubmitIncidentReport(reportId);
            setSelectedReport(saved);
            updateReport(saved);
            return saved;
          }}
          isEmployeeView
        />
      )}
    </div>
  );
}
