export const AGENT_RUNTIME_VERIFY_MODE = {
  ISOLATED: "isolated",
  IN_PLACE: "in_place",
  READ_ONLY: "read_only",
} as const;

export type AgentRuntimeVerifyMode =
  typeof AGENT_RUNTIME_VERIFY_MODE[keyof typeof AGENT_RUNTIME_VERIFY_MODE];