export type TrialStage = "Phase 1" | "Phase 2" | "Phase 3" | "Approval" | "Launch";

export type SourceClaim = {
  source: string;
  sourceType: "Registry" | "Publication" | "Regulator" | "Database";
  url: string;
  timestamp: string;
  claim: string;
  field: "efficacy" | "safety" | "regulatory" | "biomarker";
  stance: "supporting" | "conflicting" | "neutral";
  evidenceLevel: 1 | 2 | 3 | 4 | 5;
};

export type DrugRecord = {
  id: string;
  name: string;
  brandName: string;
  sponsor: string;
  indication: string;
  mechanism: string;
  modality: string;
  therapeuticArea: string;
  stage: TrialStage;
  administration: string;
  dosageInformation: string;
  strength: string;
  formulationType: string;
  sideEffects: string[];
  designations: string[];
  biomarker: boolean;
  safetySignal: "low" | "moderate" | "high";
  noveltyScore: number;
  sponsorSuccessRate: number;
  sampleSize: number;
  endpointStrength: number;
  priorSignal: number;
  relationships: Array<{
    from: string;
    relation: string;
    to: string;
    type: "drug" | "target" | "indication" | "effect" | "trial";
  }>;
  claims: SourceClaim[];
};

export const drugRecords: DrugRecord[] = [
  {
    id: "wal-101",
    name: "Immunavax",
    brandName: "Immunavax",
    sponsor: "Northlake Bio",
    indication: "Metastatic melanoma",
    mechanism: "Personalized neoantigen vaccine with PD-1 combination",
    modality: "mRNA vaccine",
    therapeuticArea: "Oncology",
    stage: "Phase 2",
    administration: "Intramuscular injection in combination regimen",
    dosageInformation: "Prime-boost schedule every 3 weeks alongside pembrolizumab",
    strength: "0.5 mg personalized mRNA per dose",
    formulationType: "Injectable lipid nanoparticle suspension",
    sideEffects: ["Injection-site pain", "Fatigue", "Low-grade fever"],
    designations: ["Fast Track", "Orphan"],
    biomarker: true,
    safetySignal: "low",
    noveltyScore: 84,
    sponsorSuccessRate: 0.61,
    sampleSize: 188,
    endpointStrength: 0.78,
    priorSignal: 0.81,
    relationships: [
      { from: "Immunavax", relation: "targets", to: "Neoantigen immune response", type: "target" },
      { from: "Immunavax", relation: "treats", to: "Metastatic melanoma", type: "indication" },
      { from: "TRIAL-MEL-201", relation: "evaluates", to: "Immunavax", type: "trial" },
      { from: "Immunavax", relation: "combined with", to: "Pembrolizumab", type: "drug" }
    ],
    claims: [
      {
        source: "ClinicalTrials.gov",
        sourceType: "Registry",
        url: "https://clinicaltrials.gov/",
        timestamp: "2026-03-11",
        claim: "Interim analysis shows improved progression-free survival versus historical control.",
        field: "efficacy",
        stance: "supporting",
        evidenceLevel: 4
      },
      {
        source: "FDA briefing note",
        sourceType: "Regulator",
        url: "https://www.fda.gov/",
        timestamp: "2026-03-21",
        claim: "No dose-limiting toxicities reported in ongoing expansion cohort.",
        field: "safety",
        stance: "supporting",
        evidenceLevel: 5
      },
      {
        source: "Journal of Translational Oncology",
        sourceType: "Publication",
        url: "https://example.org/jto-immunavax",
        timestamp: "2026-02-18",
        claim: "Tumor response appears concentrated in biomarker-positive patients only.",
        field: "biomarker",
        stance: "neutral",
        evidenceLevel: 3
      }
    ]
  },
  {
    id: "wal-204",
    name: "Cardiovex",
    brandName: "Cardiovex",
    sponsor: "Helix Forge Therapeutics",
    indication: "Heart failure with preserved ejection fraction",
    mechanism: "Selective fibrosis pathway inhibitor",
    modality: "small molecule",
    therapeuticArea: "Cardiometabolic",
    stage: "Phase 3",
    administration: "Oral",
    dosageInformation: "One tablet twice daily with protocol-defined liver monitoring",
    strength: "50 mg tablet",
    formulationType: "Film-coated tablet",
    sideEffects: ["Dizziness", "Nausea", "Transient liver enzyme elevation"],
    designations: ["Breakthrough Therapy"],
    biomarker: false,
    safetySignal: "moderate",
    noveltyScore: 67,
    sponsorSuccessRate: 0.58,
    sampleSize: 640,
    endpointStrength: 0.69,
    priorSignal: 0.66,
    relationships: [
      { from: "Cardiovex", relation: "inhibits", to: "Fibrosis signaling axis", type: "target" },
      { from: "Cardiovex", relation: "treats", to: "HFpEF", type: "indication" },
      { from: "TRIAL-HF-301", relation: "evaluates", to: "Cardiovex", type: "trial" },
      { from: "Cardiovex", relation: "causes", to: "Transient liver enzyme elevation", type: "effect" }
    ],
    claims: [
      {
        source: "ClinicalTrials.gov",
        sourceType: "Registry",
        url: "https://clinicaltrials.gov/",
        timestamp: "2026-03-09",
        claim: "Primary endpoint remains unchanged after protocol amendment.",
        field: "regulatory",
        stance: "neutral",
        evidenceLevel: 4
      },
      {
        source: "European Cardiology Review",
        sourceType: "Publication",
        url: "https://example.org/ecr-cardiovex",
        timestamp: "2026-03-01",
        claim: "Phase 2 subgroup analysis suggests clinically meaningful symptom benefit.",
        field: "efficacy",
        stance: "supporting",
        evidenceLevel: 3
      },
      {
        source: "Market safety monitor",
        sourceType: "Database",
        url: "https://example.org/safety-cardiovex",
        timestamp: "2026-03-23",
        claim: "Potential hepatic signal may require intensified monitoring.",
        field: "safety",
        stance: "conflicting",
        evidenceLevel: 2
      },
      {
        source: "FDA adcom minutes",
        sourceType: "Regulator",
        url: "https://www.fda.gov/",
        timestamp: "2026-03-25",
        claim: "Observed hepatic findings are manageable with protocol-defined monitoring.",
        field: "safety",
        stance: "supporting",
        evidenceLevel: 5
      }
    ]
  },
  {
    id: "wal-318",
    name: "Neuroquel",
    brandName: "Neuroquel",
    sponsor: "Aster Peak Neuroscience",
    indication: "Early Alzheimer disease",
    mechanism: "Synaptic resilience enhancer targeting microglial signaling",
    modality: "biologic",
    therapeuticArea: "Neurology",
    stage: "Phase 1",
    administration: "Intravenous infusion",
    dosageInformation: "Escalating infusion every 4 weeks in monitored clinic setting",
    strength: "120 mg/10 mL vial",
    formulationType: "Sterile IV infusion concentrate",
    sideEffects: ["Infusion reaction", "Headache", "Transient inflammatory event"],
    designations: ["Fast Track"],
    biomarker: true,
    safetySignal: "moderate",
    noveltyScore: 91,
    sponsorSuccessRate: 0.34,
    sampleSize: 72,
    endpointStrength: 0.54,
    priorSignal: 0.48,
    relationships: [
      { from: "Neuroquel", relation: "modulates", to: "Microglial signaling", type: "target" },
      { from: "Neuroquel", relation: "treats", to: "Early Alzheimer disease", type: "indication" },
      { from: "TRIAL-ALZ-102", relation: "evaluates", to: "Neuroquel", type: "trial" },
      { from: "Neuroquel", relation: "requires", to: "Tau biomarker stratification", type: "target" }
    ],
    claims: [
      {
        source: "Company publication archive",
        sourceType: "Publication",
        url: "https://example.org/neuroquel-preprint",
        timestamp: "2026-02-12",
        claim: "Preclinical models show restored synaptic plasticity and biomarker response.",
        field: "efficacy",
        stance: "supporting",
        evidenceLevel: 2
      },
      {
        source: "ClinicalTrials.gov",
        sourceType: "Registry",
        url: "https://clinicaltrials.gov/",
        timestamp: "2026-03-17",
        claim: "Dose escalation continues after a transient inflammatory adverse event.",
        field: "safety",
        stance: "conflicting",
        evidenceLevel: 4
      },
      {
        source: "Independent neurology review",
        sourceType: "Publication",
        url: "https://example.org/neurology-review-neuroquel",
        timestamp: "2026-03-22",
        claim: "Mechanism is promising but lacks validated translational biomarkers for efficacy.",
        field: "biomarker",
        stance: "conflicting",
        evidenceLevel: 3
      }
    ]
  }
];

export const queryExamples = [
  "drugs similar to Immunavax with higher phase 3 probability",
  "programs with conflicting safety evidence in cardiometabolic disease",
  "fast track drugs with biomarker-backed phase 2 momentum"
];
