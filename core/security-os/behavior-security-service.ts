import { ICognitivePlan } from '../brain-os/cognitive-bus';
import { IBehaviorAuditResult, IBehaviorSecurity } from './behavior-security';
import { evaluateShellCommand } from './shell-policy';

/**
 * Implementación concreta del cortafuegos de comportamiento y auditoría de anomalías.
 */
export class BehaviorSecurityService implements IBehaviorSecurity {
  private anomalyHistory: Array<{ timestamp: string; report: IBehaviorAuditResult }> = [];
  private readonly maxHistory = 100;

  public async evaluateProposedPlan(plan: ICognitivePlan): Promise<IBehaviorAuditResult> {
    const flaggedCapabilities: string[] = [];
    const threatsDetected: string[] = [];
    const notes: string[] = [];
    let score = 0;

    const steps = Array.isArray(plan?.steps) ? plan.steps : [];
    for (const step of steps) {
      const cap = String(step?.capabilityName || '');
      const params = (step?.parameters || {}) as Record<string, unknown>;

      if (cap === 'shell' || cap === 'shell_execute') {
        const shellEval = evaluateShellCommand(
          String(params.command || ''),
          typeof params.cwd === 'string' ? params.cwd : undefined,
          process.cwd(),
          false
        );
        if (shellEval.decision === 'deny') {
          flaggedCapabilities.push(cap);
          threatsDetected.push(...shellEval.threatsDetected);
          notes.push(shellEval.reason);
          score = Math.max(score, 95);
        }
      }
    }

    const result: IBehaviorAuditResult = {
      isSafe: score < 70,
      scoreConstitutionViolation: score,
      flaggedCapabilities,
      threatsDetected: Array.from(new Set(threatsDetected)),
      justificationNotes:
        notes.length > 0 ? notes.join(' | ') : 'Plan validado dentro de los límites de seguridad.'
    };

    if (!result.isSafe) {
      await this.logBehaviorAnomalies(result);
    }

    return result;
  }

  public async logBehaviorAnomalies(report: IBehaviorAuditResult): Promise<void> {
    this.anomalyHistory.push({
      timestamp: new Date().toISOString(),
      report
    });
    if (this.anomalyHistory.length > this.maxHistory) {
      this.anomalyHistory.shift();
    }
  }

  public getRecentAnomalies(): Array<{ timestamp: string; report: IBehaviorAuditResult }> {
    return [...this.anomalyHistory];
  }
}
