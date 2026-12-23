'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import PolicyOverview from '@/components/PolicyOverview';

// Lazy-load chart-heavy components (recharts is ~500KB and only renders after
// the user advances past the wizard / clicks Done). ssr: false keeps recharts
// out of the server bundle and the initial JS payload.
const RateLineChart = dynamic(() => import('@/components/RateLineChart'), {
  ssr: false,
});
const ImpactAnalysis = dynamic(() => import('@/components/ImpactAnalysis'), {
  ssr: false,
});
const StateImpact = dynamic(() => import('@/components/StateImpact'), {
  ssr: false,
});
const DistributionalImpact = dynamic(
  () => import('@/components/DistributionalImpact'),
  { ssr: false },
);
const WinnersLosersImpact = dynamic(
  () => import('@/components/WinnersLosersImpact'),
  { ssr: false },
);
const PovertyImpact = dynamic(() => import('@/components/PovertyImpact'), {
  ssr: false,
});
import Wizard, {
  DEFAULT_REFORM_CONFIG,
  type HouseholdProfile,
  type ReformConfig,
  type ReformPath,
} from '@/components/Wizard';
import { useEconomyImpact } from '@/hooks/useEconomyImpact';
import {
  householdCalculationPauseRemaining,
  useHouseholdCalculationPause,
  useMultiYearHouseholdImpact,
} from '@/hooks/useMultiYearHouseholdImpact';
import type { HouseholdRequest } from '@/lib/types';
import {
  DEFAULT_SELECTED_YEAR,
  HOUSEHOLD_DEFAULTS,
  HOUSEHOLD_MAX_EARNINGS,
  SPOUSE_DEFAULT_AGE,
} from '@/lib/constants';
import { parseHashParams } from '@/lib/embedding';
import {
  buildCapRates,
  buildPctRates,
  buildPpRates,
  buildReform,
  defaultCustomRates,
  unchangedYears,
} from '@/lib/reform';

