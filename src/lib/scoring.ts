import type { DrugRecord, TrialStage } from "../data/mockData";

export type StageStatus = "completed" | "estimated";

export type StageScore = {
  stage: TrialStage;
  status: StageStatus;
  probability: number | null;
  confidenceInterval: [number, number] | null;
  rationale: string;
};

export type DriverInsight = {
  label: string;
  effect: "positive" | "negative";
  detail: string;
};

const orderedStages: TrialStage[] = ["Phase 1", "Phase 2", "Phase 3", "Approval", "Launch"];

const stageOffsets: Record<TrialStage, number> = {
  "Phase 1": 0.08,
  "Phase 2": 0.16,
  "Phase 3": 0.24,
  Approval: 0.31,
  Launch: 0.36
};

const stageProgressBoosts: Record<TrialStage, number> = {
  "Phase 1": 0.03,
  "Phase 2": 0.11,
  "Phase 3": 0.18,
  Approval: 0.25,
  Launch: 0.32
};

const clamp = (value: number, min = 0.05, max = 0.95) => Math.min(max, Math.max(min, value));

const sigmoid = (value: number) => 1 / (1 + Math.exp(-value));

function normalizeCurrentStage(stage: string): TrialStage | null {
  return orderedStages.find((candidate) => candidate === stage) ?? null;
}

function buildRationale(record: DrugRecord, targetStage: TrialStage, distance: number) {
  const notes: string[] = [];

  if (record.biomarker) {
    notes.push("biomarker-guided enrollment improves signal quality");
  } else {
    notes.push("lack of biomarker enrichment leaves more response uncertainty");
  }

  if (record.designations.length > 0) {
    notes.push(`${record.designations.join(" and ")} designation${record.designations.length > 1 ? "s" : ""} can accelerate regulatory interactions`);
  }

  if (record.priorSignal >= 0.7) {
    notes.push("prior data already show a strong efficacy signal");
  } else if (record.priorSignal < 0.5) {
    notes.push("prior efficacy evidence is still mixed");
  }

  if (record.endpointStrength >= 0.7) {
    notes.push("endpoint quality is stronger than average");
  } else if (record.endpointStrength < 0.55) {
    notes.push("endpoint quality is still fairly soft");
  }

  if (record.sponsorSuccessRate >= 0.55) {
    notes.push("the sponsor has a solid execution track record");
  } else if (record.sponsorSuccessRate < 0.4) {
    notes.push("the sponsor has a mixed execution track record");
  }

  if (record.safetySignal === "high") {
    notes.push("serious safety findings add material execution risk");
  } else if (record.safetySignal === "moderate") {
    notes.push("ongoing safety monitoring could slow progression");
  }

  if (record.sampleSize < 100) {
    notes.push("the evidence base is still small");
  } else if (record.sampleSize >= 300) {
    notes.push("the dataset is large enough to reduce some uncertainty");
  }

  if (distance > 0) {
    notes.push(
      distance === 1
        ? `the program still needs to clear one more step before ${targetStage}`
        : `the program still needs to clear ${distance} more steps before ${targetStage}`
    );
  } else {
    notes.push(`this forecast focuses on clearing the current ${targetStage} hurdle`);
  }

  return `${notes.slice(0, 3).join("; ")}.`;
}

export function buildPredictionTimeline(record: DrugRecord): StageScore[] {
  const currentStage = normalizeCurrentStage(record.stage);
  const currentStageIndex = currentStage ? orderedStages.indexOf(currentStage) : -1;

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

  return orderedStages.map((stage) => {
    const targetStageIndex = orderedStages.indexOf(stage);

    if (currentStage && currentStageIndex > targetStageIndex) {
      return {
        stage,
        status: "completed",
        probability: null,
        confidenceInterval: null,
        rationale: `${stage} is already behind the program, because ${record.name} is currently in ${currentStage}.`
      };
    }

    if (currentStage === "Launch" && stage === "Launch") {
      return {
        stage,
        status: "completed",
        probability: null,
        confidenceInterval: null,
        rationale: `${record.name} is already launched, so Walter marks launch as completed instead of forecasting it.`
      };
    }

    const distance = currentStageIndex >= 0 ? Math.max(targetStageIndex - currentStageIndex, 0) : targetStageIndex;
    const progressBoost = currentStage ? stageProgressBoosts[currentStage] : 0;
    const distancePenalty = distance * 0.18;
    const finalStagePenalty = stage === "Approval" ? 0.03 : stage === "Launch" ? 0.08 : 0;

    const probability = clamp(sigmoid(baseSignal + progressBoost - stageOffsets[stage] - distancePenalty - finalStagePenalty));
    const margin = clamp(
      0.08 + distance * 0.03 + (record.sampleSize < 100 ? 0.03 : 0) + (record.safetySignal !== "low" ? 0.02 : 0),
      0.06,
      0.22
    );

    return {
      stage,
      status: "estimated",
      probability,
      confidenceInterval: [
        clamp(probability - margin, 0.01, 0.99),
        clamp(probability + margin, 0.01, 0.99)
      ],
      rationale: buildRationale(record, stage, distance)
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
