import { describe, expect, test } from 'bun:test';
import { escapeHtml } from '../chat-format.mjs';
import { RULE_KINDS, rulesHtml } from './permissions.mjs';

// Board "Batch 3, drawn", C (C1a): your rules under the Mode in Settings › Permissions.
describe('your rules on the page', () => {
  test('always and never, what kind of step, what it covers, a way to take each off', () => {
    const html = rulesHtml([
      { kind: 'bash', pattern: 'npm test *', action: 'allow', what: 'Run', shown: 'npm test *' },
      { kind: 'edit', pattern: 'C:/Windows/*', action: 'deny', what: 'Edit', shown: 'C:/Windows/*' },
    ], escapeHtml);
    expect(html).toContain('<h3 class="block-label">Your rules</h3>');
    expect(html).toContain('<span class="rule-tag is-allow">always</span><span class="rule-what">Run</span><code class="rule-shown">npm test *</code><button type="button" class="rule-off" data-rule-off="0" aria-label="Take this rule off" title="Take it off">✕</button>');
    expect(html).toContain('<span class="rule-tag is-deny">never</span><span class="rule-what">Edit</span>');
    expect(html).toContain('id="rule-kind"');
    expect(html).toContain('<option value="deny">Never</option>');
  });
  test('none yet: what a rule is for', () => {
    expect(rulesHtml([], escapeHtml)).toContain('No rules yet. "Always allow" on a question adds one');
  });
  test('the kinds you can add, in words', () => {
    expect(RULE_KINDS.map(k => k[0])).toEqual(['bash', 'edit', 'read', 'webfetch', 'websearch']);
  });
});