export default function Home() {
  const [activeTab, setActiveTab] = useState<'policy' | 'impact'>('policy');

  const TAB_CONFIG = [
    { id: 'policy' as const, label: 'Overview' },
    { id: 'impact' as const, label: 'Reform & impact' },
  ];

  const handleTabChange = useCallback((tab: 'policy' | 'impact') => {
    setActiveTab(tab);
  }, []);

  return (
    <main id="main-content" className="min-h-screen bg-gray-50">
      {/* Header */}
      <div className="bg-primary-500 text-white py-8 px-4 shadow-md">
        <div className="max-w-6xl mx-auto">
          <h1 className="text-4xl font-bold mb-2">
            Missouri Income Tax Elimination Calculator
          </h1>
          <p className="text-lg opacity-90">
            Explore paths to eliminating Missouri&apos;s individual income tax
            &mdash; pick a starting point, dial in the assumptions, and watch
            the household and state impacts update.
          </p>
        </div>
      </div>

      <div className="max-w-6xl mx-auto px-4 py-8">
        {/* Tabs */}
        <div className="flex space-x-1 mb-4" role="tablist">
          {TAB_CONFIG.map((tab) => (
            <button
              key={tab.id}
              role="tab"
              aria-selected={activeTab === tab.id}
              aria-controls={`tabpanel-${tab.id}`}
              onClick={() => handleTabChange(tab.id)}
              className={`px-6 py-3 rounded-t-lg font-semibold transition-colors ${
                activeTab === tab.id
                  ? 'bg-white text-primary-600 border-t-4 border-primary-500'
                  : 'bg-gray-200 text-gray-700 hover:bg-gray-300'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Tab content */}
        <div
          role="tabpanel"
          id={`tabpanel-${activeTab}`}
          className="bg-white rounded-lg shadow-md p-6"
        >
          {activeTab === 'policy' ? <PolicyOverview /> : <ReformImpactTab />}
        </div>
      </div>
    </main>
  );
}

/** Convert the wizard's path + config into the year × bracket matrix that
 * `buildReform('custom', ...)` consumes. The matrix IS the reform. */
function configToCustomRates(
  path: ReformPath | null,
  config: ReformConfig,
): Record<number, number[]> {
  if (path === 'cap') {
    return buildCapRates(
      config.cap.startYear,
      config.cap.endYear,
      config.cap.startPct,
      config.cap.endPct,
    );
  }
  if (path === 'pp') {
    return buildPpRates(
      config.pp.startYear,
      config.pp.endYear,
      config.pp.startPp,
      config.pp.endPp,
    );
  }
  if (path === 'pct') {
    return buildPctRates(
      config.pct.startYear,
      config.pct.endYear,
      config.pct.startShare,
      config.pct.endShare,
    );
  }
  return defaultCustomRates();
}

/** One-line summary of the current scenario for the chip row above the
 * wizard. Returns null when no path is chosen yet. */
function summarizeScenario(
  path: ReformPath | null,
  config: ReformConfig,
): string | null {
  if (path === null) return null;
  if (path === 'cap') {
    const { startYear, endYear, startPct, endPct } = config.cap;
    if (startYear === endYear) return `Cap • ${startYear} • ${startPct}%`;
    return `Cap • ${startYear}→${endYear} • ${startPct}%→${endPct}%`;
  }
  if (path === 'pp') {
    const { startYear, endYear, startPp, endPp } = config.pp;
    return `pp cut • ${startYear}→${endYear} • ${startPp}pp→${endPp}pp`;
  }
  if (path === 'pct') {
    const { startYear, endYear, startShare, endShare } = config.pct;
    return `% cut • ${startYear}→${endYear} • ${(startShare * 100).toFixed(0)}%→${(endShare * 100).toFixed(0)}%`;
  }
  return null;
}

/** Two-column wizard + results layout. */
function ReformImpactTab() {
  // Initial household values, optionally hydrated from URL hash.
  const initial = useMemo<HouseholdProfile>(() => {
    if (typeof window === 'undefined') {
      return { ...HOUSEHOLD_DEFAULTS };
    }
    const params = parseHashParams(window.location.hash);
    return {
      income: params.income ?? HOUSEHOLD_DEFAULTS.income,
      age: params.age ?? HOUSEHOLD_DEFAULTS.age,
      married: params.married ?? HOUSEHOLD_DEFAULTS.married,
      dependents: params.dependents ?? HOUSEHOLD_DEFAULTS.dependents,
    };
  }, []);

  const [household, setHousehold] = useState<HouseholdProfile>(initial);
  const [path, setPath] = useState<ReformPath | null>(null);
  const [config, setConfig] = useState<ReformConfig>(DEFAULT_REFORM_CONFIG);
  const [showResults, setShowResults] = useState(false);
  const maxEarnings = HOUSEHOLD_MAX_EARNINGS;
  const [selectedYear, setSelectedYear] = useState(DEFAULT_SELECTED_YEAR);

  // Submission state — what the running queries are scoped to.
  const [submittedBaseRequest, setSubmittedBaseRequest] = useState<Omit<
    HouseholdRequest,
    'year'
  > | null>(null);
  const [submittedReform, setSubmittedReform] = useState<Record<
    string,
    Record<string, number | boolean>
  >>({});
  /** Snapshot of which years were detected as unchanged at the time
   *  Done was clicked. */
  const [submittedSkipYears, setSubmittedSkipYears] = useState<
    Set<number> | undefined
  >(undefined);
  const [skipHousehold, setSkipHousehold] = useState(false);
  const [triggered, setTriggered] = useState(false);

  // 9-year household impact orchestration (2027-2035).
  const {
    years: householdYears,
    shownBaseRequest: householdShownBaseRequest,
    rateLimitNotice: householdRateLimitNotice,
    run: runHouseholdImpact,
    reset: resetHouseholdImpact,
  } = useMultiYearHouseholdImpact();
  // After a refusal for the firewall's limit, "Done" waits a minute:
  // everyone on the network shares the limit.
  const calculationPauseSeconds = useHouseholdCalculationPause();

  // One comparison a year, through API v2, feeds all four statewide tabs —
  // budget data, decile, intra-decile, poverty all come back together.
  const {
    years: economyYears,
    running: economyRunning,
    run: runEconomyImpact,
    reset: resetEconomyImpact,
  } = useEconomyImpact();

  // Sub-tab inside the statewide impacts section.
  const [statewideTab, setStatewideTab] = useState<
    'budget' | 'distributional' | 'winners' | 'poverty'
  >('budget');

  // Keep household form in sync with hash changes.
  useEffect(() => {
    const handleHashChange = () => {
      const params = parseHashParams(window.location.hash);
      setHousehold((prev) => ({
        income: params.income ?? prev.income,
        age: params.age ?? prev.age,
        married: params.married ?? prev.married,
        dependents: params.dependents ?? prev.dependents,
      }));
    };
    window.addEventListener('hashchange', handleHashChange);
    return () => window.removeEventListener('hashchange', handleHashChange);
  }, []);

  const buildBaseRequest = (h: HouseholdProfile): Omit<HouseholdRequest, 'year'> => ({
    age_head: h.age,
    age_spouse: h.married ? SPOUSE_DEFAULT_AGE : null,
    dependent_ages: h.dependents,
    income: h.income,
    max_earnings: maxEarnings,
    state_code: 'MO',
  });

  const handleDone = () => {
    // During the pause after a refusal for the firewall's limit, the
    // household results stay as they are; a skipped household sends none.
    if (!skipHousehold && householdCalculationPauseRemaining() > 0) {
      return;
    }
    const customRates = configToCustomRates(path, config);
    const baseRequest = buildBaseRequest(household);
    const reform = buildReform('custom', {}, 2027, customRates);
    // Years where every bracket equals the 2025 baseline can skip the
    // sim entirely; both hooks render a synthesised zero result.
    const skipYears = unchangedYears(customRates);
    setSubmittedBaseRequest(baseRequest);
    setSubmittedReform(reform);
    setSubmittedSkipYears(skipYears);
    setTriggered(true);
    resetHouseholdImpact();
    if (!skipHousehold) {
      runHouseholdImpact(baseRequest, reform, skipYears);
    }
    resetEconomyImpact();
    runEconomyImpact(reform, skipYears);
  };

  // Live "preview" reform derived from current wizard config — updates the
  // sidebar number summary and the rate matrix preview without actually
  // firing a multi-year run on every step.
  const livePreviewRates = useMemo(
    () => configToCustomRates(path, config),
    [path, config],
  );

  const summary = summarizeScenario(path, config);

  // The household results are on screen, and with them, after a refusal for
  // the firewall's limit, the notice that they are from the last finished run.
  const householdImpactShown =
    triggered && !skipHousehold && submittedBaseRequest !== null;
  const householdRateLimitNoticeShown =
    householdImpactShown && householdRateLimitNotice !== null;

  return (
    <div className="space-y-6">
      {/* G1 — sticky scenario summary chip row above both columns. */}
      {summary && (
        <div className="sticky top-0 z-10 -mx-6 px-6 py-3 bg-white/95 backdrop-blur border-b border-gray-200 flex items-center gap-3 flex-wrap">
          <span className="text-xs font-semibold uppercase tracking-[0.08em] text-gray-500">
            Scenario
          </span>
          <span className="rounded-full bg-primary-50 border border-primary-200 px-3 py-1 text-xs font-medium text-primary-700">
            {summary}
          </span>
          {triggered && (
            <span className="text-xs text-gray-500">
              Household: ${household.income.toLocaleString('en-US')}, age{' '}
              {household.age}, {household.married ? 'married' : 'single'},{' '}
              {household.dependents.length}{' '}
              {household.dependents.length === 1 ? 'dependent' : 'dependents'}
            </span>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 gap-8 xl:grid-cols-[minmax(0,1.1fr)_minmax(360px,0.9fr)]">
        {/* Left column: wizard */}
        <div className="min-w-0">
          <Wizard
            path={path}
            onPathChange={setPath}
            config={config}
            onConfigChange={setConfig}
            household={household}
            onHouseholdChange={setHousehold}
            onShowResults={() => setShowResults(true)}
            onDone={handleDone}
            onSkipHousehold={() => setSkipHousehold(true)}
            householdSkipped={skipHousehold}
            calculationPauseSeconds={calculationPauseSeconds}
            rateLimitNoticeShown={householdRateLimitNoticeShown}
          />
        </div>

        {/* Right column: live rate-line preview */}
        <aside className="min-w-0">
          {!showResults ? (
            <div className="rounded-2xl border border-dashed border-gray-300 bg-gray-50 px-6 py-10 text-center text-sm text-gray-500">
              <p className="font-medium text-gray-700">
                Pick a starting point on the left
              </p>
              <p className="mt-2">
                Once you choose a reform path, this panel will preview the
                year-by-year rates. Click Done at the end of the wizard to
                run the full statewide and household impact calculations.
              </p>
            </div>
          ) : (
            <RateLineChart rates={livePreviewRates} />
          )}
        </aside>
      </div>

      {/* Full-width impacts section, only after the user clicks Done. */}
      {triggered && (
        <div className="space-y-6 pt-4">
          {/* Household impact (fast) */}
          {householdImpactShown && (
            <ImpactAnalysis
              years={householdYears}
              baseRequest={householdShownBaseRequest ?? submittedBaseRequest}
              rateLimitNotice={householdRateLimitNotice}
              maxEarnings={maxEarnings}
              selectedYear={selectedYear}
              onYearChange={setSelectedYear}
            />
          )}

          {/* Statewide impacts — budget, distributional, winners/losers,
              poverty — all fired in parallel on Calculate. */}
          <div className="space-y-4">
            <div className="flex flex-wrap gap-1" role="tablist">
              {(
                [
                  { id: 'budget', label: 'Budgetary' },
                  { id: 'distributional', label: 'Distributional' },
                  { id: 'winners', label: 'Winners & losers' },
                  { id: 'poverty', label: 'Poverty' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  role="tab"
                  aria-selected={statewideTab === tab.id}
                  onClick={() => setStatewideTab(tab.id)}
                  className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
                    statewideTab === tab.id
                      ? 'bg-primary-500 text-white'
                      : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {statewideTab === 'budget' && (
              <StateImpact years={economyYears} running={economyRunning} />
            )}
            {statewideTab === 'distributional' && (
              <DistributionalImpact
                years={economyYears}
                running={economyRunning}
              />
            )}
            {statewideTab === 'winners' && (
              <WinnersLosersImpact
                years={economyYears}
                running={economyRunning}
              />
            )}
            {statewideTab === 'poverty' && (
              <PovertyImpact
                years={economyYears}
                running={economyRunning}
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}

