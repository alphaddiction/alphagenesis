import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { resolveAlphaDataDir } from '../genesis-core/app-paths';

export type AcademyRuleStatus = 'pending' | 'approved' | 'rejected';
export type AcademyRuleSource = 'manual' | 'conversation' | 'import';

export interface IAcademyCourse {
  courseId: string;
  title: string;
  category: string;
  description: string;
  createdAt: string;
  updatedAt: string;
}

export interface IAcademyRule {
  ruleId: string;
  courseId: string;
  title: string;
  content: string;
  sourceType: AcademyRuleSource;
  status: AcademyRuleStatus;
  tags: string[];
  triggerPhrase?: string;
  confidence?: number;
  createdAt: string;
  updatedAt: string;
  approvedAt?: string;
}

interface IAcademyStoreFile {
  courses: IAcademyCourse[];
  rules: IAcademyRule[];
}

const DEFAULT_COURSE_ID = 'course_empresa_general';

function createDefaultStoreData(): IAcademyStoreFile {
  const now = new Date().toISOString();
  return {
    courses: [
      {
        courseId: DEFAULT_COURSE_ID,
        title: 'Reglas de Negocio y Operativa',
        category: 'empresa',
        description: 'Normas aprobadas por el propietario que Alpha sigue en presupuestos, respuestas y flujos.',
        createdAt: now,
        updatedAt: now
      }
    ],
    rules: []
  };
}

