export const MAX_GRAPH_INPUT_LENGTH = 4000;

export type GraphTestResult = {
  text: string;
  nodeRuns: number;
  test?: string;
  age?: number;
  name?: string;
  messages: string[];
};
