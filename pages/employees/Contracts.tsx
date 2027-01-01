// Phase E: mockDataCompat removed from Contracts
import React, { useState, useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
const DocumentCenter = React.lazy(() => import('../../modules/documents/DocumentCenter'));
import Card from '../../components/ui/Card';
import Button from '../../components/ui/Button';
import { useAuth } from '../../hooks/useAuth';
import { Role, ContractTemplate, Envelope, EnvelopeStatus, RoutingStep, RoutingStepStatus, EnvelopeEvent, EnvelopeEventType, Permission, NotificationType } from '../../types';
import TemplateList from '../../components/contracts/TemplateList';
import TemplateDrawer from '../../components/contracts/TemplateDrawer';
import EnvelopeList from '../../components/contracts/EnvelopeList';
import EnvelopeCreationDrawer from '../../components/contracts/EnvelopeCreationDrawer';
import Input from '../../components/ui/Input';
import { usePermissions } from '../../hooks/usePermissions';
import EditableDescription from '../../components/ui/EditableDescription';
import { supabase } from '../../services/supabaseClient';
import { formatEmployeeName } from '../../services/formatEmployeeName';

type ContractTemplateRow = {
  id: string;
  title: string;
  description?: string | null;
  owning_business_unit_id?: string | null;
  is_default: boolean;
  logo_url?: string | null;
  logo_position?: string | null;
  logo_max_width?: number | null;
  document_settings?: any | null;
  body: string;
  sections: any[] | null;
  footer?: string | null;
  company_signatory?: any | null;
  employee_signatory?: any | null;
  witnesses?: any[] | null;
  acknowledgment_body?: string | null;
  acknowledgment_parties?: any[] | null;
  active_version?: number | null;
  versions?: any[] | null;
  created_at?: string;
  updated_at?: string;
};

type EnvelopeRow = {
  id: string;
  template_id: string | null;
  template_title: string | null;
  employee_id: string;
  employee_name: string;
  title: string;
  routing_steps: any[] | null;
  due_date: string | null;
  status: string;
  created_by_user_id: string;
  created_at?: string;
  events?: any[] | null;
  content_snapshot?: Partial<ContractTemplate> | null;
  attachments?: any[] | null;
};


const Contracts: React.FC = () => {
  const [params] = useSearchParams();
  const requested = params.get('tab');
  const [privateAccess, setPrivateAccess] = useState<string>();
  const { user } = useAuth();
  const { can } = usePermissions();

  const [templates, setTemplates] = useState<ContractTemplate[]>([]);
  const [isTemplateDrawerOpen, setIsTemplateDrawerOpen] = useState(false);
  const [selectedTemplate, setSelectedTemplate] = useState<Partial<ContractTemplate> | null>(null);
  
  const [envelopes, setEnvelopes] = useState<Envelope[]>([]);
  const [employees, setEmployees] = useState<any[]>([]);
  const [isEnvelopeDrawerOpen, setIsEnvelopeDrawerOpen] = useState(false);
  const [selectedEnvelope, setSelectedEnvelope] = useState<Envelope | null>(null);
  const [searchTerm, setSearchTerm] = useState('');

  const canManage = can('Employees', Permission.Edit);
  const hasPrivateAccess = !!user?.id && privateAccess === user.id;
  const activeTab = requested === 'documents' ? 'private' : requested === 'templates' && canManage ? 'templates' : 'documents';
  React.useEffect(() => {
    let active = true;
    if (user?.id) void (async () => {
      try {
        const { data, error } = await supabase.rpc('doc_signing', { action: 'access', args: {} });
        if (active) setPrivateAccess(!error && data === true ? user.id : '');
      } catch { if (active) setPrivateAccess(''); }
    })();
    return () => { active = false; };
  }, [user?.id]);
  const canViewAll = user?.role === Role.Admin;

  // Load employees for envelope creation
  React.useEffect(() => {
    if (activeTab === 'private') return;
    const loadEmployees = async () => {
      try {
        const { data, error } = await supabase.rpc('get_accessible_hris_users');
        if (error) throw error;
        if (data) {
          const mapped = data.map((u: any) => ({
            id: u.id,
            name: formatEmployeeName(u.full_name || ''),
            email: u.email || '',
            role: (u.role as Role) || Role.Employee,
            status: u.status || 'Active',
            reportsTo: u.reports_to || undefined,
            position: u.position || '',
            businessUnit: u.business_unit || '',
          }));
          setEmployees(mapped);
        } else {
          setEmployees([]);
        }
      } catch (err) {
        console.error('Failed to load employees for envelopes', err);
        setEmployees([]);
      }
    };
    loadEmployees();
  }, [activeTab === 'private', user?.id]);

  // Load contract templates from Supabase
  React.useEffect(() => {
    if (activeTab === 'private') return;
    const loadTemplates = async () => {
      try {
        const { data, error } = await supabase
          .from('contract_templates')
          .select('*')
          .order('created_at', { ascending: false });
        if (error) throw error;
        setTemplates((data as ContractTemplateRow[]).map(mapTemplateRow));
      } catch (err) {
        console.error('Failed to load contract templates', err);
        setTemplates([]);
      }
    };
    loadTemplates();
  }, [activeTab === 'private', user?.id]);

  // Load envelopes from Supabase so we no longer show mock data
  React.useEffect(() => {
    if (activeTab === 'private') return;
    const loadEnvelopes = async () => {
      try {
        const { data, error } = await supabase
          .from('envelopes')
          .select('*')
          .order('created_at', { ascending: false });
        if (error) throw error;
        if (data) {
          const mapped = (data as EnvelopeRow[]).map(mapEnvelopeRow);
          setEnvelopes(mapped);
        } else {
          setEnvelopes([]);
        }
      } catch (err) {
        console.error('Failed to load envelopes', err);
        setEnvelopes([]);
      }
    };
    loadEnvelopes();
  }, [activeTab === 'private', user?.id]);

  const resolvedUserId = useMemo(() => {
    if (!user) return null;
    if (employees.some(emp => emp.id === user.id)) return user.id;
    if (user.email) {
      const match = employees.find(emp => emp.email?.toLowerCase() === user.email?.toLowerCase());
      if (match?.id) return match.id;
    }
    return user.id;
  }, [user, employees]);

  const filteredEnvelopes = useMemo(() => {
    if (!user || !resolvedUserId) return [];
    const teamIds = new Set(
      employees
        .filter(emp => emp.reportsTo && emp.reportsTo === resolvedUserId)
        .map(emp => emp.id)
    );
    const visibleEnvelopes = canViewAll
      ? envelopes
      : envelopes.filter(env => {
          const isInvolved =
            env.employeeId === resolvedUserId ||
            env.createdByUserId === resolvedUserId ||
            (env.routingSteps || []).some(step => step.userId === resolvedUserId);
          if (isInvolved) return true;
          return teamIds.has(env.employeeId);
        });
    if (!searchTerm) {
        return visibleEnvelopes;
    }
    const lowercasedTerm = searchTerm.toLowerCase();
    return visibleEnvelopes.filter(env => 
        env.employeeName.toLowerCase().includes(lowercasedTerm) ||
        env.title.toLowerCase().includes(lowercasedTerm) ||
        env.status.toLowerCase().includes(lowercasedTerm)
    );
  }, [envelopes, searchTerm, user, resolvedUserId, canViewAll, employees]);

  const tabClass = (tabName: 'documents' | 'templates' | 'private') =>
    `px-4 py-2 text-sm font-medium transition-colors ${
      activeTab === tabName
        ? 'border-b-2 border-indigo-500 text-indigo-600 dark:text-indigo-400'
        : 'border-b-2 border-transparent text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200'
    }`;

  const mapTemplateRow = (row: ContractTemplateRow): ContractTemplate => ({
    id: row.id,
    title: row.title,
    description: row.description || '',
    owningBusinessUnitId: row.owning_business_unit_id || '',
    isDefault: row.is_default,
    logoUrl: row.logo_url || undefined,
    logoPosition: (row.logo_position as any) || 'left',
    logoMaxWidth: row.logo_max_width || undefined,
    documentSettings: row.document_settings || undefined,
    body: row.body || '',
    sections: Array.isArray(row.sections) ? row.sections : [],
    footer: row.footer || '',
    companySignatory: row.company_signatory || {},
    employeeSignatory: row.employee_signatory || {},
    witnesses: Array.isArray(row.witnesses) ? row.witnesses : [],
    acknowledgmentBody: row.acknowledgment_body || '',
    acknowledgmentParties: Array.isArray(row.acknowledgment_parties)
      ? row.acknowledgment_parties
      : [],
    activeVersion: row.active_version || undefined,
    versions: Array.isArray(row.versions) ? row.versions : [],
  });
    
  const mapEnvelopeStatus = (status: string): EnvelopeStatus => {
    switch (status) {
      case 'PendingApproval':
      case 'Pending Approval':
        return EnvelopeStatus.PendingApproval;
      case 'OutForSignature':
      case 'Out for Signature':
        return EnvelopeStatus.OutForSignature;
      case 'Declined':
        return EnvelopeStatus.Declined;
      case 'Voided':
        return EnvelopeStatus.Voided;
      case 'Completed':
        return EnvelopeStatus.Completed;
      case 'Draft':
        return EnvelopeStatus.Draft;
      default:
        return status as EnvelopeStatus;
    }
  };

  const mapEnvelopeRow = (row: EnvelopeRow): Envelope => ({
    id: row.id,
    templateId: row.template_id || '',
    templateTitle: row.template_title || '',
    employeeId: row.employee_id,
    employeeName: row.employee_name,
    title: row.title,
    routingSteps: Array.isArray(row.routing_steps) ? row.routing_steps : [],
    dueDate: row.due_date ? new Date(row.due_date) : new Date(),
    status: mapEnvelopeStatus(row.status),
    createdByUserId: row.created_by_user_id,
    createdAt: row.created_at ? new Date(row.created_at) : new Date(),
    events: Array.isArray(row.events)
      ? row.events.map(ev => ({ ...ev, timestamp: new Date(ev.timestamp) }))
      : [],
    contentSnapshot: row.content_snapshot || undefined,
    attachments: Array.isArray(row.attachments)
      ? row.attachments.map((attachment: any) => ({
          ...attachment,
          uploadedAt: attachment?.uploadedAt ? new Date(attachment.uploadedAt) : new Date(),
        }))
      : [],
  });


  const handleOpenTemplateDrawer = (template: ContractTemplate | null) => {
    setSelectedTemplate(template);
    setIsTemplateDrawerOpen(true);
  };

  const handleSaveTemplate = (templateData: Partial<ContractTemplate>) => {
    const persistTemplate = async () => {
      const owningBuId =
        isUuid(templateData.owningBusinessUnitId || null)
          ? templateData.owningBusinessUnitId
          : null;

      const payload = {
        title: templateData.title,
        description: templateData.description || '',
        owning_business_unit_id: owningBuId,
        is_default: templateData.isDefault || false,
        logo_url: templateData.logoUrl || null,
        logo_position: templateData.logoPosition || 'left',
        logo_max_width: templateData.logoMaxWidth || null,
        document_settings: templateData.documentSettings || {},
        body: templateData.body || '',
        sections: templateData.sections || [],
        footer: templateData.footer || '',
        company_signatory: templateData.companySignatory || {},
        employee_signatory: templateData.employeeSignatory || {},
        witnesses: templateData.witnesses || [],
        acknowledgment_body: templateData.acknowledgmentBody || '',
        acknowledgment_parties: templateData.acknowledgmentParties || [],
        active_version: templateData.activeVersion || null,
        versions: templateData.versions || [],
      };

      const isEdit = !!templateData.id;
      const { data, error } = isEdit
        ? await supabase
            .from('contract_templates')
            .update({ ...payload, updated_at: new Date().toISOString() })
            .eq('id', templateData.id)
            .select('*')
            .single()
        : await supabase
            .from('contract_templates')
            .insert(payload)
            .select('*')
            .single();

      if (error) throw error;
      const mapped = mapTemplateRow(data as ContractTemplateRow);
      setTemplates(prev => {
        if (isEdit) {
          return prev.map(t => (t.id === mapped.id ? mapped : t));
        }
        return [mapped, ...prev];
      });
    };

    persistTemplate()
      .catch(err => {
        console.error('Failed to save template', err);
        alert('Failed to save template. Please try again.');
      })
      .finally(() => {
        setIsTemplateDrawerOpen(false);
        setSelectedTemplate(null);
      });
  };
  
  const handleOpenEnvelopeDrawer = (envelope?: Envelope | null) => {
    setSelectedEnvelope(envelope || null);
    setIsEnvelopeDrawerOpen(true);
  };

  const isUuid = (value?: string | null) => {
    if (!value) return false;
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
  };

  const handleSaveEnvelope = async (envelopeToSave: Partial<Envelope>, send: boolean) => {
      if (!user || !envelopeToSave.routingSteps || !envelopeToSave.templateId || !envelopeToSave.employeeId) return;

      const template = templates.find(t => t.id === envelopeToSave.templateId);
      const employee = employees.find(u => u.id === envelopeToSave.employeeId);

      if (!employee || !template) return;

      const isEdit = !!envelopeToSave.id;
      const existing = isEdit ? envelopes.find(e => e.id === envelopeToSave.id) : null;
      let initialStatus = existing?.status || EnvelopeStatus.Draft;
      if (send && (!existing || existing.status === EnvelopeStatus.Draft)) {
          const firstStep = envelopeToSave.routingSteps[0];
          initialStatus = firstStep.role === 'Approver' ? EnvelopeStatus.PendingApproval : EnvelopeStatus.OutForSignature;
      }

      const events: EnvelopeEvent[] = [
        { timestamp: new Date(), type: EnvelopeEventType.Created, userName: user.name },
        ...(send ? [{ timestamp: new Date(), type: EnvelopeEventType.Sent, userName: user.name, details: `Status set to ${initialStatus}` }] : [])
      ];

      const templateIdForDb = isUuid(template?.id || null) ? template?.id : null;
      const templateTitleForDb = template?.title || envelopeToSave.templateId;

      try {
        const payload = {
          template_id: templateIdForDb,
          template_title: templateTitleForDb,
          employee_id: employee.id,
          employee_name: employee.name,
          title: `Contract for ${employee.name}`,
          routing_steps: envelopeToSave.routingSteps,
          due_date: envelopeToSave.dueDate ? envelopeToSave.dueDate.toISOString().split('T')[0] : null,
          status: initialStatus,
          created_by_user_id: existing?.createdByUserId || user.id,
          events: (existing?.events?.length ? existing.events : events).map(ev => ({ ...ev, timestamp: new Date(ev.timestamp).toISOString() })),
          content_snapshot: envelopeToSave.contentSnapshot || null,
          attachments: (envelopeToSave.attachments || []).map(attachment => ({
            ...attachment,
            uploadedAt: new Date(attachment.uploadedAt).toISOString(),
          })),
        };
        const { data, error } = isEdit
          ? await supabase
              .from('envelopes')
              .update(payload)
              .eq('id', envelopeToSave.id)
              .select()
              .single()
          : await supabase
              .from('envelopes')
              .insert(payload)
              .select()
              .single();

        if (error) throw error;

        const newEnvelope: Envelope = {
          id: data.id,
          templateId: data.template_id || envelopeToSave.templateId || '',
          templateTitle: data.template_title,
          employeeId: data.employee_id,
          employeeName: data.employee_name,
          title: data.title,
          routingSteps: data.routing_steps || [],
          dueDate: data.due_date ? new Date(data.due_date) : new Date(),
          status: data.status as EnvelopeStatus,
          createdByUserId: data.created_by_user_id,
          createdAt: data.created_at ? new Date(data.created_at) : new Date(),
          events: data.events || [],
          contentSnapshot: data.content_snapshot || undefined,
          attachments: Array.isArray(data.attachments)
            ? data.attachments.map((attachment: any) => ({
                ...attachment,
                uploadedAt: attachment?.uploadedAt ? new Date(attachment.uploadedAt) : new Date(),
              }))
            : [],
        };

        if (!isEdit && send) {
          const createdAt = new Date();
          const baseLink = `/employees/contracts/${newEnvelope.id}`;
          const link = baseLink;
          const approvalIds = new Set(
            (newEnvelope.routingSteps || [])
              .filter(step => step.role === 'Approver' && step.userId)
              .map(step => step.userId)
          );

          const recipientRows = await supabase
            .rpc('get_accessible_hris_users')
            .in('id', [newEnvelope.employeeId, ...Array.from(approvalIds)]);
          const idToRow = new Map(
            ((recipientRows.data || []) as any[]).map((row: any) => [row.id, row])
          );
          const notificationRows: any[] = [];
          const pushNotificationFor = (
            targetId: string,
            type: NotificationType,
            message: string,
            linkOverride?: string
          ) => {
            notificationRows.push({
              id: typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${targetId}`,
              user_id: targetId,
              type,
              title: 'Contract Update',
              message,
              link: linkOverride || link,
              is_read: false,
              created_at: createdAt.toISOString(),
              related_entity_id: newEnvelope.id,
            });
          };

          const addTargets = (userId: string) => {
            const targets = new Set<string>();
            targets.add(userId);
            const row = idToRow.get(userId);
            if (row?.auth_user_id) targets.add(row.auth_user_id);
            return targets;
          };

          addTargets(newEnvelope.employeeId).forEach(targetId => {
            pushNotificationFor(
              targetId,
              NotificationType.CONTRACT_SIGNATURE_REQUEST,
              `Contract "${newEnvelope.title}" is ready for your signature.`,
              `${baseLink}?action=sign`
            );
          });

          approvalIds.forEach(approverId => {
            if (approverId === newEnvelope.employeeId) return;
            addTargets(approverId).forEach(targetId => {
              pushNotificationFor(
                targetId,
                NotificationType.CONTRACT_APPROVAL_REQUEST,
                `Approval required for "${newEnvelope.title}" for ${newEnvelope.employeeName}.`,
                `${baseLink}?action=approve`
              );
            });
          });

          if (notificationRows.length > 0) {
             supabase.from('notifications').insert(notificationRows).then();
          }
        }

        setEnvelopes(prev => {
          if (isEdit) {
            return prev.map(env => (env.id === newEnvelope.id ? newEnvelope : env));
          }
          return [newEnvelope, ...prev];
        });
      } catch (err) {
        console.error('Failed to save envelope', err);
        const message = (err as any)?.message || 'Failed to save envelope. Please try again.';
        alert(message);
      } finally {
        setIsEnvelopeDrawerOpen(false);
        setSelectedEnvelope(null);
      }
  };

  const handleDeleteEnvelope = async (envelope: Envelope) => {
    if (!window.confirm('Delete this request? This cannot be undone.')) return;
    try {
      const { error } = await supabase.from('envelopes').delete().eq('id', envelope.id);
      if (error) throw error;
      setEnvelopes(prev => prev.filter(env => env.id !== envelope.id));
    } catch (err) {
      console.error('Failed to delete envelope', err);
      alert('Failed to delete request. Please try again.');
    }
  };

  const handleWithdrawEnvelope = async (envelope: Envelope) => {
    if (!user) return;
    if (!window.confirm('Withdraw this request?')) return;
    try {
      const nextEvents = [
        ...(envelope.events || []),
        { timestamp: new Date(), type: EnvelopeEventType.Voided, userName: user.name, details: 'Request withdrawn by requester.' },
      ];
      const { data, error } = await supabase
        .from('envelopes')
        .update({
          status: EnvelopeStatus.Voided,
          events: nextEvents.map(ev => ({ ...ev, timestamp: new Date(ev.timestamp).toISOString() })),
        })
        .eq('id', envelope.id)
        .select()
        .single();
      if (error) throw error;
      setEnvelopes(prev => prev.map(env => (env.id === envelope.id ? mapEnvelopeRow(data as EnvelopeRow) : env)));
    } catch (err) {
      console.error('Failed to withdraw envelope', err);
      alert('Failed to withdraw request. Please try again.');
    }
  };


  return (
    <div className="space-y-6">
      <h1 className="text-3xl font-bold text-gray-900 dark:text-white">Employee Correspondence</h1>
      {(canManage || hasPrivateAccess || activeTab === 'private') && (
        <nav aria-label="Employee Correspondence" className="flex flex-wrap gap-1 border-b border-gray-200 dark:border-slate-700">
          <Link aria-current={activeTab==='documents'?'page':undefined} className={tabClass('documents')} to="/employees/contracts">Contracts &amp; requests</Link>
          {hasPrivateAccess && <Link aria-current={activeTab==='private'?'page':undefined} className={tabClass('private')} to="/employees/contracts?tab=documents">Documents &amp; Signatures</Link>}
          {canManage && <Link aria-current={activeTab==='templates'?'page':undefined} className={tabClass('templates')} to="/employees/contracts?tab=templates">Contract templates</Link>}
        </nav>
      )}
      {activeTab === 'private' && (hasPrivateAccess
        ? <React.Suspense fallback={<p>Opening private documents…</p>}><DocumentCenter /></React.Suspense>
        : <p role="status">{privateAccess===undefined?'Checking document access…':'Private documents require authorized HR or board access.'}</p>)}
      {activeTab === 'documents' && <EditableDescription descriptionKey="contractsDesc" />}
      {activeTab === 'documents' && hasPrivateAccess && <p className="text-sm text-gray-600 dark:text-slate-300">
        Continue existing contracts here. For new agreements and notices, use{' '}
        <Link className="font-semibold underline" to="/employees/contracts?tab=documents">Documents &amp; Signatures</Link>.
      </p>}

      {activeTab === 'documents' && (
        <Card>
            <div className="p-4 border-b border-gray-200 dark:border-gray-700 flex flex-col md:flex-row justify-between md:items-center gap-4">
                <div className="flex-grow">
                    <Input
                        label="Search Documents"
                        id="doc-search"
                        placeholder="Search by recipient, title, or status..."
                        value={searchTerm}
                        onChange={e => setSearchTerm(e.target.value)}
                    />
                </div>
                {canManage && (
                    <div className="flex-shrink-0 self-end md:self-center">
                        {hasPrivateAccess ? <Link className="inline-flex rounded-lg bg-teal-700 px-4 py-2 font-semibold text-white" to="/employees/contracts?tab=documents&new=contract">New employment contract</Link> : <span className="text-sm">New agreements require Documents &amp; Signatures access.</span>}
                    </div>
                )}
            </div>
           <EnvelopeList
              envelopes={filteredEnvelopes}
              currentUserId={resolvedUserId}
              onEdit={handleOpenEnvelopeDrawer}
              onDelete={handleDeleteEnvelope}
              onWithdraw={handleWithdrawEnvelope}
            />
        </Card>
      )}

      {activeTab === 'templates' && canManage && (
        <Card>
            <div className="p-4 border-b border-gray-200 dark:border-gray-700 flex justify-between items-center">
                <h2 className="text-lg font-semibold">Contract Templates</h2>
                <Button onClick={() => handleOpenTemplateDrawer(null)}>Create New Template</Button>
            </div>
           <TemplateList templates={templates} onEdit={handleOpenTemplateDrawer} />
        </Card>
      )}

      {activeTab === 'templates' && isTemplateDrawerOpen && canManage && (
        <TemplateDrawer
            isOpen={isTemplateDrawerOpen}
            onClose={() => setIsTemplateDrawerOpen(false)}
            template={selectedTemplate}
            onSave={handleSaveTemplate}
        />
      )}

      {activeTab === 'documents' && isEnvelopeDrawerOpen && (canManage || !!selectedEnvelope) && (
          <EnvelopeCreationDrawer
            isOpen={isEnvelopeDrawerOpen}
            onClose={() => setIsEnvelopeDrawerOpen(false)}
            onSave={handleSaveEnvelope}
            employees={employees}
            templates={templates}
            envelope={selectedEnvelope}
          />
      )}
    </div>
  );
};

export default Contracts;
