/**
 * Decides whether an Autopilot post may be scheduled without a person.
 *
 * TikTok's Content Sharing Guidelines require the creator to preview each
 * post, pick its privacy level (no default) and consent before anything is
 * sent. So a post that targets TikTok always waits in the Approval Queue,
 * where one tap approves it at the AI-chosen time and it publishes directly.
 * Platforms without that rule keep fully automatic scheduling.
 */
export type AutopilotDecision =
  | { autoPublish: true }
  | { autoPublish: false; reason: 'not_enabled' | 'brain_declined' | 'needs_creator_consent' | 'no_connected_account' };

export function decideAutopilot(input: {
  engineActive: boolean;
  approvalModeAuto: boolean;
  advancedAutopilot: boolean;
  brainAccepted: boolean;
  platforms: readonly string[];
}): AutopilotDecision {
  if (!input.engineActive || !input.approvalModeAuto || !input.advancedAutopilot) {
    return { autoPublish: false, reason: 'not_enabled' };
  }
  // Brain confidence may only reduce autonomy, never grant it.
  if (!input.brainAccepted) return { autoPublish: false, reason: 'brain_declined' };
  // With no target the decision would be made for accounts connected later,
  // which the TikTok consent rule never saw. A person approves those.
  if (input.platforms.length === 0) return { autoPublish: false, reason: 'no_connected_account' };
  if (input.platforms.includes('TIKTOK')) return { autoPublish: false, reason: 'needs_creator_consent' };
  return { autoPublish: true };
}
