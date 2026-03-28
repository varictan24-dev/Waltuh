import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

const claim = v.object({
  source: v.string(),
  sourceType: v.string(),
  url: v.string(),
  timestamp: v.string(),
  claim: v.string(),
  field: v.string(),
  stance: v.string(),
  evidenceLevel: v.number()
});

const relationship = v.object({
  from: v.string(),
  relation: v.string(),
  to: v.string(),
  type: v.string()
});

export default defineSchema({
  drugRecords: defineTable({
    slug: v.string(),
    query: v.string(),
    name: v.string(),
    brandName: v.string(),
    sponsor: v.string(),
    indication: v.string(),
    mechanism: v.string(),
    modality: v.string(),
    therapeuticArea: v.string(),
    stage: v.string(),
    administration: v.string(),
    dosageInformation: v.string(),
    strength: v.string(),
    formulationType: v.string(),
    sideEffects: v.array(v.string()),
    designations: v.array(v.string()),
    biomarker: v.boolean(),
    safetySignal: v.string(),
    noveltyScore: v.number(),
    sponsorSuccessRate: v.number(),
    sampleSize: v.number(),
    endpointStrength: v.number(),
    priorSignal: v.number(),
    relationships: v.array(relationship),
    claims: v.array(claim),
    generatedAt: v.string(),
    updatedAt: v.number(),
    sourceCount: v.number()
  })
    .index("by_slug", ["slug"])
    .index("by_name", ["name"])
    .index("by_updatedAt", ["updatedAt"]),
  syncRuns: defineTable({
    drugSlug: v.string(),
    query: v.string(),
    generatedAt: v.string(),
    sourceId: v.string(),
    sourceLabel: v.string(),
    sourceType: v.string(),
    runId: v.union(v.string(), v.null()),
    status: v.string(),
    steps: v.number(),
    startedAt: v.union(v.string(), v.null()),
    finishedAt: v.union(v.string(), v.null()),
    error: v.union(v.string(), v.null()),
    citationUrl: v.optional(v.union(v.string(), v.null())),
    citationLabel: v.optional(v.union(v.string(), v.null())),
    createdAt: v.number()
  })
    .index("by_createdAt", ["createdAt"])
    .index("by_drugSlug", ["drugSlug"])
});
