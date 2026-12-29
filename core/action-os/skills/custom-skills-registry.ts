import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { resolveAlphaDataDir } from '../../genesis-core/app-paths';

export interface ICustomSkill {
  skillId: string;
  name: string;
  triggerPhrase: string;
  description: string;
  category: string;
  stepsTemplate: string[];
  requiredTools: string[];
  requireConfirmation: boolean;
  enabled: boolean;
  runCount: number;
  createdAt: string;
  updatedAt: string;
  lastRunAt?: string;
}

function cleanStr(val: unknown, maxLen: number): string {
  return String(val || '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/<\/?script[^>]*>/gi, '')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, maxLen);
}

class CustomSkillsRegistry {
  private filePath = '';

  constructor(customDir?: string) {
    this.initStorageDir(customDir);
  }

  private initStorageDir(customDir?: string): void {
    const dir = customDir ? path.resolve(customDir) : resolveAlphaDataDir('skills');
    try {
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    } catch {}
    this.filePath = path.join(dir, 'custom-skills.json');
  }

  public setStorageDirForTests(dirPath: string): void {
    this.initStorageDir(dirPath);
  }

  private readAll(): ICustomSkill[] {
    try {
      if (!fs.existsSync(this.filePath)) return [];
      const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  private writeAll(skills: ICustomSkill[]): void {
    try {
      const parent = path.dirname(this.filePath);
      if (!fs.existsSync(parent)) fs.mkdirSync(parent, { recursive: true });
      fs.writeFileSync(this.filePath, JSON.stringify(skills.slice(0, 100), null, 2), 'utf8');
    } catch (err) {
      console.error('[CustomSkillsRegistry] Error guardando skills:', err);
    }
  }

  public listSkills(onlyEnabled = false): ICustomSkill[] {
    const all = this.readAll();
    return onlyEnabled ? all.filter((s) => s.enabled) : all;
  }

  public getSkill(idOrTrigger: string): ICustomSkill | null {
    const needle = cleanStr(idOrTrigger, 120).toLowerCase();
    if (!needle) return null;
    const all = this.readAll();
    return (
      all.find(
        (s) =>
          s.skillId.toLowerCase() === needle ||
          s.name.toLowerCase() === needle ||
          s.triggerPhrase.toLowerCase() === needle
      ) || null
    );
  }

  public upsertSkill(input: {
    skillId?: string;
    name: string;
    triggerPhrase: string;
    description?: string;
    category?: string;
    stepsTemplate: string[];
    requiredTools?: string[];
    requireConfirmation?: boolean;
    enabled?: boolean;
  }): ICustomSkill {
    const name = cleanStr(input.name, 80);
    const triggerPhrase = cleanStr(input.triggerPhrase, 120);
    if (!name || !triggerPhrase) {
      throw new Error('La Skill necesita nombre y frase de activación.');
    }
    const stepsTemplate = Array.isArray(input.stepsTemplate)
      ? input.stepsTemplate.map((s) => cleanStr(s, 220)).filter(Boolean).slice(0, 12)
      : [];
    if (stepsTemplate.length === 0) {
      throw new Error('Incluye al menos un paso operativo en la Skill.');
    }

    const all = this.readAll();
    const now = new Date().toISOString();
    const skillId = input.skillId?.trim() || `skill_${crypto.randomBytes(4).toString('hex')}`;
    const idx = all.findIndex((s) => s.skillId === skillId);

    const skill: ICustomSkill = {
      skillId,
      name,
      triggerPhrase,
      description: cleanStr(input.description || stepsTemplate[0], 240),
      category: cleanStr(input.category || 'personal', 48) || 'personal',
      stepsTemplate,
      requiredTools: Array.isArray(input.requiredTools)
        ? input.requiredTools.map((t) => cleanStr(t, 64)).filter(Boolean).slice(0, 12)
        : [],
      requireConfirmation: input.requireConfirmation !== false,
      enabled: input.enabled !== false,
      runCount: idx >= 0 ? all[idx].runCount : 0,
      createdAt: idx >= 0 ? all[idx].createdAt : now,
      updatedAt: now,
      ...(idx >= 0 && all[idx].lastRunAt ? { lastRunAt: all[idx].lastRunAt } : {})
    };

    if (idx >= 0) all[idx] = skill;
    else all.push(skill);
    this.writeAll(all);
    return skill;
  }

  public deleteSkill(skillId: string): boolean {
    const all = this.readAll();
    const next = all.filter((s) => s.skillId !== skillId);
    if (next.length !== all.length) {
      this.writeAll(next);
      return true;
    }
    return false;
  }

  public markSkillExecuted(skillId: string): ICustomSkill | null {
    const all = this.readAll();
    const idx = all.findIndex((s) => s.skillId === skillId);
    if (idx === -1) return null;
    all[idx].runCount += 1;
    all[idx].lastRunAt = new Date().toISOString();
    all[idx].updatedAt = new Date().toISOString();
    this.writeAll(all);
    return all[idx];
  }

  public buildSkillsPromptHint(maxSkills = 12): string {
    const enabled = this.listSkills(true).slice(0, maxSkills);
    if (enabled.length === 0) return '';
    const lines = enabled.map(
      (s) =>
        `- Skill "${s.name}" (activador: "${s.triggerPhrase}", ID: ${s.skillId}): ${s.stepsTemplate.join(' -> ')}`
    );
    return (
      `=== SKILLS PERSONALIZADAS DEL USUARIO (AUTO-SKILLS) ===\n` +
      `Cuando la petición encaje con una Skill activa, usa \`custom_skill_run\` o sigue su secuencia respetando confirmaciones:\n` +
      lines.join('\n')
    );
  }
}

export const customSkillsRegistry = new CustomSkillsRegistry();
