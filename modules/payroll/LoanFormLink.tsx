import React from 'react';
import {Link} from 'react-router-dom';

export function LoanFormLink({row}:{row:{id:string;state:string;signature?:string|null}}) {
  const text = row.state === 'Acknowledged'
    ? row.signature ? 'View signed acknowledgment' : 'View acknowledgment record'
    : row.state === 'Disputed' ? 'View discrepancy' : 'Pending · View form and attachments';
  return <Link className="font-semibold text-violet-700 underline underline-offset-2 dark:text-violet-300"
    to={'/loan-acknowledgments/'+row.id}>{text}</Link>;
}