function normalizeSentence(input: string): string {
  return String(input || '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/<\/?script[^>]*>/gi, '')
    .trim()
    .replace(/\s+/g, ' ');
}

export interface IDetectedTeachingCandidate {
  title: string;
  content: string;
  tags: string[];
  confidence: number;
}

const TEACHING_PATTERNS: ReadonlyArray<{
  regex: RegExp;
  tag: string;
  confidence: number;
}> = [
  {
    regex: /\b(?:recuerda\s+que|ten\s+en\s+cuenta\s+que|regla\s+de\s+empresa\s*:|apunta\s+como\s+regla|a\s+partir\s+de\s+ahora|siempre\s+que)\b\s*(.{12,240})/i,
    tag: 'regla_operativa',
    confidence: 0.9
  },
  {
    regex: /\b(?:mi\s+tarifa\s+es|nuestro\s+margen\s+m[ií]nimo|el\s+iva\s+aplicable|condiciones\s+de\s+pago)\b\s*(.{6,220})/i,
    tag: 'precios_y_finanzas',
    confidence: 0.88
  },
  {
    regex: /\b(?:nunca\s+digas|evita\s+decir|no\s+uses|no\s+env[ií]es)\b\s*(.{8,200})/i,
    tag: 'estilo_y_limites',
    confidence: 0.85
  }
];

/**
 * Detector ligero de enseñanzas del usuario durante el chat para sugerir entradas pendientes
 * en la bandeja de revisión de Alpha Academy (nunca auto-aprueba sin supervisión).
 */
export function detectTeachingCandidate(message: string): IDetectedTeachingCandidate | null {
  const clean = normalizeSentence(message);
  if (clean.length < 18 || clean.length > 600) return null;

  for (const item of TEACHING_PATTERNS) {
    const m = clean.match(item.regex);
    if (m && m[1]) {
      const ruleBody = normalizeSentence(clean).slice(0, 260);
      const shortTitle = normalizeSentence(m[1]).slice(0, 68);
      return {
        title: shortTitle.length >= 10 ? shortTitle : 'Preferencia detectada en conversación',
        content: ruleBody,
        tags: [item.tag],
        confidence: item.confidence
      };
    }
  }
  return null;
}

class AcademyStore {
  private filePath = '';

  constructor(customDir?: string) {
    this.initStorageDir(customDir);
  }

  private initStorageDir(customDir?: string): void {
    const dir = customDir ? path.resolve(customDir) : resolveAlphaDataDir('academy');
    try {
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
    } catch {}
    this.filePath = path.join(dir, 'academy-rules.json');
  }

  public setStorageDirForTests(dirPath: string): void {
    this.initStorageDir(dirPath);
  }

  private readStore(): IAcademyStoreFile {
    try {
      if (!fs.existsSync(this.filePath)) {
        const init = createDefaultStoreData();
        this.writeStore(init);
        return init;
      }
      const raw = fs.readFileSync(this.filePath, 'utf8');
      const parsed = JSON.parse(raw);
      const courses = Array.isArray(parsed?.courses) ? parsed.courses : [];
      const rules = Array.isArray(parsed?.rules) ? parsed.rules : [];
      if (courses.length === 0) {
        return { courses: createDefaultStoreData().courses, rules };
      }
      return { courses, rules };
    } catch {
      return createDefaultStoreData();
    }
  }

  private writeStore(data: IAcademyStoreFile): void {
    try {
      const parent = path.dirname(this.filePath);
      if (!fs.existsSync(parent)) fs.mkdirSync(parent, { recursive: true });
      fs.writeFileSync(this.filePath, JSON.stringify(data, null, 2), 'utf8');
    } catch (err) {
      console.error('[AcademyStore] Error guardando base Academy:', err);
    }
  }

  public listCourses(): IAcademyCourse[] {
    return this.readStore().courses;
  }

  public upsertCourse(input: {
    courseId?: string;
    title: string;
    category?: string;
    description?: string;
  }): IAcademyCourse {
    const title = normalizeSentence(input.title).slice(0, 100);
    if (!title) throw new Error('El título del curso es obligatorio.');

    const store = this.readStore();
    const now = new Date().toISOString();
    const courseId = input.courseId?.trim() || `course_${crypto.randomBytes(4).toString('hex')}`;
    const existingIdx = store.courses.findIndex((c) => c.courseId === courseId);

    const nextCourse: IAcademyCourse = {
      courseId,
      title,
      category: normalizeSentence(input.category || 'general').slice(0, 48) || 'general',
      description: normalizeSentence(input.description || '').slice(0, 260),
      createdAt: existingIdx >= 0 ? store.courses[existingIdx].createdAt : now,
      updatedAt: now
    };

    if (existingIdx >= 0) {
      store.courses[existingIdx] = nextCourse;
    } else {
      store.courses.push(nextCourse);
    }
    this.writeStore(store);
    return nextCourse;
  }

  public listRules(filter?: {
    status?: AcademyRuleStatus | 'all';
    courseId?: string;
  }): IAcademyRule[] {
    const rules = this.readStore().rules;
    return rules
      .filter((r) => {
        if (filter?.status && filter.status !== 'all' && r.status !== filter.status) {
          return false;
        }
        if (filter?.courseId && r.courseId !== filter.courseId) {
          return false;
        }
        return true;
      })
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  public addRule(input: {
    courseId?: string;
    title: string;
    content: string;
    sourceType?: AcademyRuleSource;
    status?: AcademyRuleStatus;
    tags?: string[];
    triggerPhrase?: string;
    confidence?: number;
  }): IAcademyRule {
    const title = normalizeSentence(input.title).slice(0, 120);
    const content = normalizeSentence(input.content).slice(0, 1200);
    if (!title || !content) {
      throw new Error('La regla necesita título y contenido válido.');
    }

    const store = this.readStore();
    const targetCourseId =
      input.courseId && store.courses.some((c) => c.courseId === input.courseId)
        ? input.courseId
        : store.courses[0].courseId;

    // Evitar duplicados exactos o casi exactos en bandeja
    const duplicate = store.rules.find(
      (r) =>
        r.status !== 'rejected' &&
        r.content.toLowerCase() === content.toLowerCase()
    );
    if (duplicate) {
      return duplicate;
    }

    const now = new Date().toISOString();
    const status: AcademyRuleStatus = input.status || 'pending';
    const rule: IAcademyRule = {
      ruleId: `rule_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      courseId: targetCourseId,
      title,
      content,
      sourceType: input.sourceType || 'manual',
      status,
      tags: Array.isArray(input.tags)
        ? input.tags.map((t) => normalizeSentence(t).slice(0, 32)).filter(Boolean).slice(0, 6)
        : [],
      ...(input.triggerPhrase ? { triggerPhrase: normalizeSentence(input.triggerPhrase).slice(0, 100) } : {}),
      ...(typeof input.confidence === 'number' ? { confidence: input.confidence } : {}),
      createdAt: now,
      updatedAt: now,
      ...(status === 'approved' ? { approvedAt: now } : {})
    };

    store.rules.push(rule);
    this.writeStore(store);
    return rule;
  }

  public reviewRule(
    ruleId: string,
    decision: 'approve' | 'reject' | 'edit',
    patch?: { title?: string; content?: string; courseId?: string; approveAfterEdit?: boolean }
  ): IAcademyRule {
    const store = this.readStore();
    const idx = store.rules.findIndex((r) => r.ruleId === String(ruleId || '').trim());
    if (idx === -1) {
      throw new Error(`Regla "${ruleId}" no encontrada en Alpha Academy.`);
    }

    const now = new Date().toISOString();
    const cur = { ...store.rules[idx] };
    if (patch?.title) cur.title = normalizeSentence(patch.title).slice(0, 120);
    if (patch?.content) cur.content = normalizeSentence(patch.content).slice(0, 1200);
    if (patch?.courseId && store.courses.some((c) => c.courseId === patch.courseId)) {
      cur.courseId = patch.courseId;
    }

    if (decision === 'approve' || (decision === 'edit' && patch?.approveAfterEdit !== false)) {
      cur.status = 'approved';
      cur.approvedAt = now;
    } else if (decision === 'reject') {
      cur.status = 'rejected';
    }
    cur.updatedAt = now;

    store.rules[idx] = cur;
    this.writeStore(store);
    return cur;
  }

  public deleteRule(ruleId: string): boolean {
    const store = this.readStore();
    const prevLen = store.rules.length;
    store.rules = store.rules.filter((r) => r.ruleId !== ruleId);
    if (store.rules.length !== prevLen) {
      this.writeStore(store);
      return true;
    }
    return false;
  }

  /**
   * Importa texto plano o apuntes divididos por párrafos/viñetas como lecciones en un curso.
   */
  public importKnowledgeText(params: {
    courseTitle: string;
    rawText: string;
    category?: string;
    autoApprove?: boolean;
  }): { course: IAcademyCourse; importedRules: IAcademyRule[] } {
    const raw = String(params.rawText || '').trim();
    if (!raw) throw new Error('No hay texto para importar en Alpha Academy.');

    const store = this.readStore();
    let course = store.courses.find(
      (c) => c.title.toLowerCase() === normalizeSentence(params.courseTitle).toLowerCase()
    );
    if (!course) {
      course = this.upsertCourse({
        title: params.courseTitle,
        category: params.category || 'manual_import'
      });
    }

    const chunks = raw
      .split(/\r?\n\s*\r?\n|(?=\n[-•*]\s+)/)
      .map((s) => normalizeSentence(s.replace(/^[-•*]\s+/, '')))
      .filter((s) => s.length >= 14)
      .slice(0, 25);

    const importedRules: IAcademyRule[] = [];
    for (let i = 0; i < chunks.length; i++) {
      const snippet = chunks[i];
      const title = snippet.slice(0, 64) + (snippet.length > 64 ? '…' : '');
      const added = this.addRule({
        courseId: course.courseId,
        title,
        content: snippet,
        sourceType: 'import',
        status: params.autoApprove ? 'approved' : 'pending',
        tags: ['importado']
      });
      importedRules.push(added);
    }

    return { course, importedRules };
  }

  /**
   * Evalúa un borrador o respuesta frente a las reglas APROBADAS de un curso o globales.
   */
  public evaluateRoleplayResponse(params: {
    courseId?: string;
    scenario: string;
    responseDraft: string;
  }): {
    checkedApprovedRulesCount: number;
    matchedRules: Array<{ ruleId: string; title: string }>;
    missedRules: Array<{ ruleId: string; title: string; content: string }>;
    scorePct: number;
  } {
    const approved = this.listRules({
      status: 'approved',
      ...(params.courseId ? { courseId: params.courseId } : {})
    });
    const draftNorm = normalizeSentence(params.responseDraft).toLowerCase();
    const matchedRules: Array<{ ruleId: string; title: string }> = [];
    const missedRules: Array<{ ruleId: string; title: string; content: string }> = [];

    for (const r of approved.slice(0, 20)) {
      const keywords = r.content
        .toLowerCase()
        .split(/[^a-záéíóúñü0-9]+/i)
        .filter((w) => w.length >= 4);
      const uniqueKeywords = Array.from(new Set(keywords)).slice(0, 8);
      const hits = uniqueKeywords.filter((kw) => draftNorm.includes(kw)).length;
      if (uniqueKeywords.length === 0 || hits >= Math.max(1, Math.floor(uniqueKeywords.length * 0.25))) {
        matchedRules.push({ ruleId: r.ruleId, title: r.title });
      } else {
        missedRules.push({ ruleId: r.ruleId, title: r.title, content: r.content });
      }
    }

    const total = approved.slice(0, 20).length;
    const scorePct = total > 0 ? Math.round((matchedRules.length / total) * 100) : 100;
    return {
      checkedApprovedRulesCount: total,
      matchedRules,
      missedRules,
      scorePct
    };
  }

  /**
   * Devuelve EXCLUSIVAMENTE las reglas con status === 'approved' para inyectarlas en PersonaEngine/BrainOS.
   * Las reglas pendientes o rechazadas NUNCA entran aquí.
   */
  public buildApprovedPromptBlock(maxRules = 24): string {
    const store = this.readStore();
    const approved = store.rules.filter((r) => r.status === 'approved').slice(-maxRules);
    if (approved.length === 0) return '';

    const courseMap = new Map(store.courses.map((c) => [c.courseId, c.title]));
    const lines = approved.map((r) => {
      const cTitle = courseMap.get(r.courseId) || 'General';
      return `- [${cTitle}] ${r.title}: ${r.content}`;
    });

    return (
      `=== ALPHA ACADEMY (REGLAS APROBADAS POR EL USUARIO) ===\n` +
      `Aplica obligatoriamente estas reglas validadas:\n${lines.join('\n')}`
    );
  }
}

export const academyStore = new AcademyStore();
