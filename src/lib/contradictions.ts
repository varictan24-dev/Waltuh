import type { DrugRecord, SourceClaim } from "../data/mockData";

export type ContradictionCluster = {
  field: SourceClaim["field"];
  supporting: SourceClaim[];
  conflicting: SourceClaim[];
  status: "consensus" | "mixed";
  confidence: number;
};

export function detectContradictions(record: DrugRecord): ContradictionCluster[] {
  const fields = [...new Set(record.claims.map((claim) => claim.field))];

  return fields.map((field) => {
    const claims = record.claims.filter((claim) => claim.field === field);
    const supporting = claims.filter((claim) => claim.stance === "supporting");
    const conflicting = claims.filter((claim) => claim.stance === "conflicting");
    const totalEvidence = claims.reduce((sum, claim) => sum + claim.evidenceLevel, 0);
    const alignedEvidence = supporting.reduce((sum, claim) => sum + claim.evidenceLevel, 0);
    const confidence = totalEvidence === 0 ? 0 : alignedEvidence / totalEvidence;

    return {
      field,
      supporting,
      conflicting,
      status: supporting.length > 0 && conflicting.length > 0 ? "mixed" : "consensus",
      confidence
    };
  });
}
