import { useEffect, useState } from 'react';
import flagsmith from 'flagsmith';
import { useFlags, useFlagsmith } from 'flagsmith/react';

type IdentityPersona = 'anonymous' | 'free' | 'pro';
type EnvMode = 'Development' | 'Production';

const DEV_KEY = import.meta.env.VITE_FLAGSMITH_ENV_KEY as string;
const PROD_KEY = (import.meta.env.VITE_FLAGSMITH_PROD_ENV_KEY as string) || DEV_KEY;
const API_URL = import.meta.env.VITE_FLAGSMITH_API_URL as string;

function HolidayBanner() {
  return (
    <div className="holiday-banner">
      <div>
        <strong>Winter Launch Special:</strong> Free Express Delivery on all FlagLens DevKit Bundles!
      </div>
      <span className="banner-hint">Stale Flag: <code>legacy_holiday_banner</code> (Unwrap with Ctrl+. in IDE)</span>
    </div>
  );
}

export default function App() {
  const client = useFlagsmith();
  // Subscribe to all demo flags for automatic React re-renders on Flagsmith sync
  const flags = useFlags([
    'ai_smart_search',
    'checkout_cta_copy',
    'pricing_layout_exp',
    'vip_early_access',
    'legacy_holiday_banner',
    'express_apple_pay',
  ]);

  const [envMode, setEnvMode] = useState<EnvMode>('Development');
  const [persona, setPersona] = useState<IdentityPersona>('anonymous');
  const [autoSync, setAutoSync] = useState<boolean>(true);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [lastSyncedAt, setLastSyncedAt] = useState<string>('initial');

  const switchEnvironment = async (nextEnv: EnvMode) => {
    setEnvMode(nextEnv);
    const key = nextEnv === 'Production' ? PROD_KEY : DEV_KEY;
    await flagsmith.init({
      environmentID: key,
      api: API_URL,
      cacheFlags: false,
    });
    if (persona === 'free') {
      await flagsmith.identify('demo_free_101', { plan: 'free' });
    } else if (persona === 'pro') {
      await flagsmith.identify('demo_pro_42', { plan: 'pro' });
    }
    setLastSyncedAt(new Date().toLocaleTimeString());
  };

  useEffect(() => {
    if (!autoSync) return;
    const interval = setInterval(() => {
      void client.getFlags().then(() => {
        setLastSyncedAt(new Date().toLocaleTimeString());
      });
    }, 2000);
    return () => clearInterval(interval);
  }, [autoSync, client]);

  const switchIdentity = async (next: IdentityPersona) => {
    setPersona(next);
    if (next === 'anonymous') {
      await flagsmith.logout();
    } else if (next === 'free') {
      await flagsmith.identify('demo_free_101', { plan: 'free' });
    } else {
      await flagsmith.identify('demo_pro_42', { plan: 'pro' });
    }
    setLastSyncedAt(new Date().toLocaleTimeString());
  };

  const handleManualRefresh = async () => {
    await client.getFlags();
    setLastSyncedAt(new Date().toLocaleTimeString());
  };

  // Feature 1 & 2: Remote Config + Env Drift flags
  const smartSearchEnabled = flagsmith.hasFeature('ai_smart_search');
  const checkoutCta = flagsmith.getValue('checkout_cta_copy') || 'Proceed to Checkout';

  // Feature 3: Multivariate Experiment (50/50 split: annual_first vs monthly_first)
  const pricingVariant =
    (flagsmith.getValue('pricing_layout_exp') as string | null) ?? 'monthly_first';

  // Feature 4: Segment Override (beta_pro_users where plan == 'pro')
  const vipAccess = flags.vip_early_access.enabled;

  // Feature 5: Intentional Ghost Flag (does not exist on server yet -> Ctrl+. Quick-Fix!)
  const applePayEnabled = flagsmith.hasFeature('express_apple_pay');

  const pricingCards =
    pricingVariant === 'annual_first'
      ? [
          {
            id: 'annual',
            title: 'Annual Pro',
            price: '$19/mo',
            badge: 'Best Value (MV: annual_first)',
            highlight: true,
          },
          {
            id: 'monthly',
            title: 'Monthly Flex',
            price: '$29/mo',
            badge: 'Standard',
            highlight: false,
          },
        ]
      : [
          {
            id: 'monthly',
            title: 'Monthly Flex',
            price: '$29/mo',
            badge: 'Popular (MV: monthly_first)',
            highlight: true,
          },
          {
            id: 'annual',
            title: 'Annual Pro',
            price: '$19/mo',
            badge: 'Save 35%',
            highlight: false,
          },
        ];

  return (
    <div className="page">
      <header className="topbar">
        <div className="brand">
          <span className="brand-dot" />
          <div>
            <h1>FlagLens Storefront</h1>
            <p className="subtitle">
              Connected to Flagsmith · Env: <strong>{envMode}</strong> · Last sync: {lastSyncedAt}
            </p>
          </div>
        </div>

        <div className="controls">
          {PROD_KEY !== DEV_KEY && (
            <div className="persona-group" role="group" aria-label="Environment Switcher">
              <button
                type="button"
                className={envMode === 'Development' ? 'chip active' : 'chip'}
                onClick={() => void switchEnvironment('Development')}
              >
                Dev
              </button>
              <button
                type="button"
                className={envMode === 'Production' ? 'chip active' : 'chip'}
                onClick={() => void switchEnvironment('Production')}
              >
                Prod
              </button>
            </div>
          )}

          <div className="persona-group" role="group" aria-label="Identity Switcher">
            <button
              type="button"
              className={persona === 'anonymous' ? 'chip active' : 'chip'}
              onClick={() => void switchIdentity('anonymous')}
            >
              Anonymous
            </button>
            <button
              type="button"
              className={persona === 'free' ? 'chip active' : 'chip'}
              onClick={() => void switchIdentity('free')}
            >
              Free (plan=free)
            </button>
            <button
              type="button"
              className={persona === 'pro' ? 'chip active' : 'chip'}
              onClick={() => void switchIdentity('pro')}
            >
              Pro (plan=pro)
            </button>
          </div>

          <label className="sync-toggle">
            <input
              type="checkbox"
              checked={autoSync}
              onChange={(e) => setAutoSync(e.target.checked)}
            />
            2s Live Sync
          </label>

          <button type="button" className="btn-secondary" onClick={() => void handleManualRefresh()}>
            Refresh Flags
          </button>
        </div>
      </header>

      {/* Stale Flag candidate for AST Unwrap */}
      {flagsmith.hasFeature('legacy_holiday_banner') && <HolidayBanner />}

      <main className="grid">
        {/* Card 1: ai_smart_search */}
        <section className="card">
          <div className="card-header">
            <div>
              <h2>Catalog Search</h2>
              <p className="card-desc">Env Drift + Live Toggle · Flip in IDE to see instant sync</p>
            </div>
            <span className={`tag ${smartSearchEnabled ? 'tag-on' : 'tag-off'}`}>
              ai_smart_search: {smartSearchEnabled ? 'ON' : 'OFF'}
            </span>
          </div>

          {smartSearchEnabled ? (
            <div className="smart-search">
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Ask AI: 'fast mechanical keyboard under $150'..."
              />
              <div className="ai-chips">
                <span>✨ Semantic ranking active</span>
                <span>⚡ Intent filters</span>
              </div>
            </div>
          ) : (
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Classic keyword search..."
            />
          )}
        </section>

        {/* Card 2: vip_early_access */}
        <section className="card">
          <div className="card-header">
            <div>
              <h2>Member Drops</h2>
              <p className="card-desc">Segment Override · Matches <code>beta_pro_users</code> (plan=pro)</p>
            </div>
            <span className={`tag ${vipAccess ? 'tag-on' : 'tag-off'}`}>
              vip_early_access: {vipAccess ? 'ON' : 'OFF'}
            </span>
          </div>

          {vipAccess ? (
            <div className="vip-box">
              <h3>VIP Early Access Unlocked</h3>
              <p>
                Segment <code>beta_pro_users</code> matched (<code>plan = "pro"</code>).
                Exclusive hardware drop is available 48h early.
              </p>
            </div>
          ) : (
            <div className="locked-box">
              <p>
                Switch identity to <strong>Pro (plan=pro)</strong> in the header to trigger the{' '}
                <code>beta_pro_users</code> segment override live.
              </p>
            </div>
          )}
        </section>

        {/* Card 3: pricing_layout_exp */}
        <section className="card wide">
          <div className="card-header">
            <div>
              <h2>Membership Plans</h2>
              <p className="card-desc">50/50 Multivariate Experiment · Bucketed by identity</p>
            </div>
            <span className="tag tag-mv">
              pricing_layout_exp: {String(pricingVariant)}
            </span>
          </div>

          <div className="pricing-grid">
            {pricingCards.map((plan) => (
              <div key={plan.id} className={`plan-card ${plan.highlight ? 'plan-highlight' : ''}`}>
                <span className="plan-badge">{plan.badge}</span>
                <h3>{plan.title}</h3>
                <div className="price">{plan.price}</div>
              </div>
            ))}
          </div>
        </section>

        {/* Card 4: checkout_cta_copy + express_apple_pay (Ghost Flag) */}
        <section className="card wide">
          <div className="card-header">
            <div>
              <h2>Cart Checkout</h2>
              <p className="card-desc">Remote Config CTA + Ghost Flag (<code>express_apple_pay</code> Quick-Fix in IDE)</p>
            </div>
            <span className="tag tag-on">checkout_cta_copy</span>
          </div>
          <div className="checkout-row">
            <div>
              <strong>FlagLens Mechanical Keycaps</strong>
              <p className="muted">Remote Config CTA controlled directly from Flagsmith</p>
            </div>
            <div className="checkout-actions">
              <button type="button" className="btn-primary">
                {String(checkoutCta)}
              </button>
              {applePayEnabled && (
                <button type="button" className="btn-apple">
                   Express Pay
                </button>
              )}
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
