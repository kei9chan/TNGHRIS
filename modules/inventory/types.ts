export type InventoryItem = {code:string;name:string;uom:string;category:string;book:string;counted:string;cost:string;correction:string;reason:string;shortage?:number;overage?:number;confirmed?:number};
export type ChargeProposal = {employee_id:string;employee_name?:string;amount:string|number;basis:string;item_codes:string[]};
export type InventoryUnit = {operating?:boolean;id:string;name:string;upload:boolean;review:boolean;finance:boolean;bod:boolean;hr:boolean;case_manage:boolean;case_view:boolean;manage:boolean;finance_name:string|null;bod_name:string|null;hr_name:string|null;kay_name:string|null;routing_ready:boolean};
export type InventoryPerson = {id:string;name:string;code:string};
export type InventoryReport = {
 is_test?:boolean;
 id:string;unit:string;reference:string;entity:string;location:string;period_start:string;period_end:string;count_date:string;due_date:string;
 owner_id:string;created_by:string;version:number;submission:number;status:'Draft'|'Submitted'|'Operations reviewed'|'Finance verified'|'Returned';
 charge_status:'Not proposed'|'Proposed'|'Awaiting Regine'|'Awaiting HR'|'Awaiting final approvals'|'Approved'|'Rejected';
 reported:number;corrections:number;confirmed:number;overages:number;proposed:number;company_absorbed:number;explanation:string;
 hr_id:string|null;hr_at:string|null;kay_id:string|null;kay_at:string|null;finance_id:string|null;finance_at:string|null;finance_reference:string|null;bod_id:string|null;bod_at:string|null;returned_reason:string|null;updated_at:string;
};
export type InventoryEvidence = {id:string;name:string;path:string;kind:'report'|'support';revision:number;bytes:number;created_at:string};
export type InventoryDetail = InventoryReport & {can_allocate?:boolean;recommendation_charges?:ChargeProposal[];recommendation_company_absorbed?:number;allocation_submitted_by?:string|null;allocation_submitted_at?:string|null;allocation_submitted_name?:string|null;allocation_reason?:string|null;items:InventoryItem[];charges:ChargeProposal[];can_delete_test?:boolean;can_edit:boolean;can_review:boolean;can_finance:boolean;can_bod:boolean;can_hr:boolean;can_kay:boolean;can_regine:boolean;can_case_manage:boolean;evidence:InventoryEvidence[];history:{id:number;action:string;reason:string;at:string;actor:string;snapshot:InventoryReport|null}[]};
export type InventoryWorkspace = {can_test_upload?:boolean;actor:string;units:InventoryUnit[];reports:InventoryReport[];matching_count:number;people:InventoryPerson[];grants:{user_id:string;name:string}[]};
export type InventoryDraft = {is_test?:boolean;id:string;unit:string;entity:string;location:string;period_start:string;period_end:string;count_date:string;due_date:string;explanation:string;company_absorbed:string;items:InventoryItem[];charges:ChargeProposal[]};

export type InventoryInboxReport=Pick<InventoryReport,'id'|'unit'|'location'|'period_start'|'period_end'|'status'|'charge_status'|'proposed'|'confirmed'|'updated_at'>&{unit_name:string};

export type InventoryInboxCharge={id:string;unit:string;employee_name:string;record_number:string;balance:number;task:string};
