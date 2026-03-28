import { mutation, query } from "./_generated/server";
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

const drugRecord = {
  slug: v.string(),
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
  claims: v.array(claim)
};

const syncRun = {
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
  citationLabel: v.optional(v.union(v.string(), v.null()))
};

export const list = query({
  args: { search: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const records = await ctx.db.query("drugRecords").withIndex("by_updatedAt").order("desc").collect();
    const term = args.search?.trim().toLowerCase();
    if (!term) {
      return records;
    }

    return records.filter((record) =>
      [record.name, record.brandName, record.sponsor, record.indication, record.therapeuticArea, record.query]
        .join(" ")
        .toLowerCase()
        .includes(term)
    );
  }
});

export const getBySlug = query({
  args: { slug: v.string() },
  handler: async (ctx, args) => {
    return await ctx.db.query("drugRecords").withIndex("by_slug", (q) => q.eq("slug", args.slug)).unique();
  }
});

export const listRuns = query({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    return await ctx.db.query("syncRuns").withIndex("by_createdAt").order("desc").take(args.limit ?? 40);
  }
});

export const overview = query({
  args: {},
  handler: async (ctx) => {
    const records = await ctx.db.query("drugRecords").collect();
    const runs = await ctx.db.query("syncRuns").withIndex("by_createdAt").order("desc").take(100);
    const therapeuticAreas = new Set(records.map((record) => record.therapeuticArea));
    const successfulRuns = runs.filter((run) => run.status === "COMPLETED").length;

    return {
      drugCount: records.length,
      runCount: runs.length,
      successfulRuns,
      therapeuticAreaCount: therapeuticAreas.size,
      latestGeneratedAt: records
        .map((record) => record.generatedAt)
        .sort()
        .at(-1) ?? null
    };
  }
});

export const upsertFromSync = mutation({
  args: {
    query: v.string(),
    generatedAt: v.string(),
    record: v.object(drugRecord),
    runs: v.array(v.object(syncRun))
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    const existing = await ctx.db
      .query("drugRecords")
      .withIndex("by_slug", (q) => q.eq("slug", args.record.slug))
      .unique();

    const payload = {
      ...args.record,
      query: args.query,
      generatedAt: args.generatedAt,
      updatedAt: now,
      sourceCount: args.runs.length
    };

    let id;
    if (existing) {
      await ctx.db.patch(existing._id, payload);
      id = existing._id;
    } else {
      id = await ctx.db.insert("drugRecords", payload);
    }

    for (const run of args.runs) {
      await ctx.db.insert("syncRuns", {
        ...run,
        drugSlug: args.record.slug,
        query: args.query,
        generatedAt: args.generatedAt,
        createdAt: now
      });
    }

    return id;
  }
});
