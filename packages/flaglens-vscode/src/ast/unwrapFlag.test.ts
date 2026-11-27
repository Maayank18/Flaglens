import test from 'node:test';
import assert from 'node:assert/strict';
import { scanTypeScriptFlags } from './tsParser.js';
import { scanPythonFlags } from './pyParser.js';
import { applyUnwrapEdits, computeUnwrapEdits } from './unwrapFlag.js';

test('tsParser detects hasFeature, getValue, useFlags, useExperiment, and destructured flags', () => {
  const code = `
    import flagsmith from 'flagsmith';
    import { useFlags, useExperiment } from 'flagsmith/react';

    export function Demo() {
      const flags = useFlags(['ai_smart_search', 'checkout_cta_copy']);
      const { vip_early_access } = useFlags(['vip_early_access']);
      const exp = useExperiment('pricing_layout_exp');
      const enabled = flagsmith.hasFeature('legacy_holiday_banner');
      const copy = flagsmith.getValue('checkout_cta_copy');
      const ok = flags.ai_smart_search.enabled;
      const vip = vip_early_access.enabled;
      return { exp, enabled, copy, ok, vip };
    }
  `;

  const refs = scanTypeScriptFlags(code, 'Demo.tsx');
  const keys = refs.map((r) => `${r.kind}:${r.key}`);

  assert.ok(keys.includes('useFlags:ai_smart_search'));
  assert.ok(keys.includes('useFlags:checkout_cta_copy'));
  assert.ok(keys.includes('useFlags:vip_early_access'));
  assert.ok(keys.includes('useExperiment:pricing_layout_exp'));
  assert.ok(keys.includes('hasFeature:legacy_holiday_banner'));
  assert.ok(keys.includes('getValue:checkout_cta_copy'));
  assert.ok(keys.includes('destructuredFlag:ai_smart_search'));
  assert.ok(keys.includes('destructuredFlag:vip_early_access'));
});

test('pyParser detects is_feature_enabled and get_feature_value while skipping comments', () => {
  const pyCode = `
# is_feature_enabled('commented_flag')
def render_checkout(flags):
    if flags.is_feature_enabled("ai_smart_search"):
        return flags.get_feature_value('checkout_cta_copy')
    return "default"
`;

  const refs = scanPythonFlags(pyCode);
  assert.equal(refs.length, 2);
  assert.equal(refs[0].key, 'ai_smart_search');
  assert.equal(refs[0].kind, 'pyIsFeatureEnabled');
  assert.equal(refs[1].key, 'checkout_cta_copy');
  assert.equal(refs[1].kind, 'pyGetFeatureValue');
});

test('unwrapFlag removes if/else statement cleanly keeping enabled branch', () => {
  const input = [
    'function loadBanner() {',
    "  if (flagsmith.hasFeature('legacy_holiday_banner')) {",
    "    renderNewBanner();",
    "    trackBannerView();",
    '  } else {',
    '    renderOldBanner();',
    '  }',
    '}',
  ].join('\n');

  const edits = computeUnwrapEdits(input, 'legacy_holiday_banner', {
    fileName: 'banner.ts',
    keepEnabled: true,
  });
  assert.equal(edits.length, 1);

  const output = applyUnwrapEdits(input, edits);
  const expected = [
    'function loadBanner() {',
    '  renderNewBanner();',
    '  trackBannerView();',
    '}',
  ].join('\n');

  assert.equal(output, expected);
});

test('unwrapFlag handles if/else keeping disabled branch and removes if-without-else', () => {
  const inputWithElse = [
    'function run() {',
    "  if (flagsmith.hasFeature('legacy_holiday_banner')) {",
    '    return "new";',
    '  } else {',
    '    return "old";',
    '  }',
    '}',
  ].join('\n');

  const outDisabled = applyUnwrapEdits(
    inputWithElse,
    computeUnwrapEdits(inputWithElse, 'legacy_holiday_banner', { keepEnabled: false })
  );
  assert.equal(outDisabled, 'function run() {\n  return "old";\n}');

  const inputNoElse = [
    'function run() {',
    "  if (flagsmith.hasFeature('legacy_holiday_banner')) {",
    '    initBanner();',
    '  }',
    '  return true;',
    '}',
  ].join('\n');

  const outRemoved = applyUnwrapEdits(
    inputNoElse,
    computeUnwrapEdits(inputNoElse, 'legacy_holiday_banner', { keepEnabled: false })
  );
  assert.equal(outRemoved, 'function run() {\n  return true;\n}');
});

test('unwrapFlag unwraps ternary expression cleanly', () => {
  const input = `const cta = flagsmith.hasFeature('legacy_holiday_banner') ? "Happy Holidays!" : "Shop Now";`;
  const edits = computeUnwrapEdits(input, 'legacy_holiday_banner', {
    fileName: 'cta.ts',
    keepEnabled: true,
  });
  const output = applyUnwrapEdits(input, edits);
  assert.equal(output, `const cta = "Happy Holidays!";`);
});

test('unwrapFlag unwraps JSX && expression cleanly for both enabled and disabled branches', () => {
  const input = [
    'export function Header() {',
    '  return (',
    '    <div>',
    "      {flagsmith.hasFeature('legacy_holiday_banner') && <HolidayBanner />}",
    '    </div>',
    '  );',
    '}',
  ].join('\n');

  const keepEdits = computeUnwrapEdits(input, 'legacy_holiday_banner', {
    fileName: 'Header.tsx',
    keepEnabled: true,
  });
  assert.equal(
    applyUnwrapEdits(input, keepEdits),
    [
      'export function Header() {',
      '  return (',
      '    <div>',
      '      {<HolidayBanner />}',
      '    </div>',
      '  );',
      '}',
    ].join('\n')
  );

  const removeEdits = computeUnwrapEdits(input, 'legacy_holiday_banner', {
    fileName: 'Header.tsx',
    keepEnabled: false,
  });
  assert.equal(
    applyUnwrapEdits(input, removeEdits),
    ['export function Header() {', '  return (', '    <div>', '    </div>', '  );', '}'].join('\n')
  );
});
