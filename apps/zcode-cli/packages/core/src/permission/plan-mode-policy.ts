import {
  ENTER_PLAN_MODE_TOOL_NAME,
  EXIT_PLAN_MODE_TOOL_NAME,
  type CollaborationMode,
} from "@zcode/contracts";

interface PlanModeTransitionContext {
  toolName: string;
  mode: CollaborationMode;
  planEnabled?: boolean;
  prePlanMode?: Exclude<CollaborationMode, "plan">;
  /** This runtime is an Agent-tool child: the plan tools are not in its face, so any call is out-of-face. */
  subagentSession?: boolean;
}

export interface PlanModeTransitionPermission {
  behavior: "allow" | "deny";
  reason: string;
  ruleId: string;
}

export function resolvePlanModeTransitionPermission(
  context: PlanModeTransitionContext,
): PlanModeTransitionPermission | undefined {
  // Subagent children inherit the parent's plan state but never get a plan-approval
  // surface (the face strips both plan tools). An out-of-face ExitPlanMode must not
  // reach the user's phone as a plan approval: measured 2026-11-29, an Explore child's
  // plan surfaced on mobile, the owner approved, and the child resumed invisibly.
  if (context.subagentSession) {
    const planTool =
      context.toolName === EXIT_PLAN_MODE_TOOL_NAME ||
      context.toolName === ENTER_PLAN_MODE_TOOL_NAME;
    if (planTool) {
      return {
        behavior: "deny",
        reason:
          "Plan transitions belong to the main session: a subagent has no plan-approval surface. Finalize your work and return the report to the parent agent.",
        ruleId: "tool.plan.subagent",
      };
    }
  }

  if (context.toolName === ENTER_PLAN_MODE_TOOL_NAME) {
    return {
      behavior: "allow",
      reason: "EnterPlanMode switches to plan mode without a permission prompt",
      ruleId: "tool.plan.enter",
    };
  }

  if (
    context.toolName === EXIT_PLAN_MODE_TOOL_NAME &&
    !(context.planEnabled ?? context.mode === "plan")
  ) {
    return {
      behavior: "deny",
      reason: "ExitPlanMode can only be used while plan mode is active",
      ruleId: "mode.plan.exitOnly",
    };
  }

  return undefined;
}
