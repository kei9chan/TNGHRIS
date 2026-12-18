// Phase C complete: mockDataCompat removed from CaseListTable

import React from 'react';
import { IncidentReport, IRStatus, ResolutionStatus } from '../../types';
import { names, type BoardItem } from '../../modules/nte/casePipeline';
import { formatIRDisplayId, formatNTEDisplayId } from '../../utils/formatCaseId';
import Card from '../ui/Card';
import Button from '../ui/Button';

interface CaseListTableProps {
  reports: BoardItem[];
  showBusinessUnit?: boolean;
  onRowClick: (report: IncidentReport) => void;
  ntes?: { id: string; incidentReportId?: string; status?: string; hearingDetails?: any }[];
  resolutions?: { id: string; incidentReportId?: string; status: string }[];
  onFollowUp?: (report: IncidentReport) => void;
  canFollowUp?: (report: IncidentReport) => boolean;
  followUpBusyId?: string | null;
}

const getTag = (report: IncidentReport, resolutions: CaseListTableProps['resolutions'] = []) => {
    const resolution = (resolutions || []).find(r => r.id === report.resolutionId || r.incidentReportId === report.id.split('_VIRTUAL_')[0]);

    if (resolution && resolution.status === ResolutionStatus.Rejected) {
        return { text: 'Rejected', color: 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-200' };
    }

    const isClosed = report.status === IRStatus.Closed || report.status === IRStatus.NoAction;
    if (!isClosed && report.slaDeadline && new Date(report.slaDeadline).getTime() < Date.now()) {
        return { text: 'Overdue', color: 'bg-red-100 text-red-800 dark:bg-red-900/50 dark:text-red-200' };
    }

    // Stage-specific overrides requested by user
    if (report.pipelineStage === 'nte-for-approval') {
            return { text: 'For Approval', color: 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900/50 dark:text-yellow-200' };
    }
    if (report.pipelineStage === 'bod-gm-approval') {
            return { text: 'For Approval', color: 'bg-orange-100 text-orange-800 dark:bg-orange-900/50 dark:text-orange-200' };
    }
    if (report.pipelineStage === 'resolution') {
            return { text: 'Pending Employee Acknowledgment', color: 'bg-teal-100 text-teal-800 dark:bg-teal-900/50 dark:text-teal-200' };
    }

    if (report.pipelineStage === 'nte-sent') {
        return { text: 'NTE receipt / response', color: 'bg-blue-100 text-blue-800 dark:bg-blue-900/50 dark:text-blue-200' };
    }
    if (report.pipelineStage === 'hr-review-response') {
         return { text: 'HR Review', color: 'bg-purple-100 text-purple-800 dark:bg-purple-900/50 dark:text-purple-200' };
    }
    if (report.status === IRStatus.HRReview) {
        return { text: 'HR Review', color: 'bg-purple-100 text-purple-800 dark:bg-purple-900/50 dark:text-purple-200' };
    }
     if (report.status === IRStatus.Submitted) {
        return { text: 'New', color: 'bg-gray-100 text-gray-800 dark:bg-gray-700 dark:text-gray-200' };
    }
    // New status logic for Converted to Coaching
    if (report.status === IRStatus.Converted || report.pipelineStage === 'converted-coaching') {
        return { text: 'For Coaching', color: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900/50 dark:text-indigo-200' };
    }

    return { text: report.status, color: 'bg-gray-100 text-gray-800 dark:bg-gray-700 dark:text-gray-200' };
};

const CaseListTable: React.FC<CaseListTableProps> = ({
    reports,
    showBusinessUnit = false,
    onRowClick,
    ntes = [],
    resolutions = [],
    onFollowUp,
    canFollowUp,
    followUpBusyId,
}) => {
    const showActions = !!onFollowUp && !!canFollowUp;
    return (
        <Card>
            <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
                    <thead className="bg-gray-50 dark:bg-gray-700">
                        <tr>
                            <th scope="col" className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-300 uppercase tracking-wider">Case ID</th>
                            {showBusinessUnit && <th scope="col" className="px-6 py-3 text-left text-xs font-medium uppercase">Business unit</th>}
                            <th scope="col" className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-300 uppercase tracking-wider">Employee(s)</th>
                            <th scope="col" className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-300 uppercase tracking-wider">Category</th>
                            <th scope="col" className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-300 uppercase tracking-wider">Handler</th>
                            <th scope="col" className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-300 uppercase tracking-wider">Date</th>
                            <th scope="col" className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-300 uppercase tracking-wider">Status</th>
                            {showActions && <th scope="col" className="px-6 py-3 text-right text-xs font-medium text-gray-500 dark:text-gray-300 uppercase tracking-wider">Follow-up</th>}
                        </tr>
                    </thead>
                    <tbody className="bg-white dark:bg-gray-800 divide-y divide-gray-200 dark:divide-gray-700">
                        {reports.map(report => {
                            const tag = report.caseBucket ? {
                                text: names[report.caseBucket],
                                color: report.caseBucket==='awaiting-service'?'bg-amber-100 text-amber-900 dark:bg-amber-900/50 dark:text-amber-100':'bg-indigo-100 text-indigo-800 dark:bg-indigo-900/40 dark:text-indigo-200'
                            } : getTag(report,resolutions);
                            const nte = report.notice || ntes.find(n=>n.id===report.nteIds[0]);
                            const isNteStage = !!report.notice || report.pipelineStage === 'nte-sent' || report.pipelineStage === 'hr-review-response';
                            const displayId = isNteStage && nte
                              ? (formatNTEDisplayId((nte as any).nteNumber) || nte.id)
                              : (formatIRDisplayId(report.caseNumber) || report.id.split('_VIRTUAL_')[0]);

                            return (
                                <tr key={report.id} onClick={() => onRowClick(report)} className="hover:bg-gray-50 dark:hover:bg-gray-700/50 cursor-pointer">
                                    <td className="px-6 py-4 whitespace-nowrap text-sm font-mono text-gray-500 dark:text-gray-400"><button type="button" className="underline" onClick={event => { event.stopPropagation(); onRowClick(report); }}>{displayId}</button></td>
                                    {showBusinessUnit && <td className="px-6 py-4 text-sm">{report.businessUnitName || '—'}</td>}
                                    <td className="px-6 py-4 whitespace-nowrap text-sm font-medium text-gray-900 dark:text-white">{report.involvedEmployeeNames.join(', ')}</td>
                                    <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500 dark:text-gray-400">{report.category}</td>
                                    <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500 dark:text-gray-400">{report.assignedToName || 'Unassigned'}</td>
                                    <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500 dark:text-gray-400">{new Date(report.dateTime).toLocaleDateString()}</td>
                                    <td className="px-6 py-4 whitespace-nowrap text-sm">
                                        <span className={`px-2 inline-flex text-xs leading-5 font-semibold rounded-full ${tag.color}`}>
                                            {tag.text}
                                        </span>
                                        {report.caseNote && <p className="text-xs mt-1 text-slate-500 dark:text-slate-400">{report.caseNote}</p>}
                                        {!!report.followUpCount && (
                                            <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                                                {report.followUpCount} reminder{report.followUpCount === 1 ? '' : 's'}
                                            </p>
                                        )}
                                    </td>
                                    {showActions && (
                                        <td className="px-6 py-4 whitespace-nowrap text-right text-sm">
                                            {canFollowUp?.(report) ? (
                                                <div onClick={event => event.stopPropagation()}>
                                                    <Button
                                                        size="sm"
                                                        variant="secondary"
                                                        disabled={followUpBusyId === report.id}
                                                        onClick={() => onFollowUp?.(report)}
                                                    >
                                                        {followUpBusyId === report.id ? 'Sending…' : 'Follow Up'}
                                                    </Button>
                                                    {report.lastFollowUpAt && (
                                                        <p className="mt-1 text-xs text-gray-400">
                                                            Last: {new Date(report.lastFollowUpAt).toLocaleString()}
                                                        </p>
                                                    )}
                                                </div>
                                            ) : <span className="text-gray-400">—</span>}
                                        </td>
                                    )}
                                </tr>
                            );
                        })}
                        {reports.length === 0 && (
                            <tr>
                                <td colSpan={6 + Number(showActions) + Number(showBusinessUnit)} className="text-center py-10 text-gray-500 dark:text-gray-400">
                                    No cases match the current filters.
                                </td>
                            </tr>
                        )}
                    </tbody>
                </table>
            </div>
        </Card>
    );
};

export default CaseListTable;
