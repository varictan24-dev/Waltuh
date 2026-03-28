import { FormEvent, useEffect, useMemo, useState } from "react";
import { useQuery } from "convex/react";
import { api } from "../convex/_generated/api";
import { drugRecords, queryExamples, type DrugRecord } from "./data/mockData";
import { detectContradictions } from "./lib/contradictions";
import { buildDriverInsights, buildPredictionTimeline } from "./lib/scoring";

const fmtPercent = (value: number) => `${Math.round(value * 100)}%`;
const fmtDateTime = (value: string) => new Date(value).toLocaleString();
const titleCase = (value: string) => value.replace(/(^|\s|-)([a-z])/g, (_match, prefix, letter) => `${prefix}${letter.toUpperCase()}`);

type AudienceKey = "public" | "healthcare" | "pharma";
type HorizonKey = "current" | "future";

type HealthState = {
  tinyfishConfigured: boolean;
  convexConfigured: boolean;
  cliInstalled: boolean;
  commonDrugQueries: string[];
  sources: Array<{ id: string; label: string; url: string }>;
};

type SyncRun = {
  sourceId: string;
  sourceLabel: string;
  sourceType: DrugRecord["claims"][number]["sourceType"] | string;
  runId: string | null;
  status: string;
  steps: number;
  startedAt: string | null;
  finishedAt: string | null;
  error: string | null;
};

type SyncResponse = {
  query: string;
  generatedAt: string;
  record: DrugRecord & { slug?: string };
  runs: SyncRun[];
};

type SearchRecord = Omit<DrugRecord, "id"> & {
  id: string;
  _id?: string;
  slug: string;
  generatedAt?: string;
  updatedAt?: number;
  sourceCount?: number;
  query?: string;
};

const sourceBadgeClass: Record<string, string> = {
  Registry: "badge badge-blue",
  Publication: "badge badge-amber",
  Regulator: "badge badge-green",
  Database: "badge badge-slate"
};

const audienceMeta: Array<{ key: AudienceKey; label: string; description: string }> = [
  {
    key: "public",
    label: "Public",
    description: "Accessible medicine profiles, what is available today, and what is coming next."
  },
  {
    key: "healthcare",
    label: "Healthcare Professionals",
    description: "Evidence, safety signals, source grounding, and clinical-stage context."
  },
  {
    key: "pharma",
    label: "Pharmaceutical Companies",
    description: "Portfolio monitoring, competitive intelligence, and ingestion run tracking."
  }
];

const horizonMeta: Array<{ key: HorizonKey; label: string; description: string }> = [
  {
    key: "current",
    label: "Current Drugs",
    description: "Approved or launch-stage programs ready for real-world adoption."
  },
  {
    key: "future",
    label: "Future Drugs",
    description: "Pipeline assets still advancing through clinical and regulatory milestones."
  }
];

function isCurrentStage(stage: string) {
  return stage === "Approval" || stage === "Launch";
}

