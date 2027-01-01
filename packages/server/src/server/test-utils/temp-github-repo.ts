// Single namespace for temporary GitHub repos created by Paseo tests.
// Bulk cleanup relies on this prefix being unmistakable — never reuse `paseo-`
// (collides with real repos like `paseo`, `paseo-website`).
export const TEMP_GITHUB_REPO_PREFIX = "paseotmp-";

export function createTempGithubRepoName(category: string): string {
  // A plain test run uses the developer's own login, so a real repository needs a clear yes.
  if (process.env.PASEO_TEST_GITHUB_WRITES !== "1") {
    throw new Error(
      "This test creates a real GitHub repository. Set PASEO_TEST_GITHUB_WRITES=1 to allow it.",
    );
  }
  const rand = Math.random().toString(16).slice(2, 8);
  return `${TEMP_GITHUB_REPO_PREFIX}${category}-${Date.now()}-${rand}`;
}
