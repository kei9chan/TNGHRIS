import { PANRole, PANStepStatus } from '../types';

type RouteStep = { userId?: string; role?: string; status?: string; timestamp?: Date | string };

export function panBoardVotes(steps: RouteStep[]): number {
  return new Set(steps
    .filter(step => step.role === PANRole.BOD && step.status === PANStepStatus.Approved && step.timestamp && step.userId)
    .map(step => step.userId)).size;
}
