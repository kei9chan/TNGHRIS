import {theftReportPath} from '../../utils/theftClaim';
import type { OpsWorkspace } from './types';

export const operationsMainViews = ['Today', 'Progress', 'Tasks', 'Settings'];

// Use the same server-returned capabilities in the page and the app menu.
export function operationsToolViews(workspace: OpsWorkspace | null): string[] {
  if (!workspace) return [];
  const libraries = workspace.masterAdmin || workspace.units.some(unit => unit.edit || unit.assign);
  const team = workspace.units.some(unit => unit.manage || unit.assign) || workspace.assignments.some(a => a.assignee_id !== workspace.actor);
  return [
    ...(workspace.units.length ? ['Disposal Check'] : []),
    ...(libraries ? ['Task Library', 'Checklist Library'] : []),
    ...(workspace.masterAdmin || workspace.units.some(unit => unit.edit) ? ['Create Checklist'] : []),
    ...(workspace.units.some(unit => unit.assign) ? ['Assign Tasks'] : []),
    ...(libraries || team ? ['Scheduling'] : []),
    ...(workspace.units.some(unit => unit.manage && unit.edit && unit.assign) ? ['Events'] : []),
    ...(workspace.units.some(unit => unit.review) ? ['Review'] : []),
    ...(libraries || team ? ['Team Progress'] : []),
    'Maintenance', 'Coverage',
  ];
}

export const theftMenuLabel = 'Report Theft & Get a Reward';
export const rewardSettingsView = 'Theft reward settings';
export const bodInboxView = 'BOD Report Inbox';

export function canOpenGuestPulse(user?: {position?: string; role?: string; roles?: string[]} | null) {
  return user?.position?.trim().toLowerCase() === 'operations director' ||
    [user?.role,...(user?.roles || [])].some(role => ['Business Unit Manager','GeneralManager','Operations Director','Board of Director','Admin'].includes(String(role)));
}

export function workspaceLinks(pulse: boolean, inventory: boolean, unit = '', board = false) {
  return [
    {name:'Operations Station', path:'/operations', view:'Today'},
    {name:'Disposal Check', path:'/operations?view=Disposal%20Check', view:'Disposal Check'},
    board ? {name:theftMenuLabel,path:'/operations?view='+encodeURIComponent(rewardSettingsView),view:rewardSettingsView} : {name:theftMenuLabel, path:theftReportPath(unit), view:null},
    ...(pulse ? [{name:'Guest Pulse', path:'/operations?view=Guest%20Pulse', view:'Guest Pulse'}] : []),
    ...(inventory ? [{name:'Inventory Recon', path:'/operations?view=Inventory%20Recon', view:'Inventory Recon'}] : []),
  ];
}

export function workspaceSelected(path: string, pathname: string, search: string) {
  if (pathname !== '/operations') return false;
  const view = new URLSearchParams(search).get('view') || 'Today';
  if (path === '/operations') return ![rewardSettingsView,'Disposal Check','Guest Pulse','Inventory Recon'].includes(view);
  return path.startsWith('/operations?') && new URLSearchParams(path.split('?')[1]).get('view') === view;
}
