import { IMemorySearch, IMemoryEntry, MemoryCategory } from '../types';

export class MemorySearch implements IMemorySearch {
  public search(
    entries: IMemoryEntry[],
    query: {
      text?: string;
      tags?: string[];
      category?: MemoryCategory;
      workspaceId?: string;
      dateFrom?: string;
      dateTo?: string;
    }
  ): IMemoryEntry[] {
    return entries.filter(entry => {
      // 1. Workspace
      if (query.workspaceId && entry.workspaceId !== query.workspaceId) {
        return false;
      }

      // 2. Categoría
      if (query.category && entry.category !== query.category) {
        return false;
      }

      // 3. Coincidencia de texto (insensible a mayúsculas y minúsculas)
      if (query.text) {
        const lowerText = query.text.toLowerCase();
        const titleMatch = entry.title.toLowerCase().includes(lowerText);
        const contentMatch = entry.content.toLowerCase().includes(lowerText);
        if (!titleMatch && !contentMatch) {
          return false;
        }
      }

      // 4. Etiquetas (todas las etiquetas del query deben existir en la entrada)
      if (query.tags && query.tags.length > 0) {
        const hasAllTags = query.tags.every(tag => entry.tags.includes(tag));
        if (!hasAllTags) {
          return false;
        }
      }

      // 5. Rangos de Fecha
      if (query.dateFrom) {
        const fromTime = new Date(query.dateFrom).getTime();
        const entryTime = new Date(entry.createdAt).getTime();
        if (entryTime < fromTime) return false;
      }

      if (query.dateTo) {
        const toTime = new Date(query.dateTo).getTime();
        const entryTime = new Date(entry.createdAt).getTime();
        if (entryTime > toTime) return false;
      }

      return true;
    });
  }

  /**
   * Búsqueda por relevancia semántica local (tokens normalizados, sin tildes, importancia y recencia).
   */
  public searchRelevant(
    entries: IMemoryEntry[],
    queryText: string,
    options?: {
      workspaceId?: string;
      categories?: MemoryCategory[];
      limit?: number;
    }
  ): IMemoryEntry[] {
    const limit = options?.limit || 8;
    const tokens = this.tokenize(queryText);

    const filtered = entries.filter((entry) => {
      if (options?.workspaceId && entry.workspaceId !== options.workspaceId) return false;
      if (options?.categories && options.categories.length > 0 && !options.categories.includes(entry.category)) {
        return false;
      }
      return true;
    });

    const nowMs = Date.now();
    const highValueCategories = new Set<MemoryCategory>([
      'Knowledge',
      'Preference',
      'Decision',
      'FileInsight',
      'Goal'
    ]);

    const scored = filtered.map((entry) => {
      const titleNorm = this.normalize(entry.title);
      const contentNorm = this.normalize(entry.content);
      const tagsNorm = entry.tags.map((t) => this.normalize(t));

      let tokenScore = 0;
      let matchedTokens = 0;
      for (const tok of tokens) {
        let hit = false;
        if (titleNorm.includes(tok)) {
          tokenScore += 4;
          hit = true;
        }
        if (tagsNorm.some((t) => t.includes(tok))) {
          tokenScore += 3;
          hit = true;
        }
        if (contentNorm.includes(tok)) {
          tokenScore += 1.5;
          hit = true;
        }
        if (hit) matchedTokens++;
      }

      const ageDays = Math.max(0, (nowMs - Date.parse(entry.createdAt || '')) / (1000 * 60 * 60 * 24));
      const recencyBoost = Number.isFinite(ageDays) ? Math.max(0, 1 - ageDays / 30) : 0;
      const importanceBoost = (entry.importance || 5) * 0.25;
      const categoryBoost = highValueCategories.has(entry.category) ? 1.2 : 0;

      // Si hay query de texto, exigir al menos 1 coincidencia salvo que sea recuerdo de alta importancia
      const totalScore =
        tokens.length > 0 && matchedTokens === 0
          ? (entry.importance >= 8 ? importanceBoost * 0.3 : 0)
          : tokenScore + importanceBoost + recencyBoost + categoryBoost;

      return { entry, totalScore, matchedTokens };
    });

    return scored
      .filter((item) => tokens.length === 0 || item.totalScore > 0)
      .sort((a, b) => b.totalScore - a.totalScore)
      .slice(0, limit)
      .map((item) => item.entry);
  }

  private normalize(text: string): string {
    return (text || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9\s_-]/g, ' ');
  }

  private tokenize(text: string): string[] {
    const stopWords = new Set([
      'el', 'la', 'los', 'las', 'un', 'una', 'unos', 'unas', 'de', 'del', 'al', 'y', 'o',
      'que', 'en', 'con', 'por', 'para', 'es', 'son', 'como', 'sobre', 'mi', 'tu', 'su',
      'the', 'is', 'are', 'to', 'of', 'and', 'in', 'for', 'on', 'with', 'this', 'that'
    ]);
    const words = this.normalize(text).split(/\s+/).filter((w) => w.length >= 3 && !stopWords.has(w));
    return Array.from(new Set(words));
  }
}
