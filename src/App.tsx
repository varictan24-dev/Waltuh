import { useMemo, useState } from "react";
import { drugRecords, queryExamples, type DrugRecord } from "./data/mockData";
import { detectContradictions } from "./lib/contradictions";
import { buildDriverInsights, buildPredictionTimeline } from "./lib/scoring";

const fmtPercent = (value: number) => `${Math.round(value * 100)}%`;

const sourceBadgeClass: Record<string, string> = {
  Registry: "badge badge-blue",
  Publication: "badge badge-amber",
  Regulator: "badge badge-green",
  Database: "badge badge-slate"
};

function App() {
  const [selectedId, setSelectedId] = useState(drugRecords[0].id);
  const selectedDrug = useMemo(
    () => drugRecords.find((record) => record.id === selectedId) ?? drugRecords[0],
    [selectedId]
  );

  const predictions = useMemo(() => buildPredictionTimeline(selectedDrug), [selectedDrug]);
  const insights = useMemo(() => buildDriverInsights(selectedDrug), [selectedDrug]);
  const contradictions = useMemo(() => detectContradictions(selectedDrug), [selectedDrug]);

  const similarPrograms = useMemo(
    () =>
      drugRecords
        .filter(
          (record) =>
            record.id !== selectedDrug.id &&
            record.therapeuticArea === selectedDrug.therapeuticArea
        )
        .map((record) => ({
          record,
          score: buildPredictionTimeline(record).find((item) => item.stage === "Phase 3")?.probability ?? 0
        }))
        .sort((left, right) => right.score - left.score),
    [selectedDrug]
  );

  const consensusCount = contradictions.filter((cluster) => cluster.status === "consensus").length;
  const conflictCount = contradictions.length - consensusCount;

  return (
    <div className="app-shell">
      <div className="hero-backdrop" />
      <header className="hero">
        <div className="hero-copy">
          <p className="eyebrow">Walter Analytics</p>
          <h1>Live pharmaceutical intelligence with explainable trial-risk scoring.</h1>
          <p className="hero-text">
            This Node-based MVP turns fragmented drug evidence into a navigable knowledge graph,
            contradiction monitor, and stage-wise success forecast for research and investment teams.
          </p>
          <div className="hero-actions">
            <a className="primary-button" href="#workspace">
              Explore the workspace
            </a>
            <span className="muted-note">Built for hackathon-speed validation and ready to extend into live Tinyfish ingestion.</span>
          </div>
        </div>

        <div className="hero-stats">
          <StatCard label="Sources monitored" value="6+" detail="Registries, regulators, journals, and drug databases" />
          <StatCard label="Knowledge graph entities" value="14" detail="Drugs, trials, targets, indications, effects" />
          <StatCard label="Conflicting evidence flags" value={`${drugRecords.reduce((sum, item) => sum + detectContradictions(item).filter((cluster) => cluster.status === "mixed").length, 0)}`} detail="Surfaced with source grounding and timestamps" />
        </div>
      </header>

      <main className="workspace" id="workspace">
        <section className="panel panel-large">
          <div className="panel-heading">
            <div>
              <p className="section-kicker">Portfolio workspace</p>
              <h2>Drug programs</h2>
            </div>
            <div className="query-strip">
              {queryExamples.map((query) => (
                <span key={query} className="query-pill">
                  {query}
                </span>
              ))}
            </div>
          </div>

          <div className="program-grid">
            {drugRecords.map((record) => {
              const stageScore = buildPredictionTimeline(record).find((item) => item.stage === record.stage);
              return (
                <button
                  key={record.id}
                  type="button"
                  className={`program-card ${record.id === selectedDrug.id ? "program-card-active" : ""}`}
                  onClick={() => setSelectedId(record.id)}
                >
                  <div className="program-topline">
                    <span className="program-id">{record.id}</span>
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
              <InfoBlock label="Designations" value={selectedDrug.designations.join(", ")} />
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
                      CI {fmtPercent(prediction.confidenceInterval[0])} to{" "}
                      {fmtPercent(prediction.confidenceInterval[1])}
                    </p>
                  </div>
                  <div className="progress-wrap">
                    <div className="progress-bar">
                      <div
                        className="progress-fill"
                        style={{ width: `${Math.round(prediction.probability * 100)}%` }}
                      />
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
                    <h3>{cluster.field}</h3>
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

          <section className="panel">
            <div className="panel-heading">
              <div>
                <p className="section-kicker">Comparables</p>
                <h2>Similar programs</h2>
              </div>
            </div>

            <div className="similar-list">
              {similarPrograms.length === 0 ? (
                <p className="empty-state">
                  No comparable programs from the same therapeutic area are loaded in this MVP dataset yet.
                </p>
              ) : (
                similarPrograms.map(({ record, score }) => (
                  <article key={record.id} className="similar-card">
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
        </section>
      </main>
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
