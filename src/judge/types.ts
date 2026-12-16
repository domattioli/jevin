export interface NoulSpec {
  instructions: string;
  criteria?: { true?: string; false?: string };
}

export interface NoulResult {
  /** Probability of yes per question name. */
  answers: Record<string, number>;
  model: string;
  inputTokens: number | null;
}

/** A System One judge: answers typed yes/no questions about state with probabilities. */
export interface Judge {
  nouls(state: Record<string, unknown>, questions: Record<string, NoulSpec>, signal?: AbortSignal): Promise<NoulResult>;
}

/** Thrown when a judge call fails. Callers must treat it as "no answer", never as "no". */
export class JudgeError extends Error {}