function App() {
  const [selectedSlug, setSelectedSlug] = useState(drugRecords[0].id);
  const [activeAudience, setActiveAudience] = useState<AudienceKey>("public");
  const [activeHorizon, setActiveHorizon] = useState<HorizonKey>("future");
  const [query, setQuery] = useState(drugRecords[0].name);
  const [searchTerm, setSearchTerm] = useState("");
  const [health, setHealth] = useState<HealthState | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);
  const [isSeeding, setIsSeeding] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [seedMessage, setSeedMessage] = useState<string | null>(null);
  const [syncResponse, setSyncResponse] = useState<SyncResponse | null>(null);

  const overview = useQuery(api.drugs.overview, {});
  const convexRecords = useQuery(api.drugs.list, { search: searchTerm.trim() || undefined }) ?? [];
  const allConvexRecords = useQuery(api.drugs.list, { search: undefined }) ?? [];
  const persistedRuns = useQuery(api.drugs.listRuns, { limit: 40 }) ?? [];

  useEffect(() => {
    void fetch("/api/health")
      .then(async (response) => {
        if (!response.ok) {
          throw new Error("Failed to load health state.");
        }
        return (await response.json()) as HealthState;
      })
      .then((payload) => setHealth(payload))
      .catch(() => setHealth(null));
  }, []);

  const fallbackRecords: SearchRecord[] = useMemo(
    () =>
      drugRecords.map((record) => ({
        ...record,
        slug: record.id,
        generatedAt: undefined,
        sourceCount: record.claims.length,
        query: record.name
      })),
    []
  );

  const records: SearchRecord[] = useMemo(() => {
    if (allConvexRecords.length === 0) {
      const term = searchTerm.trim().toLowerCase();
      if (!term) {
        return fallbackRecords;
      }

      return fallbackRecords.filter((record) =>
        [record.name, record.sponsor, record.indication, record.therapeuticArea]
          .join(" ")
          .toLowerCase()
          .includes(term)
      );
    }

    return (convexRecords as Array<Record<string, unknown>>).map((record) => ({ ...record, id: String(record.slug) })) as SearchRecord[];
  }, [allConvexRecords.length, convexRecords, fallbackRecords, searchTerm]);

  const currentRecords = useMemo(() => records.filter((record) => isCurrentStage(record.stage)), [records]);
  const futureRecords = useMemo(() => records.filter((record) => !isCurrentStage(record.stage)), [records]);

  const visibleRecords = useMemo(
    () => (activeHorizon === "current" ? currentRecords : futureRecords),
    [activeHorizon, currentRecords, futureRecords]
  );

  useEffect(() => {
    if (visibleRecords.some((record) => record.slug === selectedSlug)) {
      return;
    }

    const nextRecord = visibleRecords[0] ?? records[0] ?? fallbackRecords[0];
    if (nextRecord) {
      setSelectedSlug(nextRecord.slug);
    }
  }, [visibleRecords, records, fallbackRecords, selectedSlug]);

  const selectedDrug = useMemo(
    () =>
      visibleRecords.find((record) => record.slug === selectedSlug) ??
      records.find((record) => record.slug === selectedSlug) ??
      visibleRecords[0] ??
      records[0] ??
      fallbackRecords[0],
    [visibleRecords, records, selectedSlug, fallbackRecords]
  );

  const predictions = useMemo(() => buildPredictionTimeline(selectedDrug), [selectedDrug]);
  const insights = useMemo(() => buildDriverInsights(selectedDrug), [selectedDrug]);
  const contradictions = useMemo(() => detectContradictions(selectedDrug), [selectedDrug]);

  const similarPrograms = useMemo(
    () =>
      records
        .filter(
          (record) =>
            record.slug !== selectedDrug.slug &&
            record.therapeuticArea === selectedDrug.therapeuticArea
        )
        .map((record) => ({
          record,
          score: buildPredictionTimeline(record).find((item) => item.stage === "Phase 3")?.probability ?? 0
        }))
        .sort((left, right) => right.score - left.score),
    [records, selectedDrug]
  );

  const consensusCount = contradictions.filter((cluster) => cluster.status === "consensus").length;
  const conflictCount = contradictions.length - consensusCount;
  const selectedStageScore = predictions.find((item) => item.stage === selectedDrug.stage);
  const selectedRuns = persistedRuns.filter((run) => run.drugSlug === selectedDrug.slug || run.query === selectedDrug.name);

  async function handleSync(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedQuery = query.trim();
    if (!trimmedQuery) {
      setSyncError("Enter a drug, sponsor, target, or indication to search.");
      return;
    }

    setIsSyncing(true);
    setSyncError(null);
    setSeedMessage(null);

    try {
      const response = await fetch("/api/live-sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: trimmedQuery })
      });

      const payload = (await response.json()) as SyncResponse | { error?: string };
      if (!response.ok || !("record" in payload)) {
        throw new Error(("error" in payload ? payload.error : undefined) ?? "TinyFish sync failed.");
      }

      setSyncResponse(payload);
      setSelectedSlug(payload.record.slug ?? payload.record.id);
      setActiveAudience("healthcare");
      setActiveHorizon(isCurrentStage(payload.record.stage) ? "current" : "future");
    } catch (error) {
      setSyncError(error instanceof Error ? error.message : "TinyFish sync failed.");
    } finally {
      setIsSyncing(false);
    }
  }

  async function handleSeedCommonDrugs() {
    setIsSeeding(true);
    setSyncError(null);
    setSeedMessage(null);

    try {
      const response = await fetch("/api/seed-common-drugs", { method: "POST" });
      const payload = (await response.json()) as { ok: boolean; seeded: number; results: Array<{ query: string; ok: boolean; error: string | null }> };
      if (!response.ok || !payload.ok) {
        throw new Error("Unable to seed common drugs from TinyFish.");
      }

      setSeedMessage(`Seeded ${payload.seeded} common drugs into Convex.`);
    } catch (error) {
      setSyncError(error instanceof Error ? error.message : "Seeding failed.");
    } finally {
      setIsSeeding(false);
    }
  }

  const audienceTitle = audienceMeta.find((item) => item.key === activeAudience)?.label ?? "Public";

  return (
    <div className="app-shell">
      <div className="hero-backdrop" />
      <header className="hero">
        <div className="hero-copy">
          <p className="eyebrow">Walter Analytics</p>
          <h1>Pharma intelligence tailored to who is searching.</h1>
          <p className="hero-text">
            Explore the same live TinyFish and Convex dataset through audience-specific workspaces for the public,
            healthcare professionals, and pharmaceutical companies, with every result split into current and future drugs.
          </p>
          <div className="hero-actions">
            <a className="primary-button" href="#workspace">
              Open the workspace
            </a>
            <span className="muted-note">
              Search once, then pivot between audience context and current versus pipeline therapies.
            </span>
          </div>
        </div>

        <div className="hero-stats">
          <StatCard
            label="Stored drugs"
            value={String(overview?.drugCount ?? allConvexRecords.length ?? 0)}
            detail="Convex-backed records available in the searchable workspace"
          />
          <StatCard
            label="Current drugs"
            value={String(currentRecords.length)}
            detail="Approval or launch-stage therapies in the library"
          />
          <StatCard
            label="Future drugs"
            value={String(futureRecords.length)}
            detail="Pipeline programs still progressing through trials"
          />
        </div>
      </header>

      <main className="workspace" id="workspace">
        <section className="panel panel-large sync-panel">
          <div className="panel-heading">
            <div>
              <p className="section-kicker">Live ingestion</p>
              <h2>Sync or seed pharmaceutical programs</h2>
            </div>
            <div className="query-strip">
              {(health?.commonDrugQueries ?? queryExamples).map((example) => (
                <button
                  key={example}
                  type="button"
                  className="query-pill query-pill-button"
                  onClick={() => setQuery(example)}
                >
                  {example}
                </button>
              ))}
            </div>
          </div>

          <form className="sync-form" onSubmit={handleSync}>
            <label className="sync-input-wrap">
              <span>Drug, sponsor, target, or indication</span>
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Example: pembrolizumab in metastatic melanoma"
              />
            </label>
            <div className="sync-actions-grid">
              <button className="primary-button sync-button" type="submit" disabled={isSyncing}>
                {isSyncing ? "Running TinyFish..." : "Sync one drug"}
              </button>
              <button className="secondary-button" type="button" disabled={isSeeding} onClick={handleSeedCommonDrugs}>
                {isSeeding ? "Seeding common drugs..." : "Seed common drugs"}
              </button>
            </div>
          </form>

          <div className="sync-meta-grid">
            <article className="sync-meta-card">
              <strong>Audience view</strong>
              <p>{audienceTitle} workspace is currently active.</p>
            </article>
            <article className="sync-meta-card">
              <strong>Database</strong>
              <p>{health?.convexConfigured ? "Convex local deployment is connected" : "Convex URL missing"}</p>
            </article>
            <article className="sync-meta-card">
              <strong>Recent result</strong>
              <p>{syncResponse ? `${syncResponse.record.name} synced at ${fmtDateTime(syncResponse.generatedAt)}` : "No ad hoc sync in this session yet"}</p>
            </article>
          </div>

          {syncError ? <p className="sync-error">{syncError}</p> : null}
          {seedMessage ? <p className="sync-success">{seedMessage}</p> : null}
        </section>

        <section className="tab-strip audience-tabs">
          {audienceMeta.map((tab) => (
            <button
              key={tab.key}
              type="button"
              className={`tab-button ${activeAudience === tab.key ? "tab-button-active" : ""}`}
              onClick={() => setActiveAudience(tab.key)}
            >
              <strong>{tab.label}</strong>
              <span>{tab.description}</span>
            </button>
          ))}
        </section>

        <section className="panel panel-large explorer-toolbar">
          <div className="panel-heading">
            <div>
              <p className="section-kicker">Library controls</p>
              <h2>Search and switch horizons</h2>
            </div>
          </div>
          <div className="toolbar-grid">
            <div className="search-bar">
              <input
                value={searchTerm}
                onChange={(event) => setSearchTerm(event.target.value)}
                placeholder="Search by drug, sponsor, indication, or therapeutic area"
              />
            </div>
            <div className="segment-strip" role="tablist" aria-label="Drug horizon">
              {horizonMeta.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  className={`segment-button ${activeHorizon === item.key ? "segment-button-active" : ""}`}
                  onClick={() => setActiveHorizon(item.key)}
                >
                  <strong>{item.label}</strong>
                  <span>{item.description}</span>
                </button>
              ))}
            </div>
          </div>
        </section>

        {activeAudience === "public" ? (
          <>
            <section className="layout-grid layout-grid-overview">
              <section className="panel">
                <div className="panel-heading">
                  <div>
                    <p className="section-kicker">Public dashboard</p>
                    <h2>Simple guidance for non-specialists</h2>
                  </div>
                </div>
                <div className="audience-summary-grid">
                  <article className="summary-card">
                    <strong>{visibleRecords.length}</strong>
                    <span>{activeHorizon === "current" ? "Current options in this view" : "Future programs in this view"}</span>
                  </article>
                  <article className="summary-card">
                    <strong>{selectedDrug.therapeuticArea}</strong>
                    <span>Main therapeutic area for the selected program</span>
                  </article>
                  <article className="summary-card">
                    <strong>{selectedStageScore ? fmtPercent(selectedStageScore.probability) : "n/a"}</strong>
                    <span>Estimated confidence at the current stage</span>
                  </article>
                </div>
              </section>

              <section className="panel">
                <div className="panel-heading">
                  <div>
                    <p className="section-kicker">Plain-language notes</p>
                    <h2>What to know about {selectedDrug.name}</h2>
                  </div>
                </div>
                <div className="public-notes">
                  <article className="list-card">
                    <strong>What it is</strong>
                    <p>{selectedDrug.name} is a {selectedDrug.modality} program being studied for {selectedDrug.indication.toLowerCase()}.</p>
                  </article>
                  <article className="list-card">
                    <strong>Where it stands</strong>
                    <p>It is currently in {selectedDrug.stage}, which means it is {isCurrentStage(selectedDrug.stage) ? "close to or already entering real-world use" : "still moving through clinical development"}.</p>
                  </article>
                  <article className="list-card">
                    <strong>Why people are watching it</strong>
                    <p>{insights[0]?.detail ?? "Walter has not generated a top driver summary for this program yet."}</p>
                  </article>
                </div>
              </section>

              <section className="panel panel-span-2">
                <div className="panel-heading">
                  <div>
                    <p className="section-kicker">Drug library</p>
                    <h2>{activeHorizon === "current" ? "Current drugs" : "Future drugs"} for the public</h2>
                  </div>
                </div>
                <DrugGrid records={visibleRecords} selectedSlug={selectedDrug.slug} onSelect={setSelectedSlug} />
              </section>
            </section>

            <section className="layout-grid">
              <section className="panel">
                <div className="panel-heading">
                  <div>
                    <p className="section-kicker">Selected profile</p>
                    <h2>{selectedDrug.name}</h2>
                  </div>
                  <span className="stage-chip">{selectedDrug.stage}</span>
                </div>
                <div className="profile-grid">
                  <InfoBlock label="Sponsor" value={selectedDrug.sponsor} />
                  <InfoBlock label="Indication" value={selectedDrug.indication} />
                  <InfoBlock label="Mechanism" value={selectedDrug.mechanism} />
                  <InfoBlock label="Designations" value={selectedDrug.designations.join(", ") || "None"} />
                </div>
              </section>

              <section className="panel">
                <div className="panel-heading">
                  <div>
                    <p className="section-kicker">Future outlook</p>
                    <h2>Stage-wise forecast</h2>
                  </div>
                </div>
                <div className="timeline">
                  {predictions.map((prediction) => (
                    <div key={prediction.stage} className="timeline-row">
                      <div>
                        <strong>{prediction.stage}</strong>
                        <p>
                          CI {fmtPercent(prediction.confidenceInterval[0])} to {fmtPercent(prediction.confidenceInterval[1])}
                        </p>
                      </div>
                      <div className="progress-wrap">
                        <div className="progress-bar">
                          <div className="progress-fill" style={{ width: `${Math.round(prediction.probability * 100)}%` }} />
                        </div>
                        <span>{fmtPercent(prediction.probability)}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            </section>
          </>
        ) : null}

        {activeAudience === "healthcare" ? (
          <>
            <section className="panel panel-large">
              <div className="panel-heading">
                <div>
                  <p className="section-kicker">Clinical explorer</p>
                  <h2>{activeHorizon === "current" ? "Current therapies" : "Future therapies"} for healthcare professionals</h2>
                </div>
              </div>
              <DrugGrid records={visibleRecords} selectedSlug={selectedDrug.slug} onSelect={setSelectedSlug} />
            </section>

            <section className="layout-grid">
              <section className="panel">
                <div className="panel-heading">
                  <div>
                    <p className="section-kicker">Selected profile</p>
                    <h2>{selectedDrug.name}</h2>
                  </div>
                  <span className="stage-chip">{selectedDrug.stage}</span>
                </div>
                <div className="profile-grid">
                  <InfoBlock label="Sponsor" value={selectedDrug.sponsor} />
                  <InfoBlock label="Indication" value={selectedDrug.indication} />
                  <InfoBlock label="Mechanism" value={selectedDrug.mechanism} />
                  <InfoBlock label="Designations" value={selectedDrug.designations.join(", ") || "None"} />
                </div>
                <div className="metric-row">
                  <Metric label="Novelty score" value={selectedDrug.noveltyScore} suffix="/100" />
                  <Metric label="Sponsor history" value={Math.round(selectedDrug.sponsorSuccessRate * 100)} suffix="%" />
                  <Metric label="Endpoint strength" value={Math.round(selectedDrug.endpointStrength * 100)} suffix="%" />
                  <Metric label="Sample size" value={selectedDrug.sampleSize} suffix="" />
                </div>
              </section>

              <section className="panel">
                <div className="panel-heading">
                  <div>
                    <p className="section-kicker">Prediction engine</p>
                    <h2>Stage-wise success forecast</h2>
                  </div>
                </div>
                <div className="timeline">
                  {predictions.map((prediction) => (
                    <div key={prediction.stage} className="timeline-row">
                      <div>
                        <strong>{prediction.stage}</strong>
                        <p>
                          CI {fmtPercent(prediction.confidenceInterval[0])} to {fmtPercent(prediction.confidenceInterval[1])}
                        </p>
                      </div>
                      <div className="progress-wrap">
                        <div className="progress-bar">
                          <div className="progress-fill" style={{ width: `${Math.round(prediction.probability * 100)}%` }} />
                        </div>
                        <span>{fmtPercent(prediction.probability)}</span>
                      </div>
                    </div>
                  ))}
                </div>
                <div className="drivers">
                  {insights.map((insight) => (
                    <article key={insight.label} className={`driver-card ${insight.effect}`}>
                      <h3>{insight.label}</h3>
                      <p>{insight.detail}</p>
                    </article>
                  ))}
                </div>
              </section>

              <section className="panel">
                <div className="panel-heading">
                  <div>
                    <p className="section-kicker">Evidence monitor</p>
                    <h2>Contradictions and consensus</h2>
                  </div>
                  <div className="mini-summary">
                    <span>{consensusCount} consensus</span>
                    <span>{conflictCount} mixed</span>
                  </div>
                </div>
                <div className="contradiction-list">
                  {contradictions.map((cluster) => (
                    <article key={cluster.field} className="contradiction-card">
                      <div className="contradiction-header">
                        <h3>{titleCase(cluster.field)}</h3>
                        <span className={`status-pill ${cluster.status}`}>
                          {cluster.status === "mixed" ? "Conflict detected" : "Consensus"}
                        </span>
                      </div>
                      <p>Confidence score: {fmtPercent(cluster.confidence)}</p>
                      <div className="claim-columns">
                        <ClaimColumn title="Supporting evidence" claims={cluster.supporting} />
                        <ClaimColumn title="Conflicting evidence" claims={cluster.conflicting} />
                      </div>
                    </article>
                  ))}
                </div>
              </section>

              <section className="panel">
                <div className="panel-heading">
                  <div>
                    <p className="section-kicker">Source grounding</p>
                    <h2>Traceable evidence</h2>
                  </div>
                </div>
                <div className="source-list">
                  {selectedDrug.claims.map((claim) => (
                    <article key={`${claim.source}-${claim.timestamp}-${claim.claim}`} className="source-card">
                      <div className="source-topline">
                        <span className={sourceBadgeClass[claim.sourceType]}>{claim.sourceType}</span>
                        <span>{claim.timestamp}</span>
                      </div>
                      <h3>{claim.source}</h3>
                      <p>{claim.claim}</p>
                      <div className="source-footer">
                        <span>Evidence level {claim.evidenceLevel}/5</span>
                        <a href={claim.url} target="_blank" rel="noreferrer">
                          View source
                        </a>
                      </div>
                    </article>
                  ))}
                </div>
              </section>
            </section>
          </>
        ) : null}

        {activeAudience === "pharma" ? (
          <>
            <section className="layout-grid layout-grid-overview">
              <section className="panel">
                <div className="panel-heading">
                  <div>
                    <p className="section-kicker">Company dashboard</p>
                    <h2>Portfolio snapshot</h2>
                  </div>
                </div>
                <div className="overview-stats-grid">
                  <Metric label="Drug records" value={overview?.drugCount ?? allConvexRecords.length} suffix="" />
                  <Metric label="Sync runs" value={overview?.runCount ?? persistedRuns.length} suffix="" />
                  <Metric label="Successful runs" value={overview?.successfulRuns ?? 0} suffix="" />
                  <Metric label="Therapeutic areas" value={overview?.therapeuticAreaCount ?? 0} suffix="" />
                </div>
              </section>

              <section className="panel">
                <div className="panel-heading">
                  <div>
                    <p className="section-kicker">Comparables</p>
                    <h2>Programs adjacent to {selectedDrug.name}</h2>
                  </div>
                </div>
                <div className="similar-list">
                  {similarPrograms.length === 0 ? (
                    <p className="empty-state">No comparable programs from the same therapeutic area are loaded in the current dataset.</p>
                  ) : (
                    similarPrograms.slice(0, 4).map(({ record, score }) => (
                      <article key={record.slug} className="similar-card">
                        <div>
                          <h3>{record.name}</h3>
                          <p>{record.indication}</p>
                        </div>
                        <strong>{fmtPercent(score)}</strong>
                      </article>
                    ))
                  )}
                </div>
              </section>

              <section className="panel panel-span-2">
                <div className="panel-heading">
                  <div>
                    <p className="section-kicker">Company explorer</p>
                    <h2>{activeHorizon === "current" ? "Current commercial assets" : "Future portfolio assets"}</h2>
                  </div>
                </div>
                <DrugGrid records={visibleRecords} selectedSlug={selectedDrug.slug} onSelect={setSelectedSlug} />
              </section>
            </section>

            <section className="layout-grid">
              <section className="panel">
                <div className="panel-heading">
                  <div>
                    <p className="section-kicker">Knowledge graph</p>
                    <h2>Entity relationships</h2>
                  </div>
                </div>
                <div className="graph-stack">
                  {selectedDrug.relationships.map((relationship) => (
                    <div key={`${relationship.from}-${relationship.relation}-${relationship.to}`} className="graph-edge">
                      <span className="graph-node graph-node-primary">{relationship.from}</span>
                      <span className="graph-relation">{relationship.relation}</span>
                      <span className="graph-node">{relationship.to}</span>
                    </div>
                  ))}
                </div>
              </section>

              <section className="panel">
                <div className="panel-heading">
                  <div>
                    <p className="section-kicker">Recent runs</p>
                    <h2>Ingestion history for {selectedDrug.name}</h2>
                  </div>
                </div>
                <div className="run-history-grid">
                  {selectedRuns.length === 0 ? (
                    <p className="empty-state">No TinyFish sync runs are stored for this program yet.</p>
                  ) : (
                    selectedRuns.slice(0, 6).map((run) => (
                      <article key={`${run._id}`} className="run-card">
                        <div className="run-topline">
                          <span className={sourceBadgeClass[run.sourceType] ?? "badge badge-slate"}>{run.sourceType}</span>
                          <span className={`status-pill ${run.status === "COMPLETED" ? "consensus" : "mixed"}`}>{run.status}</span>
                        </div>
                        <h3>{run.sourceLabel}</h3>
                        <p>{run.query}</p>
                        <span>{run.finishedAt ? fmtDateTime(run.finishedAt) : fmtDateTime(run.generatedAt)}</span>
                      </article>
                    ))
                  )}
                </div>
              </section>

              <section className="panel panel-span-2">
                <div className="panel-heading">
                  <div>
                    <p className="section-kicker">Risk panel</p>
                    <h2>Contradictions, evidence, and explainability</h2>
                  </div>
                </div>
                <div className="pharma-decision-grid">
                  <div className="contradiction-list">
                    {contradictions.map((cluster) => (
                      <article key={cluster.field} className="contradiction-card">
                        <div className="contradiction-header">
                          <h3>{titleCase(cluster.field)}</h3>
                          <span className={`status-pill ${cluster.status}`}>
                            {cluster.status === "mixed" ? "Conflict detected" : "Consensus"}
                          </span>
                        </div>
                        <p>Confidence score: {fmtPercent(cluster.confidence)}</p>
                      </article>
                    ))}
                  </div>
                  <div className="drivers">
                    {insights.map((insight) => (
                      <article key={insight.label} className={`driver-card ${insight.effect}`}>
                        <h3>{insight.label}</h3>
                        <p>{insight.detail}</p>
                      </article>
                    ))}
                  </div>
                </div>
              </section>
            </section>
          </>
        ) : null}
      </main>
    </div>
  );
}

function DrugGrid(props: { records: SearchRecord[]; selectedSlug: string; onSelect: (slug: string) => void }) {
  if (props.records.length === 0) {
    return <p className="empty-state">No drugs match the current search and horizon filters yet.</p>;
  }

  return (
    <div className="program-grid">
      {props.records.map((record) => {
        const stageScore = buildPredictionTimeline(record).find((item) => item.stage === record.stage);
        return (
          <button
            key={record.slug}
            type="button"
            className={`program-card ${record.slug === props.selectedSlug ? "program-card-active" : ""}`}
            onClick={() => props.onSelect(record.slug)}
          >
            <div className="program-topline">
              <span className="program-id">{record.slug}</span>
              <span className="stage-chip">{record.stage}</span>
            </div>
            <h3>{record.name}</h3>
            <p>{record.indication}</p>
            <div className="program-meta">
              <span>{record.modality}</span>
              <span>{record.therapeuticArea}</span>
            </div>
            <div className="program-score">
              <span>Current stage confidence</span>
              <strong>{stageScore ? fmtPercent(stageScore.probability) : "n/a"}</strong>
            </div>
          </button>
        );
      })}
    </div>
  );
}

function StatCard(props: { label: string; value: string; detail: string }) {
  return (
    <article className="stat-card">
      <p>{props.label}</p>
      <strong>{props.value}</strong>
      <span>{props.detail}</span>
    </article>
  );
}

function InfoBlock(props: { label: string; value: string }) {
  return (
    <div className="info-block">
      <span>{props.label}</span>
      <strong>{props.value}</strong>
    </div>
  );
}

function Metric(props: { label: string; value: number; suffix: string }) {
  return (
    <div className="metric-card">
      <span>{props.label}</span>
      <strong>
        {props.value}
        {props.suffix}
      </strong>
    </div>
  );
}

function ClaimColumn(props: { title: string; claims: DrugRecord["claims"] }) {
  return (
    <div className="claim-column">
      <h4>{props.title}</h4>
      {props.claims.length === 0 ? (
        <p className="empty-state">No claims in this bucket.</p>
      ) : (
        props.claims.map((claim) => (
          <article key={`${claim.source}-${claim.timestamp}-${claim.claim}`} className="claim-card">
            <strong>{claim.source}</strong>
            <p>{claim.claim}</p>
            <span>{claim.timestamp}</span>
          </article>
        ))
      )}
    </div>
  );
}

export default App;
