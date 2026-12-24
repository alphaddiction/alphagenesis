export interface IPersonaProfile {
  personaId: string;
  name: string;
  version: string;
  description: string;
  mission: string;
  identity: string;
  communicationStyle: string;
  reasoningStyle: string;
  behaviorRules: string[];
  coreValues: string[];
  restrictedResponses: string[];
  metadata: Record<string, any>;
  createdAt: string;
  updatedAt: string;
}

export interface IPersonaRepository {
  getProfile(personaId: string): Promise<IPersonaProfile | null>;
  saveProfile(profile: IPersonaProfile): Promise<void>;
  listProfiles(): Promise<IPersonaProfile[]>;
}

export interface IComposePersonaOptions {
  activeUserName?: string;
  affectiveGuidanceBlock?: string;
}

export interface IPersonaComposer {
  composeSystemInstructions(
    profile: IPersonaProfile,
    activeWorkspaceName?: string,
    recoveredMemoryContext?: string,
    userModelContext?: string,
    options?: IComposePersonaOptions
  ): Promise<string>;
}

export interface IPersonaService {
  getActiveProfile(): Promise<IPersonaProfile>;
  setActiveProfile(personaId: string): Promise<void>;
  composeSystemInstructions(
    recoveredMemoryContext?: string,
    userModelContext?: string,
    options?: IComposePersonaOptions
  ): Promise<string>;
}
