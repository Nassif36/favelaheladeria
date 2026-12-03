const GITHUB_REVISION = /^(?:W\/)?"([a-f0-9]{40})"$/i;

export function normalizeGithubRevision(value) {
  if (typeof value !== 'string') return null;
  const match = GITHUB_REVISION.exec(value);
  return match ? `"${match[1].toLowerCase()}"` : null;
}

export function catalogRevision(response, mode) {
  const value = response.headers.get('x-catalog-revision') || response.headers.get('etag');
  return mode === 'github' ? normalizeGithubRevision(value) : value;
}
