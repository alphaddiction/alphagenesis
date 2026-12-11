import { IPlanningStrategy, IPlanStep, PlanStatus } from '../contracts/types';

export class DefaultPlanningStrategy implements IPlanningStrategy {
  public name = 'DefaultLinear';

  public async generatePlan(goalId: string, title: string, description: string, priority: number): Promise<IPlanStep[]> {
    const step1Id = `step_${Date.now()}_1`;
    const step2Id = `step_${Date.now()}_2`;
    const step3Id = `step_${Date.now()}_3`;

    return [
      {
        stepId: step1Id,
        planId: '',
        title: `Investigar: ${title}`,
        description: `Analizar los requisitos del objetivo: "${description}".`,
        status: PlanStatus.Ready,
        order: 1,
        priority,
        estimatedDuration: 15,
        dependencies: [],
        requiresConfirmation: false,
        canRunAutomatically: true,
        metadata: {}
      },
      {
        stepId: step2Id,
        planId: '',
        title: `Implementar: ${title}`,
        description: `Codificar y materializar las funcionalidades principales de la meta.`,
        status: PlanStatus.Draft,
        order: 2,
        priority,
        estimatedDuration: 45,
        dependencies: [step1Id],
        requiresConfirmation: true,
        canRunAutomatically: false,
        metadata: {}
      },
      {
        stepId: step3Id,
        planId: '',
        title: `Validar y Verificar: ${title}`,
        description: `Correr suites de prueba y asegurar el cumplimiento de criterios de aceptación.`,
        status: PlanStatus.Draft,
        order: 3,
        priority,
        estimatedDuration: 20,
        dependencies: [step2Id],
        requiresConfirmation: false,
        canRunAutomatically: true,
        metadata: {}
      }
    ];
  }
}
export const defaultPlanningStrategy = new DefaultPlanningStrategy();
