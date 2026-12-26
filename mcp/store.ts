import type { ContractExerciseDoc, ContractMeasurementDoc, ContractPhaseDoc, ContractProgram, ContractSession } from '../src/contract'

/**
 * Dane agenta = te same dokumenty kontraktu co w aplikacji (A1). Odczyt: najnowsza rewizja każdego dokumentu.
 * Zapis tylko pomiarów i faz (A5); duplikat (id, rev) = ktoś zmienił w międzyczasie → błąd, nie nadpisanie.
 */
export interface Store {
  who(): Promise<{ userId: string; email: string | null }>
  sessions(): Promise<ContractSession[]>
  programs(): Promise<ContractProgram[]>            // wszystkie rewizje (wersje planu)
  exercises(): Promise<ContractExerciseDoc[]>
  measurements(): Promise<ContractMeasurementDoc[]>
  phases(): Promise<ContractPhaseDoc[]>
  phaseRevisions(id: string): Promise<{ doc: ContractPhaseDoc; received_at: string }[]>
  insertMeasurement(doc: ContractMeasurementDoc): Promise<void>
  insertPhase(doc: ContractPhaseDoc): Promise<void>
}

export class Conflict extends Error {}

export const DEVICE = 'agent-mcp'
