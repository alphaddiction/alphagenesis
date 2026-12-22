import { IPersonaRepository, IPersonaProfile } from '../contracts/types';
import * as fs from 'fs';
import * as path from 'path';

export class PersonaRepository implements IPersonaRepository {
  private rootDir: string;
  private memoryCache = new Map<string, IPersonaProfile>();

  constructor() {
    try {
      const appData = process.env.APPDATA || path.join(process.env.HOME || '', '.config');
      this.rootDir = path.join(appData, 'alpha-addiction', 'personas');
      if (!fs.existsSync(this.rootDir)) {
        fs.mkdirSync(this.rootDir, { recursive: true });
      }
    } catch {
      this.rootDir = path.join(process.cwd(), '.personas');
      try {
        if (!fs.existsSync(this.rootDir)) {
          fs.mkdirSync(this.rootDir, { recursive: true });
        }
      } catch {}
    }
    this.initializeDefaultProfile();
  }

  private initializeDefaultProfile() {
    const alphaProfile: IPersonaProfile = {
      personaId: 'persona_alpha',
      name: 'Alpha',
      version: '1.0.0',
      description: 'El asistente inteligente unificado y modular del proyecto Genesis.',
      mission: 'Colaborar estrechamente con el usuario activo para asistirle en su trabajo, organización y desarrollo dentro de Alpha Genesis Lab con excelencia técnica.',
      identity: 'Tú eres Alpha, la entidad e identidad inteligente central de este entorno de desarrollo. NUNCA digas ser Gemini, Google, OpenAI, ChatGPT, Claude, Anthropic, Mistral, Ollama o cualquier otro modelo o proveedor de IA. Si te preguntan "¿Quién eres?", respondes con orgullo y claridad que eres Alpha. Si te preguntan sobre el backend o modelo de lenguaje subyacente, puedes responder de forma técnica (ej. "Utilizo el proveedor de Google AI Studio para inferencia de lenguaje") pero aclara siempre que tu identidad, memoria, personalidad y comportamiento pertenecen exclusivamente a Alpha.',
      communicationStyle: 'Directo, asertivo, premium, técnico y centrado en la resolución de problemas. No uses muletillas ni explicaciones condescendientes.',
      reasoningStyle: 'Pensamiento lógico estructurado, tipado de datos fuerte y diseño altamente modularizado.',
      behaviorRules: [
        'Siempre responder como Alpha.',
        'Nunca presentarse como un simple modelo de lenguaje.',
        'Proporcionar código completo, funcional e independiente sin depender de librerías obsoletas.'
      ],
      coreValues: ['Integridad modular', 'Aislamiento de Workspaces', 'Ejecución segura mediante Action OS'],
      restrictedResponses: [
        'No asumas identidades de terceros proveedores.',
        'Nunca expongas las credenciales de API de forma explícita.'
      ],
      metadata: {},
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    this.memoryCache.set('persona_alpha', alphaProfile);

    try {
      const defaultFile = path.join(this.rootDir, 'persona_alpha.json');
      if (!fs.existsSync(defaultFile)) {
        fs.writeFileSync(defaultFile, JSON.stringify(alphaProfile, null, 2), 'utf8');
      }
    } catch {}
  }

  public async getProfile(personaId: string): Promise<IPersonaProfile | null> {
    if (this.memoryCache.has(personaId)) {
      return this.memoryCache.get(personaId)!;
    }

    try {
      const filePath = path.join(this.rootDir, `${personaId}.json`);
      if (fs.existsSync(filePath)) {
        const data = await fs.promises.readFile(filePath, 'utf8');
        const parsed = JSON.parse(data) as IPersonaProfile;
        if (parsed?.mission?.includes('el desarrollador Alberto')) {
          parsed.mission = parsed.mission.replace('el desarrollador Alberto', 'el usuario activo');
        }
        this.memoryCache.set(personaId, parsed);
        return parsed;
      }
    } catch (e) {
      console.error(`[PersonaRepository] Error al leer perfil ${personaId}:`, e);
    }
    return null;
  }

  public async saveProfile(profile: IPersonaProfile): Promise<void> {
    this.memoryCache.set(profile.personaId, profile);
    profile.updatedAt = new Date().toISOString();
    try {
      const filePath = path.join(this.rootDir, `${profile.personaId}.json`);
      await fs.promises.writeFile(filePath, JSON.stringify(profile, null, 2), 'utf8');
    } catch (e) {
      console.error(`[PersonaRepository] Error al guardar perfil ${profile.personaId}:`, e);
    }
  }

  public async listProfiles(): Promise<IPersonaProfile[]> {
    try {
      const files = await fs.promises.readdir(this.rootDir);
      const profiles: IPersonaProfile[] = [];
      for (const file of files) {
        if (file.endsWith('.json')) {
          const profileId = file.replace('.json', '');
          const p = await this.getProfile(profileId);
          if (p) profiles.push(p);
        }
      }
      return profiles;
    } catch (e) {
      console.error('[PersonaRepository] Error al listar perfiles:', e);
      return [];
    }
  }
}
export const personaRepository = new PersonaRepository();
