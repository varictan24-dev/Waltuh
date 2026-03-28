import type { DrugRecord, TrialStage } from "../data/mockData";

export type StageScore = {
  stage: TrialStage;
  probability: number;
  confidenceInterval: [number, number];
};

export type DriverInsight = {
  label: string;
  effect: "positive" | "negative";
  detail: string;
};

const stageOffsets: Record<TrialStage, number> = {
  "Phase 1": 0.08,
  "Phase 2": 0.16,
  "Phase 3": 0.24,
  Approval: 0.31,
  Launch: 0.36
};

const clamp = (value: number, min = 0.05, max = 0.95) => Math.min(max, Math.max(min, value));

const sigmoid = (value: number) => 1 / (1 + Math.exp(-value));

export function buildPredictionTimeline(record: DrugRecord): StageScore[] {
  const safetyPenalty = record.safetySignal === "high" ? -0.24 : record.safetySignal === "moderate" ? -0.12 : 0.04;
  const designationBoost = Math.min(record.designations.length * 0.04, 0.12);
  const biomarkerBoost = record.biomarker ? 0.06 : -0.03;

  const baseSignal =
    record.priorSignal * 0.65 +
    record.endpointStrength * 0.55 +
    record.sponsorSuccessRate * 0.5 +
    (record.noveltyScore / 100) * 0.2 +
    designationBoost +
    biomarkerBoost +
    safetyPenalty;

  return (["Phase 1", "Phase 2", "Phase 3", "Approval", "Launch"] as TrialStage[]).map((stage) => {
    const stageValue = sigmoid(baseSignal - stageOffsets[stage]);
    const margin = stage === "Launch" ? 0.13 : 0.1;
    const probability = clamp(stageValue);

    return {
      stage,
      probability,
      confidenceInterval: [
        clamp(probability - margin, 0.01, 0.99),
        clamp(probability + margin, 0.01, 0.99)
      ]
    };
  });
}

export function buildDriverInsights(record: DrugRecord): DriverInsight[] {
  const insights: DriverInsight[] = [];

  if (record.biomarker) {
    insights.push({
      label: "Biomarker support",
      effect: "positive",
      detail: "Program includes biomarker-enriched cohorts, improving patient selection and signal quality."
    });
  }

  if (record.designations.length > 0) {
    insights.push({
      label: "Regulatory acceleration",
      effect: "positive",
      detail: `${record.designations.join(", ")} designations support a faster review path and regulator engagement.`
    });
  }

  if (record.sampleSize < 100) {
    insights.push({
      label: "Small dataset risk",
      effect: "negative",
      detail: "Limited enrollment widens uncertainty and makes early efficacy estimates less stable."
    });
  }

  if (record.safetySignal !== "low") {
    insights.push({
      label: "Safety watchout",
      effect: "negative",
      detail: "Reported adverse events increase execution risk and may require tighter monitoring or label constraints."
    });
  }

  insights.push({
    label: "Historical sponsor execution",
    effect: record.sponsorSuccessRate >= 0.5 ? "positive" : "negative",
    detail:
      record.sponsorSuccessRate >= 0.5
        ? "Sponsor has above-average late-stage execution history in adjacent programs."
        : "Sponsor has a limited or mixed record converting early programs into approvals."
  });

  return insights;
}
