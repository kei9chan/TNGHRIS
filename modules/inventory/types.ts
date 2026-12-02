export type InventoryItem = {code:string;name:string;uom:string;category:string;book:string;counted:string;cost:string;correction:string;reason:string;shortage?:number;overage?:number;confirmed?:number};
export type ChargeProposal = {employee_id:string;employee_name?:string;amount:string|number;basis:string;item_codes:string[]};
export type InventoryUnit = {id:string;name:string;upload:boolean;review:boolean;finance:boolean;bod:boolean;manage:boolean;finance_name:string|null;bod_name:string|null;routing_ready:boolean};
export type InventoryPerson = {id:string;name:string;code:string};
export type InventoryReport = {
 id:string;unit:string;reference:string;entity:string;location:string;period_start:string;period_end:string;count_date:string;due_date:string;
 owner_id:string;created_by:string;version:number;submission:number;status:'Draft'|'Submitted'|'Operations reviewed'|'Finance verified'|'Returned';
 charge_status:'Not proposed'|'Proposed'|'Awaiting Regine'|'Approved'|'Rejected';
 reported:number;corrections:number;confirmed:number;overages:number;proposed:number;company_absorbed:number;explanation:string;
 finance_id:string|null;finance_at:string|null;finance_reference:string|null;bod_id:string|null;bod_at:string|null;returned_reason:string|null;updated_at:string;
};
export type InventoryEvidence = {id:string;name:string;path:string;kind:'report'|'support';revision:number;bytes:number;created_at:string};
export type InventoryDetail = InventoryReport & {items:InventoryItem[];charges:ChargeProposal[];can_edit:boolean;can_review:boolean;can_finance:boolean;can_bod:boolean;evidence:InventoryEvidence[];history:{id:number;action:string;reason:string;at:string;actor:string;snapshot:InventoryReport|null}[]};
export type InventoryWorkspace = {actor:string;units:InventoryUnit[];reports:InventoryReport[];matching_count:number;people:InventoryPerson[];grants:{user_id:string;name:string}[]};
export type InventoryDraft = {id:string;unit:string;entity:string;location:string;period_start:string;period_end:string;count_date:string;due_date:string;explanation:string;company_absorbed:string;items:InventoryItem[];charges:ChargeProposal[]};

export type InventoryInboxReport=Pick<InventoryReport,'id'|'unit'|'location'|'period_start'|'period_end'|'status'|'charge_status'|'proposed'|'confirmed'|'updated_at'>&{unit_name:string};
