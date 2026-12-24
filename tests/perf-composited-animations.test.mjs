import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const expectedIssueKeyframes = new Set([
  'oref-pulse-anim',
  'oref-pulse-ring',
  'count-bump',
  'count-bump-highlight',
  'header-flash',
  'signal-dot-pulse',
  'signal-dot-pulse-glow',
  'badge-pulse',
  'badge-pulse-glow',
  'item-glow',
  'search-glow-pulse',
  'panel-flash',
  'tech-item-pulse',
  'tech-item-highlight-pulse',
]);

// animation-timing-function is a per-keyframe-stop easing override, not an
// animated property. It triggers no paint work, so it is allowed alongside the
// compositor-friendly properties to avoid a false failure if a stop later gains
// its own easing.
const compositedKeyframeProperties = new Set(['animation-timing-function', 'opacity', 'transform']);

const animationKeywords = new Set([
  'none',
  'infinite',
  'linear',
  'ease',
  'ease-in',
  'ease-out',
  'ease-in-out',
  'step-start',
  'step-end',
  'forwards',
  'backwards',
  'both',
  'alternate',
  'alternate-reverse',
  'normal',
  'reverse',
  'running',
  'paused',
  'initial',
  'inherit',
  'unset',
  'revert',
]);

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function blockFromOpenBrace(css, open, token) {
  let depth = 0;
  for (let i = open; i < css.length; i += 1) {
    const char = css[i];
    if (char === '{') depth += 1;
    if (char === '}') {
      depth -= 1;
      if (depth === 0) return css.slice(open + 1, i);
    }
  }

  assert.fail(`Unclosed CSS block after: ${token}`);
}

function ruleBlock(css, selector) {
  const pattern = new RegExp(`(?:^|[}\\n,])\\s*${escapeRegExp(selector)}\\s*(?:,|\\{)`, 'g');
  const match = pattern.exec(css);
  assert.ok(match, `Missing CSS selector: ${selector}`);

  const open = css.indexOf('{', match.index);
  assert.notEqual(open, -1, `Missing opening brace after: ${selector}`);
  return blockFromOpenBrace(css, open, selector);
}

function keyframeBlock(name, css) {
  const pattern = new RegExp(`@keyframes\\s+${escapeRegExp(name)}\\s*\\{`, 'g');
  const match = pattern.exec(css);
  assert.ok(match, `Missing exact @keyframes block: ${name}`);

  const open = match.index + match[0].lastIndexOf('{');
  return blockFromOpenBrace(css, open, `@keyframes ${name}`);
}

function declarations(block) {
  const withoutComments = block.replace(/\/\*[\s\S]*?\*\//g, '');
  const result = [];
  const declarationPattern = /(?:^|[;{}\n\r])\s*([a-zA-Z-]+)\s*:\s*([^;{}]+)/g;
  let match;
  while ((match = declarationPattern.exec(withoutComments))) {
    result.push({ property: match[1], value: match[2].trim() });
  }
  return result;
}

function declarationProperties(block) {
  return declarations(block).map(({ property }) => property);
}

function splitAnimationList(value) {
  const items = [];
  let depth = 0;
  let current = '';

  for (const char of value) {
    if (char === '(') depth += 1;
    if (char === ')') depth -= 1;

    if (char === ',' && depth === 0) {
      items.push(current.trim());
      current = '';
      continue;
    }

    current += char;
  }

  if (current.trim()) items.push(current.trim());
  return items;
}

function animationNameFromShorthand(value) {
  const tokens = value.match(/[a-zA-Z_][\w-]*/g) ?? [];
  return tokens.find((token) => {
    if (animationKeywords.has(token)) return false;
    if (/^(?:cubic-bezier|steps|var)$/.test(token)) return false;
    return true;
  });
}

function animationNamesFromRule(block) {
  const names = new Set();

  for (const { property, value } of declarations(block)) {
    if (property === 'animation-name') {
      for (const name of splitAnimationList(value)) {
        if (name && name !== 'none') names.add(name);
      }
    }

    if (property === 'animation') {
      for (const item of splitAnimationList(value)) {
        const name = animationNameFromShorthand(item);
        if (name && name !== 'none') names.add(name);
      }
    }
  }

  return names;
}

describe('issue 4538 composited animation invariants', () => {
  it('finds keyframes by exact name instead of prefix matches', () => {
    const css = '@keyframes count-bump-highlight { 0% { opacity: 1; } } @keyframes count-bump { 0% { transform: scale(1); } }';
    assert.match(keyframeBlock('count-bump', css), /transform:\s*scale\(1\)/);
  });

  it('matches audited selectors exactly instead of pseudo-element prefixes', () => {
    const css = '.panel.flash-new::after { animation: panel-flash 0.8s ease-out; }';
    const selectorListCss = '.search-highlight,\n.flash-highlight { animation: search-glow-pulse 1s ease-out; }';

    assert.throws(() => ruleBlock(css, '.panel.flash-new'), /Missing CSS selector: \.panel\.flash-new/);
    assert.match(ruleBlock(css, '.panel.flash-new::after'), /panel-flash/);
    assert.match(ruleBlock(selectorListCss, '.search-highlight'), /search-glow-pulse/);
    assert.match(ruleBlock(selectorListCss, '.flash-highlight'), /search-glow-pulse/);
  });
});
