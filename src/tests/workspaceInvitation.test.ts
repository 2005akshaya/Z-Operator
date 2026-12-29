import { describe, expect, it } from 'vitest';
import { workspaceInvitationToken } from '../features/auth/authValidation';

describe('workspace invitation input', () => {
  const token = 'a_sample-opaque-invitation_0123456789';
  const link = window.location.origin + '/workspaces#invite=';
  it('accepts a pasted token or a full link with surrounding whitespace', () => {
    expect(workspaceInvitationToken(' ' + token + ' ')).toBe(token);
    expect(workspaceInvitationToken(' ' + link + token + ' ')).toBe(token);
    expect(workspaceInvitationToken(link + '%61' + token.slice(1))).toBe(token);
  });
  it.each([
    link, link + token + '&invite=duplicate', link + '%20', link + '%2520',
    'https://other.invalid/workspaces#invite=' + token,
    window.location.origin + '/auth/login#invite=' + token,
    window.location.origin + '/workspaces?invite=' + token,
  ])('rejects malformed or unrelated input %#', input => {
    expect(workspaceInvitationToken(input)).toBeNull();
  });
});
