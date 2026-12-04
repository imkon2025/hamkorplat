export interface FeatureFlags {
  readonly superAiEnabled: boolean;
  readonly testsEnabled: boolean;
}

/**
 * Central feature toggles for sections under active development.
 * Flip to `true` to restore full access without altering underlying code or data.
 */
export const FEATURE_FLAGS: FeatureFlags = {
  superAiEnabled: false,
  testsEnabled: false,
};
