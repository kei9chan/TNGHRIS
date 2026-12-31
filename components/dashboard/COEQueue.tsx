
import React from 'react';
import { COERequest, getCoePurposeLabel } from '../../types';
import { Link } from 'react-router-dom';
import Button from '../ui/Button';

const dashboardLimit = 10;

interface COEQueueProps {
    requests: COERequest[];
    onApprove: (request: COERequest) => void;
    onReject: (request: COERequest) => void;
    onReturn?: (request: COERequest) => void;
    canAct?: boolean;
    canActOn?: (request: COERequest) => boolean;
    canReturn?: boolean;
    canReturnOn?: (request: COERequest) => boolean;
}

const COEQueue: React.FC<COEQueueProps> = ({
    requests,
    onApprove,
    onReject,
    onReturn,
    canAct = true,
    canActOn,
    canReturn = false,
    canReturnOn,
}) => {
    if (requests.length === 0) {
        return (
            <div className="p-6 text-center text-gray-500 dark:text-gray-400">
                No pending COE requests.
            </div>
        );
    }

    // Both dashboards pass only pending requests already scoped to this viewer.
    const latest = [...requests].sort((a, b) =>
        (b.dateRequested.getTime() || 0) - (a.dateRequested.getTime() || 0)
    ).slice(0, dashboardLimit);
    return (
        <>
        {requests.length > dashboardLimit && (
            <div className="flex flex-wrap justify-between gap-2 pb-3 text-sm">
                <span>Showing the latest {dashboardLimit} of {requests.length} pending requests</span>
                <Link className="font-medium text-violet-700 underline dark:text-violet-300" to="/employees/coe/requests">View all COE requests</Link>
            </div>
        )}
        <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
                <thead className="bg-gray-50 dark:bg-gray-800">
                    <tr>
                        <th scope="col" className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-300 uppercase tracking-wider">Employee</th>
                        <th scope="col" className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-300 uppercase tracking-wider">Date Requested</th>
                        <th scope="col" className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-300 uppercase tracking-wider">Purpose</th>
                        <th scope="col" className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-300 uppercase tracking-wider">Template</th>
                        <th scope="col" className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-300 uppercase tracking-wider">Details</th>
                        <th scope="col" className="relative px-6 py-3"><span className="sr-only">Actions</span></th>
                    </tr>
                </thead>
                <tbody className="bg-white dark:bg-gray-800 divide-y divide-gray-200 dark:divide-gray-700">
                    {latest.map((req) => (
                        <tr key={req.id} className="hover:bg-gray-50 dark:hover:bg-gray-700/50">
                            <td className="px-6 py-4 whitespace-nowrap text-sm font-medium text-gray-900 dark:text-white">{req.employeeName}</td>
                            <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500 dark:text-gray-400">{new Date(req.dateRequested).toLocaleDateString()}</td>
                            <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500 dark:text-gray-400">
                                <span className="px-2 py-1 rounded-full bg-blue-100 text-blue-800 dark:bg-blue-900/50 dark:text-blue-200 text-xs font-semibold">
                                    {getCoePurposeLabel(req.purpose, req.otherPurposeDetail)}
                                </span>
                            </td>
                            <td className="px-6 py-4 text-sm text-gray-500 dark:text-gray-400 max-w-xs truncate">
                                {req.templateName || (req.templateId ? `Template ${req.templateId.slice(0, 8)}` : 'Not selected')}
                            </td>
                            <td className="px-6 py-4 text-sm text-gray-500 dark:text-gray-400 max-w-xs truncate">
                                {req.otherPurposeDetail || '-'}
                            </td>
                            <td className="px-6 py-4 whitespace-nowrap text-right text-sm font-medium">
                                {((canAct && (!canActOn || canActOn(req))) || (onReturn && canReturn && (!canReturnOn || canReturnOn(req)))) ? (
                                    <div className="flex justify-end space-x-2">
                                        {onReturn && canReturn && (!canReturnOn || canReturnOn(req)) && (
                                            <Button size="sm" variant="secondary" onClick={() => onReturn(req)}>Return</Button>
                                        )}
                                        {canAct && (!canActOn || canActOn(req)) && (
                                            <>
                                                <Button size="sm" variant="danger" onClick={() => onReject(req)}>Reject</Button>
                                                <Button size="sm" variant="success" onClick={() => onApprove(req)}>Approve</Button>
                                            </>
                                        )}
                                    </div>
                                ) : (
                                    <span className="text-xs text-gray-400">View only</span>
                                )}
                            </td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
        </>
    );
};

export default COEQueue;
