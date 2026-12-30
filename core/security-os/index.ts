import { BehaviorSecurityService } from './behavior-security-service';
import { DataSecurityService } from './data-security-service';
import { IdentitySecurityService } from './identity-security-service';

export * from './behavior-security';
export * from './data-security';
export * from './identity-security';
export * from './path-guard';
export * from './shell-policy';
export * from './policy-engine';
export * from './emergency-mode';
export * from './redteam-audit';
export * from './document-finder';
export * from './time-machine';
export * from './continuity-vault';
export * from './behavior-security-service';
export * from './data-security-service';
export * from './identity-security-service';

export const behaviorSecurityService = new BehaviorSecurityService();
export const dataSecurityService = new DataSecurityService();
export const identitySecurityService = new IdentitySecurityService();
